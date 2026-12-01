import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { deriveAbandoned, deriveChartFoot, deriveLongest, deriveMonthlyBars, monthLabel } from '../lib/review-data';
import { useUser } from '../lib/user';
import { dateKeyInZone, todayInZone } from '../lib/timezone';
import { Bars, CategoryBars, Heatmap, Tooltip, dayLabel, type TipData } from '../components/charts';
import { IconChevronRight } from '../components/icons';

const WEEKS = 12;

export function Review({ onOpenTask, onGoLedger }: { onOpenTask?: (id: number) => void; onGoLedger?: () => void }) {
  const { timezone } = useUser();
  const [tip, setTip] = useState<TipData | null>(null);
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);

  const review = useQuery({ queryKey: ['review', 'month'], queryFn: () => api.getReview('month') });
  const days = useQuery({ queryKey: ['review', 'days', WEEKS], queryFn: () => api.getReviewDays(WEEKS) });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories().then((r) => r.categories) });

  const today = todayInZone(new Date(), timezone);
  const data = review.data;

  const bars = useMemo(() => (data ? deriveMonthlyBars(data) : []), [data]);
  const foot = useMemo(() => (data ? deriveChartFoot(data.monthly) : null), [data]);
  const longest = useMemo(() => (data ? deriveLongest(data) : []), [data]);
  const abandoned = useMemo(() => (data ? deriveAbandoned(data) : []), [data]);

  const catBars = useMemo(() => {
    const cats = categories.data ?? [];
    return (data?.by_category ?? [])
      .map((c) => ({
        id: c.category_id ?? 0,
        name: c.name,
        color: cats.find((x) => x.id === c.category_id)?.color ?? 'var(--faint)',
        done: c.done,
        max: 0,
      }))
      .sort((a, b) => b.done - a.done);
  }, [data, categories.data]);

  const heatDays = useMemo(() => (days.data?.days ?? []).map((d) => ({ date: d.date, done: d.done, items: d.items })), [days.data]);
  const picked = pickedDay ? heatDays.find((d) => d.date === pickedDay) : null;

  if (review.isLoading) {
    return (
      <div className="list" aria-busy="true">
        {[0, 1, 2, 3].map((i) => <div className="skel" key={i}><span className="c shimmer" /><span className="l shimmer" /></div>)}
      </div>
    );
  }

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

  return (
    <div>
      <p className="insight">
        In <b>{monthKey ? monthLabel(monthKey) : 'this month'}</b> you recorded <em>{data.done}</em>{' '}
        {data.done === 1 ? 'task' : 'tasks'} and let go of {data.abandoned} with a reason.{' '}
        {data.still_open} {data.still_open === 1 ? 'item is' : 'items are'} still open
        {data.overdue > 0 ? <> — <em>{data.overdue}</em> overdue</> : null}.{' '}
        {rate >= 80 ? 'That is a steady month.' : rate >= 50 ? 'Half the fight is showing up.' : 'Quiet stretches happen.'}
      </p>

      <div className="kpis">
        <div className="kpi">
          <div className="k">Recorded</div>
          <div className="v">{data.done}</div>
          <div className="d">this month</div>
          <div className="bar" style={{ background: 'var(--accent)' }} />
        </div>
        <div className="kpi">
          <div className="k">Abandoned</div>
          <div className="v">{data.abandoned}</div>
          <div className="d">with a reason kept</div>
          <div className="bar" style={{ background: 'var(--faint)' }} />
        </div>
        <div className="kpi">
          <div className="k">Still open</div>
          <div className="v">{data.still_open}</div>
          <div className="d">{data.overdue} overdue</div>
          <div className="bar" style={{ background: 'var(--warn)' }} />
        </div>
        <div className="kpi">
          <div className="k">Completion</div>
          <div className="v">{rate}<small>%</small></div>
          <div className="d">{data.done} done · {data.abandoned} abandoned</div>
          <div className="bar" style={{ background: 'var(--plum)' }} />
        </div>
      </div>

      <div className="review-grid">
        <section className="card">
          <h3>Recorded days</h3>
          <div className="hint">
            {days.data?.from ? `${dayLabel(days.data.from)} → ${dayLabel(days.data.to)}` : `last ${WEEKS} weeks`} · {timezone}
          </div>
          <Heatmap
            days={heatDays}
            weeks={WEEKS}
            weekStart={6}
            today={today}
            onTip={setTip}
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

        <section className="card">
          <h3>Last 12 months</h3>
          <div className="hint">{pickedMonth ? `focused on ${monthLabel(pickedMonth)}` : 'recorded per month · tap a bar'}</div>
          <Bars
            bars={bars.map((b) => ({ key: b.month, short: b.short, label: b.label, value: b.done, max: b.max }))}
            onTip={setTip}
            selected={pickedMonth}
            onSelect={(k) => { setPickedMonth(pickedMonth === k ? null : k); setPickedDay(null); }}
          />
          <div className="foot">
            <div><b>{foot?.total ?? 0}</b><span>in 12 months</span></div>
            <div><b>{foot?.avgLabel ?? '0.0'}</b><span>avg / month</span></div>
            <div><b>{foot?.longestStreak ?? 0}</b><span>longest streak</span></div>
            <div><b>{foot?.thisMonth ?? 0}</b><span>this month</span></div>
          </div>
        </section>

        <section className="card">
          <h3>By category</h3>
          <div className="hint">recorded this month · categories keep their own hue</div>
          <CategoryBars bars={catBars} />
        </section>

        <section className="card">
          <h3>Open question</h3>
          <div className="hint">what has been open longest</div>
          {longest.length === 0 && <p style={{ fontSize: 13, color: 'var(--faint)' }}>Nothing open. Clean slate.</p>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {longest.map((t) => (
              <button
                key={t.id}
                onClick={() => onOpenTask?.(t.id)}
                style={{ display: 'flex', alignItems: 'center', gap: 9, border: 0, background: 'none', color: 'var(--text)', textAlign: 'left', padding: '6px 0', cursor: 'pointer' }}
              >
                <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.title}</span>
                <span className="mono" style={{ fontSize: 10.5, color: 'var(--faint)' }}>{t.daysOpen}d</span>
                <IconChevronRight width={13} height={13} />
              </button>
            ))}
          </div>
          <div className="foot" style={{ marginTop: 8 }}>
            <div><b>{data.skipped}</b><span>skipped</span></div>
            <div><b>{data.overdue}</b><span>overdue</span></div>
          </div>
        </section>

        <section className="card" style={{ gridColumn: '1 / -1' }}>
          <h3>Let go, with a reason</h3>
          <div className="hint">abandoning keeps the row and the reason forever</div>
          {abandoned.length === 0 && <p style={{ fontSize: 13, color: 'var(--faint)' }}>Nothing abandoned this month.</p>}
          {abandoned.map((t) => (
            <div key={t.id} style={{ padding: '9px 0', borderBottom: '1px solid var(--line)' }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                <span style={{ fontSize: 13.5, color: 'var(--dim)' }}>{t.title}</span>
                {t.abandonedAt && (
                  <span className="mono" style={{ fontSize: 10, color: 'var(--faint)', marginLeft: 'auto' }}>
                    {(dateKeyInZone(String(t.abandonedAt), timezone) ?? String(t.abandonedAt)).slice(5)}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--faint)', fontStyle: 'italic', marginTop: 2 }}>“{t.reason}”</div>
            </div>
          ))}
        </section>
      </div>

      <Tooltip tip={tip} />
    </div>
  );
}
