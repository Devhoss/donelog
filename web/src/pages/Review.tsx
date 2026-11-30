import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { CategoryBars, Donut, MonthlyBars } from '../components/charts';
import { bestMonth, deriveAbandoned, deriveChartFoot, deriveKpis, deriveLongest, formatPct, monthLabel } from '../lib/review-data';
import { useTheme } from '../lib/settings';
import { useUser } from '../lib/user';
import { dateKeyInZone } from '../lib/timezone';

type Range = 'week' | 'month' | 'year' | 'all';

const RANGES: [Range, string][] = [
  ['week', 'This week'],
  ['month', 'This month'],
  ['year', 'This year'],
  ['all', 'All time'],
];

const RANGE_LABEL: Record<Range, string> = { week: 'this week', month: 'this month', year: 'this year', all: 'all time' };

function Panel({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section style={{ border: '1px solid var(--line)', borderRadius: 'var(--rad)', background: 'var(--surface)', padding: 16, minWidth: 0 }}>
      <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, letterSpacing: '-.01em', fontFamily: 'var(--sans, var(--ui))' }}>{title}</h3>
      <div className="mono" style={{ color: 'var(--faint)', fontSize: 11, marginBottom: 14 }}>{hint}</div>
      {children}
    </section>
  );
}

function Kpi({ k, v, d, c, suffix }: { k: string; v: React.ReactNode; d: string; c: string; suffix?: string }) {
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 'var(--rad)', padding: '15px 16px', background: 'var(--surface)', position: 'relative', overflow: 'hidden' }}>
      <div className="mono" style={{ fontSize: 10, letterSpacing: '.18em', textTransform: 'uppercase', color: 'var(--faint)' }}>{k}</div>
      <div style={{ fontSize: 38, fontWeight: 600, letterSpacing: '-.04em', lineHeight: 1.1, marginTop: 6, fontVariantNumeric: 'tabular-nums', fontFamily: 'var(--sans, var(--ui))' }}>
        {v}{suffix && <small style={{ fontSize: 17, color: 'var(--faint)', fontWeight: 400, marginLeft: 2 }}>{suffix}</small>}
      </div>
      <div style={{ fontSize: 12, color: 'var(--dim)', marginTop: 2 }}>{d}</div>
      <span style={{ position: 'absolute', inset: 'auto 0 0 0', height: 2, background: c }} />
    </div>
  );
}

export function Review() {
  const [range, setRange] = useState<Range>('month');
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const { state: themeState } = useTheme();
  const { timezone } = useUser();
  const theme = themeState.theme;

  const review = useQuery({ queryKey: ['review', range], queryFn: () => api.getReview(range) });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories().then((r) => r.categories) });

  const data = review.data;
  const kpis = useMemo(() => (data ? deriveKpis(data) : null), [data]);
  const colors = useMemo(() => new Map((categories.data ?? []).map((c) => [c.id, c.color])), [categories.data]);
  const longest = useMemo(() => (data ? deriveLongest(data) : []), [data]);
  const abandoned = useMemo(() => (data ? deriveAbandoned(data) : []), [data]);
  const foot = useMemo(() => (data ? deriveChartFoot(data.monthly ?? []) : null), [data]);
  const seriesNote = useMemo(() => {
    if (!data || !foot) return 'last 12 months';
    const bm = bestMonth(data.monthly ?? []);
    return `${foot.total} items closed in the last 12 months${bm ? ` · best month ${monthLabel(bm)}` : ''} · each recurring instance counted separately`;
  }, [data, foot]);

  // Mechanism: persist the chosen month to sessionStorage and broadcast an event so the DoneLog view can apply it.
  const goToDoneLog = (month: string) => {
    try {
      sessionStorage.setItem('donelog:logMonth', month);
    } catch {}
    try {
      window.dispatchEvent(new CustomEvent('donelog:focus-month', { detail: { month } }));
    } catch {}
    try {
      const btn = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === 'DoneLog');
      btn?.click();
    } catch {}
  };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 18, flexWrap: 'wrap', marginBottom: 18 }}>
        <p style={{ fontFamily: 'var(--serif)', fontSize: 34, lineHeight: 1.1, letterSpacing: '-.02em', margin: 0, maxWidth: 520 }}>
          A changelog of a life, <em style={{ color: 'var(--ok)', fontStyle: 'italic' }}>kept</em>.
        </p>
        <span style={{ flex: 1 }} />
        <div className="seg" role="tablist" aria-label="Review range" style={{ minWidth: 0, flexShrink: 1 }}>
          {RANGES.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={range === k} aria-pressed={range === k} onClick={() => setRange(k)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {review.isLoading && <p>Loading…</p>}
      {review.isError && (
        <div className="empty">
          Could not load review. <button className="btn" onClick={() => void review.refetch()}>Retry</button>
        </div>
      )}

      {data && kpis && foot && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,minmax(0,1fr))', gap: 12, marginBottom: 14 }} className="review-kpis">
            <Kpi k="Done" v={kpis.done} d={`closed ${RANGE_LABEL[range]}`} c="var(--ok)" />
            <Kpi k="Abandoned" v={kpis.abandoned} d="kept with a reason" c="var(--danger)" />
            <Kpi k="Still open" v={kpis.stillOpen} d={`${kpis.overdue} overdue`} c="var(--info)" />
            <Kpi k="Completion" v={formatPct(kpis.completionRate)} d={`${kpis.done} of ${kpis.done + kpis.abandoned} closed items`} c="var(--warn)" />
          </div>

          {selectedMonth && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 12, padding: '10px 12px', marginBottom: 14 }}>
              <span style={{ fontSize: 13.5 }}>
                Month <b>{monthLabel(selectedMonth)}</b> selected
              </span>
              <span style={{ flex: 1 }} />
              <button className="btn" onClick={() => setSelectedMonth(null)}>Clear</button>
              <button className="btn primary" onClick={() => goToDoneLog(selectedMonth)}>View in Done Log</button>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.35fr) minmax(0,1fr)', gap: 12, alignItems: 'start' }} className="review-panels">
            <Panel title="Items done per month" hint={seriesNote}>
              <MonthlyBars review={data} selected={selectedMonth} theme={theme} onSelect={(m) => { setSelectedMonth((prev) => (prev === m ? null : m)); goToDoneLog(m); }} />
              <div style={{ display: 'flex', gap: 22, marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--line-soft)', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <b style={{ fontSize: 17, fontWeight: 600 }}>{foot.avgLabel}</b>
                  <span className="mono" style={{ fontSize: 9.5, letterSpacing: '.14em', textTransform: 'uppercase', color: 'var(--faint)' }}>avg / month</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <b style={{ fontSize: 17, fontWeight: 600 }}>{foot.longestStreak} mo</b>
                  <span className="mono" style={{ fontSize: 9.5, letterSpacing: '.14em', textTransform: 'uppercase', color: 'var(--faint)' }}>longest streak</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <b style={{ fontSize: 17, fontWeight: 600 }}>{foot.thisMonth}</b>
                  <span className="mono" style={{ fontSize: 9.5, letterSpacing: '.14em', textTransform: 'uppercase', color: 'var(--faint)' }}>this month</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <b style={{ fontSize: 17, fontWeight: 600 }}>{data.abandoned ?? 0}</b>
                  <span className="mono" style={{ fontSize: 9.5, letterSpacing: '.14em', textTransform: 'uppercase', color: 'var(--faint)' }}>abandoned in period</span>
                </div>
                <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', minWidth: 0 }}>
                  <span style={{ fontSize: 11, color: 'var(--faint)' }}>click a column to open that month in the Done Log</span>
                </div>
              </div>
            </Panel>
            <Panel title="Completion rate" hint="done ÷ (done + abandoned)">
              <Donut review={data} rangeLabel={RANGE_LABEL[range]} theme={theme} />
              <div className="mono" style={{ marginTop: 22, fontSize: 9.5, letterSpacing: '.18em', textTransform: 'uppercase', color: 'var(--faint)' }}>By category</div>
              <div style={{ marginTop: 12 }}>
                <CategoryBars review={data} colors={colors} />
              </div>
            </Panel>
            <Panel title="Still open the longest" hint="the avoided items · days since capture">
              {longest.length === 0 && <p style={{ color: 'var(--faint)', fontSize: 13 }}>Nothing open. Capture something in Today.</p>}
              {longest.slice(0, 6).map((t) => (
                <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 0', borderBottom: '1px solid var(--line-soft)', fontSize: 13.5 }}>
                  <span className="cat-dot" style={{ background: 'var(--accent)' }} />
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.title}</span>
                  <span className="mono" style={{ fontSize: 11.5, color: t.daysOpen > 60 ? 'var(--danger)' : 'var(--warn)' }}>{t.daysOpen}d</span>
                </div>
              ))}
            </Panel>
            <Panel title="Abandoned, with reasons" hint="visible here only · never deleted">
              {abandoned.length === 0 && <p style={{ color: 'var(--faint)', fontSize: 13 }}>Nothing abandoned {RANGE_LABEL[range]}.</p>}
              {abandoned.slice(0, 6).map((t) => {
                const date = dateKeyInZone(t.abandonedAt, timezone)?.slice(5) ?? '';
                return (
                  <div key={t.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '9px 0', borderBottom: '1px solid var(--line-soft)', fontSize: 13.5 }}>
                    <span className="cat-dot" style={{ background: 'var(--danger)', marginTop: 6 }} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block' }}>{t.title}</span>
                      <span style={{ display: 'block', color: 'var(--faint)', fontSize: 12, fontStyle: 'italic', marginTop: 2 }}>&ldquo;{t.reason}&rdquo;</span>
                    </span>
                    {date && <span className="mono" style={{ fontSize: 11.5, color: 'var(--faint)' }}>{date}</span>}
                  </div>
                );
              })}
            </Panel>
          </div>
        </>
      )}
      <style>{`@media (max-width: 1180px){ .review-panels{ grid-template-columns: minmax(0,1fr) !important; } .review-kpis{ grid-template-columns: repeat(2,minmax(0,1fr)) !important; } }`}</style>
    </div>
  );
}
