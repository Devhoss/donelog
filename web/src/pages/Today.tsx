import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { TaskRow, useCompleteTask, useDeferTask } from '../components/TaskRow';
import { TaskDrawer } from '../components/TaskDrawer';
import type { Task, Category } from '../lib/types';
import { useUser } from '../lib/user';
import { addDaysInZone, todayInZone } from '../lib/timezone';
import { IconCalendar, IconChevronDown, IconInbox, IconX } from '../components/icons';

export type TodayTab = 'today' | 'overdue' | 'next7' | 'all' | 'recurring' | 'nodate' | 'deferred';
export type SortKey = 'due' | 'priority' | 'newest' | 'oldest' | 'category' | 'title' | 'manual';

/** The three scope chips the redesign shows. Overdue is a group inside Due. */
export type Scope = 'due' | 'upcoming' | 'someday';
/** The sidebar Views. Each one is an old predicate kept reachable by name. */
export type ViewKey = 'next7' | 'all' | 'recurring' | 'deferred' | 'flagged';

export const VIEW_LABELS: Record<ViewKey, string> = {
  next7: 'Next 7 days',
  all: 'All open',
  recurring: 'Recurring',
  deferred: 'Deferred',
  flagged: 'Flagged',
};

const SCOPES: [Scope, string][] = [
  ['due', 'Due'],
  ['upcoming', 'Upcoming'],
  ['someday', 'Someday'],
];

const SCOPE_TAB: Record<Scope, TodayTab> = { due: 'today', upcoming: 'next7', someday: 'nodate' };
const VIEW_TAB: Record<Exclude<ViewKey, 'flagged'>, TodayTab> = {
  next7: 'next7',
  all: 'all',
  recurring: 'recurring',
  deferred: 'deferred',
};

export function filterTodayTasks(tasks: Task[], tab: TodayTab, today: string): Task[] {
  if (tab === 'today') return tasks.filter((t) => !!t.due_at && t.due_at <= today);
  if (tab === 'overdue') return tasks.filter((t) => !!t.due_at && t.due_at < today);
  if (tab === 'next7') return tasks.filter((t) => !!t.due_at && t.due_at >= today && t.due_at <= addDaysInZone(today, 7));
  if (tab === 'recurring') return tasks.filter((t) => t.recurrence !== 'none');
  if (tab === 'nodate') return tasks.filter((t) => !t.due_at);
  if (tab === 'deferred') return tasks.filter((t) => t.status === 'deferred');
  return tasks;
}

/** Kept for callers that still hand Today a saved view shape. */
export function applyViewToToday(
  view: { tab?: string; cat?: number | null; sort?: string; flaggedOnly?: boolean },
  setTab: (t: TodayTab) => void,
  setCatFilter: (c: number | null) => void,
  setSort: (s: SortKey) => void,
  setFlaggedOnly: (b: boolean) => void,
): void {
  const validTabs: TodayTab[] = ['today', 'overdue', 'next7', 'all', 'recurring', 'nodate', 'deferred'];
  setTab((validTabs.includes(view.tab as TodayTab) ? view.tab as TodayTab : 'today'));
  setCatFilter(view.cat ?? null);
  const validSorts: SortKey[] = ['due', 'priority', 'newest', 'oldest', 'category', 'title', 'manual'];
  setSort((validSorts.includes(view.sort as SortKey) ? view.sort as SortKey : 'due'));
  setFlaggedOnly(!!view.flaggedOnly);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function dayChip(iso: string): { dow: string; num: string } {
  const d = new Date(`${iso}T00:00:00.000Z`);
  return { dow: DOW[d.getUTCDay()], num: String(d.getUTCDate()) };
}

function longDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  return `${DOW[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export function Today({
  focusTask,
  onRecorded,
  onOpenTask,
  activeView = null,
  onViewChange,
  activeCat = null,
  onCatChange,
}: {
  focusTask?: { id: number; nonce: number } | null;
  onRecorded?: (task: Task) => void;
  onOpenTask?: (id: number) => void;
  activeView?: ViewKey | null;
  onViewChange?: (view: ViewKey | null) => void;
  activeCat?: number | null;
  onCatChange?: (cat: number | null) => void;
}) {
  const { timezone } = useUser();
  const qc = useQueryClient();
  const [scope, setScope] = useState<Scope>('due');
  const [localView, setLocalView] = useState<ViewKey | null>(null);
  const [sort, setSort] = useState<SortKey>('due');
  const [localCat, setLocalCat] = useState<number | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ task: Task; x: number; y: number } | null>(null);
  const [daySel, setDaySel] = useState<string | null>(null);
  const [weekOffset, setWeekOffset] = useState(0);

  const view = activeView ?? localView;
  const catFilter = activeCat ?? localCat;
  const setCatFilter = (next: number | null) => {
    setLocalCat(next);
    onCatChange?.(next);
  };
  const setView = (next: ViewKey | null) => {
    setLocalView(next);
    onViewChange?.(next);
  };

  const all = useQuery({ queryKey: ['tasks', 'all'], queryFn: () => api.listTasks('all').then((r) => r.tasks) });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories().then((r) => r.categories) });
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api.getSettings().then((r) => r.settings) });
  const weekStart = typeof settings.data?.week_start === 'number' ? settings.data.week_start : 6;

  const complete = useCompleteTask();
  const defer = useDeferTask();

  useEffect(() => {
    void all.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const today = todayInZone(new Date(), timezone);

  // A week strip that starts on the account's week_start, not on Sunday.
  const week = useMemo(() => {
    const todayDow = new Date(`${today}T00:00:00.000Z`).getUTCDay();
    const sinceStart = (todayDow - weekStart + 7) % 7;
    const start = addDaysInZone(today, sinceStart * -1 + weekOffset * 7);
    return Array.from({ length: 7 }, (_, i) => addDaysInZone(start, i));
  }, [today, weekOffset, weekStart]);

  const openTasks = useMemo(
    () => (all.data ?? []).filter((t) => t.status === 'open' || t.status === 'deferred'),
    [all.data],
  );

  const effectiveTab: TodayTab = view ? (view === 'flagged' ? 'all' : VIEW_TAB[view]) : SCOPE_TAB[scope];
  const flaggedOnly = view === 'flagged';

  const tasks = useMemo(() => {
    let filtered = filterTodayTasks(openTasks, effectiveTab, daySel ?? today);
    if (flaggedOnly) filtered = filtered.filter((t) => t.priority === 'flag');
    if (catFilter) filtered = filtered.filter((t) => t.category_id === catFilter);
    const catName = (t: Task) => (categories.data ?? []).find((c) => c.id === t.category_id)?.name ?? '';
    const sorted = [...filtered];
    if (sort === 'due')
      sorted.sort((a, b) => {
        const fa = a.priority === 'flag' ? 0 : 1;
        const fb = b.priority === 'flag' ? 0 : 1;
        if (fa !== fb) return fa - fb;
        return (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999') || (a.due_time ?? '99:99').localeCompare(b.due_time ?? '99:99');
      });
    if (sort === 'priority')
      sorted.sort((a, b) => (a.priority === 'flag' ? 0 : 1) - (b.priority === 'flag' ? 0 : 1) || (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999') || b.seq - a.seq);
    if (sort === 'newest') sorted.sort((a, b) => b.seq - a.seq);
    if (sort === 'oldest') sorted.sort((a, b) => a.seq - b.seq);
    if (sort === 'category') sorted.sort((a, b) => catName(a).localeCompare(catName(b)) || (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999'));
    if (sort === 'title') sorted.sort((a, b) => a.title.localeCompare(b.title));
    if (sort === 'manual') sorted.sort((a, b) => a.seq - b.seq);
    return sorted;
  }, [openTasks, effectiveTab, flaggedOnly, catFilter, sort, categories.data, daySel, today]);

  const totals = useMemo(() => {
    const m = new Map<string, { open: number; done: number }>();
    const add = (iso: string, key: 'open' | 'done') => {
      const row = m.get(iso) ?? { open: 0, done: 0 };
      row[key] += 1;
      m.set(iso, row);
    };
    for (const t of all.data ?? []) {
      if (t.status === 'done') {
        if (t.completed_at) add(t.completed_at.slice(0, 10), 'done');
      } else if (t.status === 'open' && t.due_at) {
        add(t.due_at, 'open');
      }
    }
    return m;
  }, [all.data]);

  const grouped = useMemo(() => {
    const anchor = daySel ?? today;
    if (sort === 'priority') {
      const flag = tasks.filter((t) => t.priority === 'flag');
      const rest = tasks.filter((t) => t.priority !== 'flag');
      const groups: { key: string; name: string; items: Task[]; over?: boolean }[] = [];
      if (flag.length) groups.push({ key: 'flag', name: 'Flagged', items: flag, over: true });
      if (rest.length) groups.push({ key: 'rest', name: 'Everything else', items: rest });
      return groups;
    }
    if (sort !== 'due') {
      const name = view ? VIEW_LABELS[view] : SCOPES.find(([k]) => k === scope)?.[1] ?? 'Tasks';
      return tasks.length ? [{ key: 'flat', name, items: tasks }] : [];
    }
    const over = tasks.filter((t) => !!t.due_at && t.due_at < anchor);
    const due = tasks.filter((t) => t.due_at === anchor);
    const later = tasks.filter((t) => !!t.due_at && t.due_at > anchor);
    const none = tasks.filter((t) => !t.due_at);
    const groups: { key: string; name: string; items: Task[]; over?: boolean }[] = [];
    if (over.length) groups.push({ key: 'over', name: 'Overdue', items: over, over: true });
    if (due.length) groups.push({ key: 'today', name: daySel ? longDay(daySel) : 'Today', items: due });
    if (later.length) groups.push({ key: 'later', name: 'Upcoming', items: later });
    if (none.length) groups.push({ key: 'none', name: 'Someday', items: none });
    return groups;
  }, [tasks, sort, daySel, today, scope, view]);

  const catMap = useMemo(() => new Map((categories.data ?? []).map((c) => [c.id, c])), [categories.data]);
  const openTask = openId ? (all.data ?? []).find((t) => t.id === openId) ?? null : null;

  useEffect(() => {
    if (focusTask && Number.isFinite(focusTask.id)) setOpenId(focusTask.id);
  }, [focusTask?.id, focusTask?.nonce]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [menu]);

  const record = (task: Task) => {
    complete.mutate(task.id);
    onRecorded?.(task);
  };

  const visibleCategories = (categories.data ?? []).filter((c) => !c.archived);
  const scopeCount = (s: Scope) => filterTodayTasks(openTasks, SCOPE_TAB[s], daySel ?? today).length;

  return (
    <div>
      <div className="chiprow" role="tablist" aria-label="Scope">
        {SCOPES.map(([k, label]) => (
          <button
            key={k}
            role="tab"
            aria-selected={!view && scope === k}
            aria-pressed={!view && scope === k}
            className="chip"
            onClick={() => { setScope(k); setView(null); }}
          >
            {label} <span className="n">{scopeCount(k)}</span>
          </button>
        ))}
        {view && (
          <button className="chip" aria-pressed onClick={() => setView(null)} title={`Clear ${VIEW_LABELS[view]}`}>
            {VIEW_LABELS[view]} <span className="x">×</span>
          </button>
        )}
        <span className="spacer" />
        <button className="chip" aria-pressed={flaggedOnly} onClick={() => setView(flaggedOnly ? null : 'flagged')}>
          ⚑ Flagged
        </button>
      </div>

      <div className="chiprow" aria-label="Categories">
        <button className="chip" aria-pressed={catFilter === null} onClick={() => setCatFilter(null)}>All</button>
        {visibleCategories.map((c) => (
          <button
            key={c.id}
            className="chip dot"
            aria-pressed={catFilter === c.id}
            onClick={() => setCatFilter(catFilter === c.id ? null : c.id)}
          >
            <span className="cdot" style={{ width: 7, height: 7, borderRadius: '50%', background: c.color }} />
            {c.name}
          </button>
        ))}
        <span className="spacer" />
        <select
          aria-label="Sort"
          className="mono"
          value={sort}
          onChange={(e) => setSort(e.target.value as SortKey)}
          style={{ border: '1px solid var(--line)', borderRadius: 999, background: 'var(--bg2)', color: 'var(--dim)', fontSize: 11, padding: '6px 8px' }}
        >
          <option value="due">sort · due</option>
          <option value="priority">sort · priority</option>
          <option value="newest">sort · newest</option>
          <option value="oldest">sort · oldest</option>
          <option value="category">sort · category</option>
          <option value="title">sort · title</option>
          <option value="manual">sort · manual</option>
        </select>
      </div>

      <div className="weekstrip" aria-label="Week">
        <button className="icon-btn" aria-label="Previous week" onClick={() => setWeekOffset((w) => w - 1)}>
          <IconChevronDown style={{ transform: 'rotate(90deg)' }} />
        </button>
        {week.map((iso) => {
          const chip = dayChip(iso);
          const counts = totals.get(iso);
          return (
            <button
              key={iso}
              className={`wday${iso === today ? ' today' : ''}${daySel === iso ? ' sel' : ''}`}
              onClick={() => setDaySel(daySel === iso ? null : iso)}
              aria-pressed={daySel === iso}
              aria-label={longDay(iso)}
            >
              <span className="d">{chip.dow.slice(0, 2)}</span>
              <span className="n">{chip.num}</span>
              <span className="dot" style={{ background: counts?.open ? 'var(--warn)' : counts?.done ? 'var(--accent)' : 'transparent' }} />
            </button>
          );
        })}
        <button className="icon-btn" aria-label="Next week" onClick={() => setWeekOffset((w) => w + 1)}>
          <IconChevronDown style={{ transform: 'rotate(-90deg)' }} />
        </button>
        <button className="daypick" onClick={() => setDaySel(null)} title="Back to today">
          <IconCalendar />
          <b>{daySel ? longDay(daySel) : 'All of today'}</b>
        </button>
      </div>

      {all.isLoading && (
        <div className="list" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div className="skel" key={i}>
              <span className="c shimmer" />
              <span className="l shimmer" />
              <span className="l s shimmer" />
            </div>
          ))}
        </div>
      )}

      {all.isError && (
        <div className="errcard" role="alert">
          <div className="eic">!</div>
          <h3>Could not load your ledger</h3>
          <p>The server did not answer. Your changes stay queued and sync when it is back.</p>
          <div className="eb">
            <button onClick={() => void all.refetch()}>Try again</button>
          </div>
        </div>
      )}

      {!all.isLoading && !all.isError && tasks.length === 0 && (
        <div className="empty">
          <div className="stamp"><IconInbox /></div>
          <h3>
            {view === 'flagged' ? 'Nothing flagged' : effectiveTab === 'today' ? 'Nothing due. Good.' : 'Empty for now'}
          </h3>
          <p>
            {view || catFilter
              ? `No task matches ${view ? VIEW_LABELS[view] : 'this filter'}. Clear it to see the rest of the ledger.`
              : 'Capture the next thing in plain words above. DoneLog keeps the proof, not the clutter.'}
          </p>
          {(view || catFilter) && (
            <button className="btn sm" style={{ marginTop: 14 }} onClick={() => { setView(null); setCatFilter(null); }}>
              Clear filters <IconX width={12} height={12} />
            </button>
          )}
        </div>
      )}

      {grouped.map((g) => {
        const anchor = daySel ?? today;
        const done = g.key === 'today' ? totals.get(anchor)?.done ?? 0 : 0;
        const total = g.items.length + done;
        const pct = total ? Math.round((done / total) * 100) : 0;
        return (
          <div key={g.key}>
            <div className={`grouph${g.over ? ' over' : ''}`}>
              <span className="name">
                {g.name} · <b>{done} of {total}</b>
              </span>
              <span className="line"><i style={{ width: `${pct}%` }} /></span>
            </div>
            <div className="list">
              {g.items.map((t) => (
                <TaskRow
                  key={t.id}
                  task={t}
                  cat={t.category_id ? catMap.get(t.category_id) : undefined}
                  onOpen={() => (onOpenTask ? onOpenTask(t.id) : setOpenId(t.id))}
                  onComplete={() => record(t)}
                  onDefer={(until) => defer.mutate({ id: t.id, until })}
                  onMore={({ x, y }) => setMenu({ task: t, x, y })}
                />
              ))}
            </div>
          </div>
        );
      })}

      {!onOpenTask && openTask && (
        <TaskDrawer
          task={openTask}
          categories={categories.data ?? []}
          onClose={() => setOpenId(null)}
          onChanged={(updated: Task) => {
            for (const v of ['today', 'all', 'done', 'open']) {
              qc.setQueryData(['tasks', v], (old: any) =>
                ((old as any[]) ?? []).map((t: any) => (t.id === updated.id ? updated : t)),
              );
            }
          }}
        />
      )}

      {menu && (
        <div
          className="ctxmenu"
          role="menu"
          style={{ left: Math.min(menu.x - 160, window.innerWidth - 210), top: Math.min(menu.y + 6, window.innerHeight - 220) }}
          onClick={(e) => e.stopPropagation()}
        >
          <button role="menuitem" onClick={() => { setMenu(null); onOpenTask ? onOpenTask(menu.task.id) : setOpenId(menu.task.id); }}>Open details</button>
          <button role="menuitem" onClick={() => { setMenu(null); record(menu.task); }}>Record as done</button>
          <button role="menuitem" onClick={() => { setMenu(null); defer.mutate({ id: menu.task.id, until: addDaysInZone(today, 1) }); }}>
            Defer to tomorrow
          </button>
          <button role="menuitem" onClick={() => { setMenu(null); defer.mutate({ id: menu.task.id, until: addDaysInZone(today, 7) }); }}>
            Defer one week
          </button>
        </div>
      )}
    </div>
  );
}
