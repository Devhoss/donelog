import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { deriveAbandoned, deriveChartFoot, deriveLongest, deriveMonthlyBars, monthLabel } from '../lib/review-data';
import { useUser } from '../lib/user';
import { dateKeyInZone, todayInZone } from '../lib/timezone';
import { Bars, CategoryBars, Heatmap, Tooltip, dayLabel, type TipData } from '../components/charts';
import { IconChevronRight, IconLedger } from '../components/icons';
import { focusMonthInLedger } from '../lib/ledger-focus';
import { usePersistedState } from '../lib/ui-prefs';

const WEEKS = 12;
const RANGES: { key: string; label: string }[] = [
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: 'year', label: 'Year' },
  { key: 'all', label: 'All time' },
];
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function Review({ onOpenTask, onGoLedger }: { onOpenTask?: (id: number) => void; onGoLedger?: () => void }) {
  const { timezone } = useUser();
  const [tip, setTip] = useState<TipData | null>(null);
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);
  const [range, setRange] = usePersistedState('review.range', 'month', (v) => v === 'week' || v === 'month' || v === 'year' || v === 'all');
  const [monthSheet, setMonthSheet] = useState<string | null>(null);

  useEffect(() => {
    if (!monthSheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMonthSheet(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [monthSheet]);

  const review = useQuery({ queryKey: ['review', range], queryFn: () => api.getReview(range) });
  const days = useQuery({ queryKey: ['review', 'days', WEEKS], queryFn: () => api.getReviewDays(WEEKS) });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories().then((r) => r.categories) });
  const tasks = useQuery({ queryKey: ['tasks', 'all'], queryFn: () => api.listTasks('all').then((r) => r.tasks) });

  const today = todayInZone(new Date(), timezone);
  const data = review.data;

  const bars = useMemo(() => (data ? deriveMonthlyBars(data) : []), [data]);
  const foot = useMemo(() => (data ? deriveChartFoot(data.monthly) : null), [data]);
  const longest = useMemo(() => (data ? deriveLongest(data) : []), [data]);
  const abandoned = useMemo(() => (data ? deriveAbandoned(data) : []), [data]);

  // Every live category gets a row, including the quiet ones: a zero is
  // information, and an empty track says "nothing here" faster than absence.
  const catBars = useMemo(() => {
    const cats = (categories.data ?? []).filter((c) => !c.archived);
    const done = new Map((data?.by_category ?? []).map((c) => [c.category_id ?? 0, c.done]));
    const rows = cats.map((c) => ({
      id: c.id,
      name: c.name,
      color: c.color,
      done: done.get(c.id) ?? 0,
      max: 0,
    }));
    for (const c of data?.by_category ?? []) {
      if (c.category_id == null || rows.some((r) => r.id === c.category_id)) continue;
      rows.push({ id: c.category_id, name: c.name, color: 'var(--faint)', done: c.done, max: 0 });
    }
    return rows.sort((a, b) => b.done - a.done || a.name.localeCompare(b.name));
  }, [data, categories.data]);

  const busiest = useMemo(() => {
    const counts = new Array(7).fill(0);
    for (const d of days.data?.days ?? []) {
      counts[new Date(`${d.date}T00:00:00.000Z`).getUTCDay()] += d.done;
    }
    let best = 0;
    counts.forEach((v, i) => {
      if (v > counts[best]) best = i;
    });
    return { name: WEEKDAY[best], n: counts[best] };
  }, [days.data]);

  const colorFor = useMemo(() => {
    const catOf = new Map((tasks.data ?? []).map((t) => [t.id, t.category_id]));
    const byId = new Map((categories.data ?? []).map((c) => [c.id, c.color]));
    return (id: number) => byId.get(catOf.get(id) ?? -1) ?? 'var(--faint)';
  }, [tasks.data, categories.data]);

  const heatDays = useMemo(
    () =>
      (days.data?.days ?? []).map((d) => ({
        date: d.date,
        done: d.done,
        items: (d.items ?? []).map((i) => ({ ...i, color: colorFor(i.id) })),
      })),
    [days.data, colorFor],
  );

  // "4% of November's 47" — the hover panel needs the month's own total.
  const heatSub = useMemo(() => {
    const totals = new Map((data?.monthly ?? []).map((m) => [m.month, m.done]));
    return (date: string, done: number) => {
      const key = date.slice(0, 7);
      const total = totals.get(key) ?? 0;
      if (!done || !total) return undefined;
      const name = MONTH_FULL[Number(key.slice(5, 7)) - 1] ?? key;
      return `${Math.round((done / total) * 100)}% of ${name}'s ${total}`;
    };
  }, [data]);
  const picked = pickedDay ? heatDays.find((d) => d.date === pickedDay) : null;

  if (review.isError || !data) {
    return (
      <div className="errcard" role="alert">
        <div className="eic">!</div>
        <h3>Could not load Review</h3>
        <p>The server did not answer. Nothing is lost — try again when it is back.</p>
        <div className="eb">
          <button onClick={() => void review.refetch()}>Try again</button>
          {onGoLedger && <button className="g" onClick={onGoLedger}>Open the ledger</button>}
        </div>
      </div>
    );
  }

  const rate = Math.round((data.completion_rate ?? 0) * 100);
  const monthKey = data.monthly.length ? data.monthly[data.monthly.length - 1].month : '';
  const lead = catBars[0];
  const rangeLabel = range === 'week' ? 'this week' : range === 'month' ? 'this month' : range === 'year' ? 'this year' : 'all time';

  return (
    <div className="review">
      <header className="pagehead">
        <span className="kick">A changelog of a life</span>
        <h1>Kept, <em>counted.</em></h1>
        <div className="chiprow">
          {RANGES.map((r) => (
            <button key={r.key} className="chip" aria-pressed={range === r.key} onClick={() => setRange(r.key)}>
              {r.label}
            </button>
          ))}
        </div>
        <p className="insight">
          <b>{busiest.name}</b> is your busiest day.{' '}
          {lead ? (
            <>
              <b style={{ color: lead.color }}>{lead.name}</b> leads with <b>{lead.done}</b> of <b>{data.done}</b> items {rangeLabel}.
            </>
          ) : (
            <>Nothing recorded {rangeLabel} yet.</>
          )}
        </p>
      </header>

      <div className="kpis" key={`kpis-${range}`}>
        <div className="kpi" style={{ ['--c' as string]: 'var(--ok)', ['--i' as string]: 0 }}>
          <div className="k">Recorded</div>
          <div className="v">{data.done}</div>
          <div className="d">closed {rangeLabel}</div>
        </div>
        <div className="kpi" style={{ ['--c' as string]: 'var(--danger)', ['--i' as string]: 1 }}>
          <div className="k">Abandoned</div>
          <div className="v">{data.abandoned}</div>
          <div className="d">kept with a reason</div>
        </div>
        <div className="kpi" style={{ ['--c' as string]: 'var(--info)', ['--i' as string]: 2 }}>
          <div className="k">Still open</div>
          <div className="v">{data.still_open}</div>
          <div className="d">{data.overdue} owed</div>
        </div>
        <div className="kpi" style={{ ['--c' as string]: 'var(--warn)', ['--i' as string]: 3 }}>
          <div className="k">Completion</div>
          <div className="v">{rate}<small>%</small></div>
          <div className="d">of closed items</div>
        </div>
      </div>

      <div className="review-grid" key={`grid-${range}`}>
        <section className="rcard" style={{ ['--i' as string]: 0 }}>
          <h3>Recorded days</h3>
          <div className="ph">
            last {WEEKS} weeks · tap a day
          </div>
          <Heatmap
            days={heatDays}
            weeks={WEEKS}
            weekStart={6}
            today={today}
            onTip={setTip}
            subFor={(d) => heatSub(d.date, d.done)}
            onSelect={(d) => {
              setPickedDay(d.date);
              setPickedMonth(null);
            }}
          />
          <div style={{ marginTop: 12, minHeight: 34 }}>
            {picked ? (
              <div>
                <div className="mono" style={{ fontSize: 10.5, color: 'var(--faint)', letterSpacing: '.12em' }}>
                  {dayLabel(picked.date).toUpperCase()} · {picked.done} recorded
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 5 }}>
                  {(picked.items ?? []).map((i) => (
                    <button
                      key={i.id}
                      onClick={() => onOpenTask?.(i.id)}
                      style={{ border: 0, background: 'none', color: 'var(--dim)', textAlign: 'left', fontSize: 12.5, cursor: 'pointer', padding: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                    >
                      · {i.title}
                    </button>
                  ))}
                  {(picked.items ?? []).length === 0 && <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>Nothing recorded that day.</span>}
                </div>
              </div>
            ) : (
              <span style={{ fontSize: 12, color: 'var(--faint)' }}>Tap a square for the day’s rows.</span>
            )}
          </div>
        </section>

        <section className="rcard" style={{ ['--i' as string]: 1 }}>
          <h3>Items done per month</h3>
          <div className="ph">last 12 months · tap a month to open it in the Ledger</div>
          <Bars
            bars={bars.map((b) => ({ key: b.month, short: b.short, label: b.label, value: b.done, max: b.max }))}
            onTip={setTip}
            selected={pickedMonth}
            onSelect={(k) => {
              setPickedMonth(pickedMonth === k ? null : k);
              setPickedDay(null);
              setTip(null);
              if (pickedMonth !== k) setMonthSheet(k);
            }}
          />
          <div className="rfoot">
            <div><b>{foot?.avgLabel ?? '0.0'}</b><span>avg / mo</span></div>
            <div><b>{foot?.longestStreak ?? 0} mo</b><span>streak</span></div>
            <div><b>{foot?.thisMonth ?? 0}</b><span>this month</span></div>
          </div>
        </section>

        <section className="rcard" style={{ ['--i' as string]: 2 }}>
          <h3>By category</h3>
          <div className="ph">records closed {rangeLabel}</div>
          <CategoryBars bars={catBars} />
        </section>

        <section className="rcard" style={{ ['--i' as string]: 3 }}>
          <h3>Longest open</h3>
          <div className="ph">the owed ones, oldest first</div>
          {longest.length === 0 && <p style={{ fontSize: 13, color: 'var(--faint)' }}>Nothing open. Clean slate.</p>}
          <div>
            {longest.map((t, i) => (
              <button
                key={t.id}
                className="mini-row"
                style={{ ['--i' as string]: i, border: 0, background: 'none', width: '100%', textAlign: 'left', cursor: 'pointer', color: 'var(--text)' }}
                onClick={() => onOpenTask?.(t.id)}
              >
                <span className="cdot" style={{ background: colorFor(t.id) }} />
                <span className="g">{t.title}</span>
                <span className={`days${t.daysOpen > 30 ? ' hot' : ''}`}>{t.daysOpen}d open</span>
                <IconChevronRight width={13} height={13} />
              </button>
            ))}
          </div>
          <div className="rfoot">
            <div><b>{data.skipped}</b><span>skipped</span></div>
            <div><b>{data.overdue}</b><span>overdue</span></div>
          </div>
        </section>

        <section className="rcard" style={{ ['--i' as string]: 4 }}>
          <h3>Abandoned — kept with reasons</h3>
          <div className="ph">abandoning keeps the row and the reason forever</div>
          {abandoned.length === 0 && <p style={{ fontSize: 13, color: 'var(--faint)' }}>Nothing abandoned in this range.</p>}
          {abandoned.map((t) => (
            <div key={t.id} className="mini-row" style={{ alignItems: 'flex-start' }}>
              <span className="g" style={{ whiteSpace: 'normal' }}>
                <b style={{ fontWeight: 500 }}>{t.title}</b>
                <div style={{ fontSize: 12, color: 'var(--dim)', fontStyle: 'italic', marginTop: 3 }}>“{t.reason}”</div>
              </span>
              {t.abandonedAt && (
                <span className="mono" style={{ fontSize: 10, color: 'var(--faint)' }}>
                  {(dateKeyInZone(String(t.abandonedAt), timezone) ?? String(t.abandonedAt)).slice(5)}
                </span>
              )}
            </div>
          ))}
        </section>
      </div>

      {monthSheet && (
        <>
          <button className="scrim on monthpop" aria-label="Close month actions" onClick={() => setMonthSheet(null)} />
          <div className="asheet on" role="dialog" aria-modal="true" aria-label="Month selected">
            <div className="cap">Month selected</div>
            <div className="grp">
              <button
                onClick={() => {
                  const month = monthSheet;
                  setMonthSheet(null);
                  setPickedMonth(null);
                  focusMonthInLedger(month);
                  onGoLedger?.();
                }}
              >
                <IconLedger width={16} height={16} />
                Open {monthLabel(monthSheet)} in the Ledger
              </button>
            </div>
          </div>
        </>
      )}

      <Tooltip tip={tip} />
    </div>
  );
}
