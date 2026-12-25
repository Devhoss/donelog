import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { settingsApi } from '../lib/settings-api';
import { useUser } from '../lib/user';
import { addDaysInZone, todayInZone, utcToWallTime } from '../lib/timezone';
import { useTimeFormat } from '../lib/timefmt';
import { usePersistedState } from '../lib/ui-prefs';
import {
  buildCalendarItems,
  defaultCalendarFilters,
  filterCalendarItems,
  unscheduledTasks,
  type CalendarFilters,
  type CalendarItem,
} from '../lib/calendar';
import type { Category } from '../lib/types';
import { IconPlus, IconSearch } from '../components/icons';
import { CalendarFilters as CalendarFiltersPanel } from '../components/calendar/CalendarFilters';
import { AddTaskDialog, type AddTaskDraft } from '../components/calendar/AddTaskDialog';
import { AgendaView } from '../components/calendar/AgendaView';
import { Dialog } from '../components/calendar/Dialog';
import { ForecastDialog } from '../components/calendar/ForecastDialog';
import { MonthView } from '../components/calendar/MonthView';
import { TimeGridView } from '../components/calendar/TimeGridView';
import {
  fmtDayLong,
  fmtMonthYear,
  fmtWeekTitle,
  historyContextLabel,
  parseHM,
  rangeDayCount,
  shiftMonth,
  weekDates,
  weekStartOf,
  weekdayNarrow,
  dayNumber,
  type CalendarViewKind,
  type HistoryContext,
} from '../components/calendar/format';

const VIEWS: CalendarViewKind[] = ['day', 'week', 'month', 'agenda'];
const AGENDA_DEFAULT = { past: 7, ahead: 45 };

function isCalendarView(v: unknown): v is CalendarViewKind {
  return v === 'day' || v === 'week' || v === 'month' || v === 'agenda';
}

function defaultCalendarView(): CalendarViewKind {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 719px)').matches) {
    return 'agenda';
  }
  return 'week';
}

export function calendarRangeFor(
  view: CalendarViewKind,
  cursor: string,
  weekStart: number,
  agenda: { past: number; ahead: number },
): { from: string; to: string } {
  if (view === 'day') return { from: cursor, to: cursor };
  if (view === 'week') {
    const start = weekStartOf(cursor, weekStart);
    return { from: start, to: addDaysInZone(start, 6) };
  }
  if (view === 'month') {
    const p = cursor.slice(0, 7);
    const first = `${p}-01`;
    const start = weekStartOf(first, weekStart);
    return { from: start, to: addDaysInZone(start, 41) };
  }
  return { from: addDaysInZone(cursor, -agenda.past), to: addDaysInZone(cursor, agenda.ahead) };
}

export function calendarTitle(view: CalendarViewKind, cursor: string, weekStart: number): string {
  if (view === 'day') return fmtDayLong(cursor);
  if (view === 'week') {
    const days = weekDates(cursor, weekStart);
    return fmtWeekTitle(days[0], days[6]);
  }
  if (view === 'month') return fmtMonthYear(cursor);
  return `Agenda from ${fmtDayLong(cursor)}`;
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(query).matches;
  });
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

function useWallClock(timezone: string): { today: string; minutes: number } {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const wall = utcToWallTime(new Date(), timezone);
  if (wall) {
    return { today: wall.slice(0, 10), minutes: parseHM(wall.slice(11, 16)) };
  }
  return { today: todayInZone(new Date(), timezone), minutes: 0 };
}

const FILTER_NEEDS_LAYER: Partial<Record<string, string>> = {
  done: 'history',
  abandoned: 'history',
  skipped: 'history',
  reopened: 'history',
  created: 'history',
  projected: 'forecast',
};

export function Calendar({
  onOpenTask,
}: {
  onOpenTask: (id: number, context?: HistoryContext | null) => void;
}) {
  useTimeFormat();
  const { timezone } = useUser();
  const qc = useQueryClient();
  const isMobile = useMediaQuery('(max-width: 719px)');

  const [view, setView] = usePersistedState<CalendarViewKind>('calendar.view', defaultCalendarView(), isCalendarView);
  const { today, minutes: nowMinutes } = useWallClock(timezone);
  const [cursorState, setCursor] = useState<string | null>(null);
  const cursor = cursorState ?? today;
  const [selected, setSelected] = useState(today);
  const [agenda, setAgenda] = useState(AGENDA_DEFAULT);
  const [filters, setFilters] = useState<CalendarFilters>(() => defaultCalendarFilters());
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [forecast, setForecast] = useState<CalendarItem | null>(null);
  const [addDraft, setAddDraft] = useState<AddTaskDraft | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [scrollNonce, setScrollNonce] = useState(0);
  const viewportRef = useRef<HTMLDivElement>(null);
  const noticeTimer = useRef<number | null>(null);

  const tasksQ = useQuery({ queryKey: ['tasks', 'all'], queryFn: () => api.listTasks('all').then((r) => r.tasks) });
  const activityQ = useQuery({ queryKey: ['activity'], queryFn: () => api.getChanges(0).then((r) => r.activity) });
  const categoriesQ = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories().then((r) => r.categories) });
  const settingsQ = useQuery({ queryKey: ['settings'], queryFn: () => settingsApi.get() });

  const rawWeekStart = settingsQ.data?.week_start;
  const weekStart = typeof rawWeekStart === 'number' && Number.isInteger(rawWeekStart) && rawWeekStart >= 0 && rawWeekStart <= 6 ? rawWeekStart : 6;

  const range = useMemo(() => calendarRangeFor(view, cursor, weekStart, agenda), [view, cursor, weekStart, agenda.past, agenda.ahead]);
  const rangeTooWide = rangeDayCount(range.from, range.to) > 731;
  const calQ = useQuery({
    queryKey: ['calendar', range.from, range.to],
    queryFn: () => api.getCalendar(range.from, range.to),
    enabled: !rangeTooWide,
    staleTime: 30_000,
  });

  const tasksData = tasksQ.data;
  const activityData = activityQ.data;
  const calData = calQ.data;

  // Any change to the cached task list (sync, TaskDrawer, Today, undo) makes
  // the fetched range stale, so refresh it without waiting for a remount.
  const tasksStamp = tasksQ.dataUpdatedAt;
  const firstStamp = useRef(true);
  useEffect(() => {
    if (firstStamp.current) {
      firstStamp.current = false;
      return;
    }
    void qc.invalidateQueries({ queryKey: ['calendar'] });
  }, [tasksStamp, qc]);

  useEffect(() => () => {
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
  }, []);

  const categories = useMemo(() => categoriesQ.data ?? [], [categoriesQ.data]);
  const catMap = useMemo(() => new Map<number, Category>(categories.map((c) => [c.id, c])), [categories]);

  const items = useMemo(
    () =>
      buildCalendarItems({
        from: range.from,
        to: range.to,
        timezone,
        today,
        tasks: tasksData ?? [],
        activity: activityData ?? [],
        range: calData,
      }),
    [range.from, range.to, timezone, today, tasksData, activityData, calData],
  );

  // Creation events stay in the task's activity history; the timeline shows lifecycle actions only.
  const timelineItems = useMemo(() => items.filter((i) => i.status !== 'created'), [items]);
  const visible = useMemo(() => filterCalendarItems(timelineItems, filters), [timelineItems, filters]);

  const unscheduled = useMemo(() => {
    if (!filters.layers.schedule) return [];
    const q = filters.query.trim().toLowerCase();
    return unscheduledTasks(tasksData ?? []).filter((t) => {
      if (filters.categoryId !== null && t.category_id !== filters.categoryId) return false;
      if (filters.status !== 'all') {
        if (filters.status !== 'open' && filters.status !== 'deferred') return false;
        if (t.status !== filters.status) return false;
      }
      if (q && !t.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [tasksData, filters]);

  const showTimeline = view === 'day' || (view === 'week' && !isMobile);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    if (showTimeline) el.scrollTop = Math.max(0, (nowMinutes * 56) / 60 - 180);
    else el.scrollTop = 0;
    // Deliberately not keyed on nowMinutes: a minute tick must not yank scroll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, cursor, scrollNonce, showTimeline]);

  const flash = useCallback((text: string) => {
    setNotice(text);
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 4500);
  }, []);

  const openDay = useCallback((date: string) => {
    setSelected(date);
    setCursor(date);
    setAgenda(AGENDA_DEFAULT);
    setView('day');
  }, [setView]);

  const step = (delta: number) => {
    setAgenda(AGENDA_DEFAULT);
    if (view === 'month') setCursor(shiftMonth(cursor, delta));
    else setCursor(addDaysInZone(cursor, delta * (view === 'day' ? 1 : view === 'week' ? 7 : 30)));
  };

  const goToday = () => {
    setCursor(today);
    setAgenda(AGENDA_DEFAULT);
    setScrollNonce((n) => n + 1);
  };

  const goNow = () => {
    setCursor(today);
    setAgenda(AGENDA_DEFAULT);
    setScrollNonce((n) => n + 1);
  };

  const openAdd = (date: string, minutes?: number | null) => {
    const time = minutes != null ? `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}` : undefined;
    setAddDraft({ date, time });
  };

  const openItem = useCallback(
    (item: CalendarItem) => {
      if (item.kind === 'projection') {
        setForecast(item);
        return;
      }
      if (item.kind === 'history' && item.activity) {
        onOpenTask(item.task.id, {
          activityId: item.activity.id,
          event: item.activity.event,
          date: item.date,
          time: item.time,
          note: item.activity.note,
        });
        return;
      }
      onOpenTask(item.task.id, null);
    },
    [onOpenTask],
  );

  const rangedLabel = calendarTitle(view, cursor, weekStart);
  const loading = tasksQ.isLoading && !calData;
  const hardError = calQ.isError && (tasksData ?? []).length === 0 && (activityData ?? []).length === 0;
  const needsLayer = filters.status !== 'all' ? FILTER_NEEDS_LAYER[filters.status] : undefined;
  const needsLayerOff = needsLayer ? !filters.layers[needsLayer as keyof CalendarFilters['layers']] : false;

  const filtersPanel = (
    <CalendarFiltersPanel
      filters={filters}
      onChange={setFilters}
      categories={categories}
      cursor={cursor}
      onJump={(date) => {
        setCursor(date);
        setAgenda(AGENDA_DEFAULT);
      }}
    />
  );

  const week = weekDates(cursor, weekStart);
  const mobileWeek = isMobile && view === 'week';

  return (
    <div className="calpage">
      <div className="cal-toolbar">
        <div className="cal-title">
          <h1>Calendar</h1>
          <p aria-live="polite">{rangedLabel}</p>
        </div>
        <div className="cal-navbtns">
          <button type="button" className="cal-iconbtn" aria-label="Previous period" onClick={() => step(-1)}>‹</button>
          <button type="button" className="btn sm" onClick={goToday}>Today</button>
          <button type="button" className="cal-iconbtn" aria-label="Next period" onClick={() => step(1)}>›</button>
          <button type="button" className="btn sm" onClick={goNow}>Now</button>
          <button type="button" className="btn primary sm" onClick={() => openAdd(cursor)}>
            <IconPlus /> Add task
          </button>
        </div>
      </div>

      <div className="cal-toolbar cal-toolbar2">
        <div className="cal-seg" role="group" aria-label="Calendar view">
          {VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              className={view === v ? 'is-on' : ''}
              aria-pressed={view === v}
              onClick={() => setView(v)}
            >
              {v[0].toUpperCase() + v.slice(1)}
            </button>
          ))}
        </div>
        <label className="cal-search">
          <IconSearch />
          <input
            type="search"
            aria-label="Search tasks"
            placeholder="Search tasks"
            value={filters.query}
            onChange={(e) => setFilters({ ...filters, query: e.target.value })}
          />
        </label>
        {isMobile && (
          <button type="button" className="btn sm" onClick={() => setFiltersOpen(true)}>
            Filters
          </button>
        )}
      </div>

      {!isMobile && filtersPanel}

      {notice && <p className="cal-notice" role="status">{notice}</p>}

      {calQ.isError && !hardError && (
        <p className="cal-notice warn" role="status">
          Showing cached tasks — the calendar range could not be loaded.{' '}
          <button type="button" className="cal-link" onClick={() => void calQ.refetch()}>Try again</button>
        </p>
      )}

      {loading ? (
        <div className="cal-state" role="status" aria-busy="true">
          <p>Loading calendar…</p>
          <div className="cal-sk" />
          <div className="cal-sk" />
          <div className="cal-sk" />
        </div>
      ) : hardError ? (
        <div className="cal-state" role="alert">
          <h2>Calendar didn’t load</h2>
          <p>Check that your server is running, then try again. Your saved tasks stay on this device.</p>
          <button
            type="button"
            className="btn primary sm"
            onClick={() => {
              void calQ.refetch();
              void tasksQ.refetch();
            }}
          >
            Try again
          </button>
        </div>
      ) : (
        <div className="cal-view" ref={viewportRef}>
          {view === 'day' && (
            <>
              {visible.length === 0 && (
                <p className="cal-note cal-note-top" role="status">Nothing here for these filters. Click a time slot to add a task.</p>
              )}
              <TimeGridView
                days={[cursor]}
                items={visible}
                today={today}
                nowMinutes={nowMinutes}
                categories={catMap}
                onOpenItem={openItem}
                onDayClick={openDay}
                onEmptySlot={(date, minutes) => openAdd(date, minutes)}
              />
            </>
          )}
          {view === 'week' && mobileWeek && (
            <>
              <div className="cal-wkstrip" aria-label="Week days">
                {week.map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={d === today ? 'is-today' : ''}
                    aria-pressed={d === cursor}
                    aria-label={`${fmtDayLong(d)} — open day view`}
                    onClick={() => openDay(d)}
                  >
                    <span>{weekdayNarrow(d)}</span>
                    <b>{dayNumber(d)}</b>
                    <small>{visible.filter((i) => i.date === d).length}</small>
                  </button>
                ))}
              </div>
              <AgendaView
                from={range.from}
                to={range.to}
                items={visible}
                today={today}
                categories={catMap}
                onOpenItem={openItem}
                onOpenDay={openDay}
                emptyText="Nothing scheduled this week for these filters. Pick another day above or add a task."
              />
            </>
          )}
          {view === 'week' && !mobileWeek && (
            <>
              {visible.length === 0 && (
                <p className="cal-note cal-note-top" role="status">Nothing here for these filters. Click a time slot to add a task.</p>
              )}
              <TimeGridView
                days={week}
                items={visible}
                today={today}
                nowMinutes={nowMinutes}
                categories={catMap}
                onOpenItem={openItem}
                onDayClick={openDay}
                onEmptySlot={(date, minutes) => openAdd(date, minutes)}
              />
            </>
          )}
          {view === 'month' && (
            <MonthView
              cursor={cursor}
              weekStart={weekStart}
              items={visible}
              today={today}
              selected={selected}
              categories={catMap}
              onOpenItem={openItem}
              onOpenDay={openDay}
            />
          )}
          {view === 'agenda' && (
            <AgendaView
              from={range.from}
              to={range.to}
              items={visible}
              today={today}
              categories={catMap}
              onOpenItem={openItem}
              onOpenDay={openDay}
              onEarlier={() => setAgenda((a) => ({ ...a, past: Math.min(a.past + 30, 360) }))}
              onLater={() => setAgenda((a) => ({ ...a, ahead: Math.min(a.ahead + 60, 360) }))}
              emptyText={
                needsLayerOff
                  ? 'No matching tasks. The selected status lives in a hidden layer — turn on History or Forecasts in the filters.'
                  : 'No matching tasks in this range. Change the filters or search, or browse earlier or later.'
              }
            />
          )}
        </div>
      )}

      {!loading && !hardError && filters.layers.schedule && (
        <section className="cal-unsched" aria-label="Unscheduled tasks">
          <h2>Unscheduled · {unscheduled.length}</h2>
          {unscheduled.length === 0 ? (
            <span className="cal-muted">No open or deferred tasks without a date.</span>
          ) : (
            <div className="cal-unsched-list">
              {unscheduled.map((t) => (
                <button key={t.id} type="button" className="cal-unsched-item" onClick={() => onOpenTask(t.id, null)}>
                  <span className="ut">{t.title}</span>
                  <small>{t.status === 'deferred' && t.deferred_until ? `deferred · ${t.deferred_until}` : t.status}</small>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {isMobile && filtersOpen && (
        <Dialog label="Calendar filters" onClose={() => setFiltersOpen(false)} className="cal-filtersheet">
          <div className="cal-dialog-head">
            <h2 id="cal-filters-title">Filters</h2>
            <button type="button" className="btn sm" onClick={() => setFiltersOpen(false)}>Close</button>
          </div>
          <div className="cal-dialog-body">{filtersPanel}</div>
          <div className="cal-dialog-foot">
            <button type="button" className="btn primary" onClick={() => setFiltersOpen(false)}>Show results</button>
          </div>
        </Dialog>
      )}

      {forecast && (
        <ForecastDialog
          item={forecast}
          today={today}
          categories={categories}
          onClose={() => setForecast(null)}
          onOpenOccurrence={(id) => {
            setForecast(null);
            onOpenTask(id, null);
          }}
        />
      )}

      {addDraft && (
        <AddTaskDialog
          initialDate={addDraft.date}
          initialTime={addDraft.time}
          categories={categories}
          defaultCategoryId={settingsQ.data?.default_category_id ?? null}
          timezone={timezone}
          onClose={() => setAddDraft(null)}
          onCreated={({ kind, date, title }) => {
            setAddDraft(null);
            flash(kind === 'offline' ? `“${title}” queued — will sync when online.` : `Added “${title}”.`);
            if (date && (date < range.from || date > range.to)) {
              setCursor(date);
              setAgenda(AGENDA_DEFAULT);
            }
          }}
        />
      )}
    </div>
  );
}

// Re-exported so tests can assert the history context wording without a DOM.
export { historyContextLabel };
