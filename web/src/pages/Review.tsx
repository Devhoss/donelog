import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { CategoryBars, Donut, MonthlyBars } from '../components/charts';
import { deriveAbandoned, deriveKpis, deriveLongest, formatPct, monthLabel } from '../lib/review-data';

type Range = 'week' | 'month' | 'year' | 'all';

const RANGES: [Range, string][] = [
  ['week', 'This week'],
  ['month', 'This month'],
  ['year', 'This year'],
  ['all', 'All time'],
];

function Panel({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 'var(--rad)', padding: 16 }}>
      <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{title}</h3>
      <div style={{ color: 'var(--faint)', fontSize: 12, margin: '2px 0 10px' }}>{hint}</div>
      {children}
    </section>
  );
}

export function Review() {
  const [range, setRange] = useState<Range>('month');
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);

  const review = useQuery({ queryKey: ['review', range], queryFn: () => api.getReview(range) });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories().then((r) => r.categories) });

  const data = review.data;
  const kpis = useMemo(() => (data ? deriveKpis(data) : null), [data]);
  const colors = useMemo(() => new Map((categories.data ?? []).map((c) => [c.id, c.color])), [categories.data]);
  const longest = useMemo(() => (data ? deriveLongest(data) : []), [data]);
  const abandoned = useMemo(() => (data ? deriveAbandoned(data) : []), [data]);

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
      <p style={{ fontFamily: 'var(--serif)', fontSize: 21, margin: '6px 0 12px' }}>
        A changelog of a life, <em>kept</em>.
      </p>

      <div className="seg" style={{ display: 'flex', gap: 4, marginBottom: 14 }} role="tablist" aria-label="Review range">
        {RANGES.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={range === k} aria-pressed={range === k} onClick={() => setRange(k)}>
            {label}
          </button>
        ))}
      </div>

      {review.isLoading && <p>Loading…</p>}
      {review.isError && (
        <div className="empty">
          Could not load review. <button className="btn" onClick={() => void review.refetch()}>Retry</button>
        </div>
      )}

      {data && kpis && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10, marginBottom: 14 }}>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 'var(--rad)', padding: '14px 16px' }}>
              <div className="mono" style={{ fontSize: 30, fontWeight: 700 }}>{kpis.done}</div>
              <div style={{ color: 'var(--dim)', fontSize: 12.5 }}>Done</div>
            </div>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 'var(--rad)', padding: '14px 16px' }}>
              <div className="mono" style={{ fontSize: 30, fontWeight: 700 }}>{kpis.abandoned}</div>
              <div style={{ color: 'var(--dim)', fontSize: 12.5 }}>Abandoned</div>
            </div>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 'var(--rad)', padding: '14px 16px' }}>
              <div className="mono" style={{ fontSize: 30, fontWeight: 700 }}>{kpis.stillOpen}</div>
              <div style={{ color: 'var(--dim)', fontSize: 12.5 }}>Still open · {kpis.overdue} overdue</div>
            </div>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 'var(--rad)', padding: '14px 16px' }}>
              <div className="mono" style={{ fontSize: 30, fontWeight: 700 }}>{formatPct(kpis.completionRate)}</div>
              <div style={{ color: 'var(--dim)', fontSize: 12.5 }}>Completion rate</div>
            </div>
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

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(300px,1fr))', gap: 12 }}>
            <Panel title="Items done per month" hint="last 12 months · click a bar to filter Done Log">
              <MonthlyBars review={data} selected={selectedMonth} onSelect={(m) => setSelectedMonth((prev) => (prev === m ? null : m))} />
            </Panel>
            <Panel title="Completion rate" hint="done ÷ (done + abandoned)">
              <Donut review={data} />
              <div style={{ marginTop: 16, fontSize: 11, color: 'var(--faint)', textTransform: 'uppercase', letterSpacing: '.08em' }}>By category</div>
              <div style={{ marginTop: 8 }}>
                <CategoryBars review={data} colors={colors} />
              </div>
            </Panel>
            <Panel title="Still open the longest" hint="the avoided items · days since capture">
              {longest.length === 0 && <p style={{ color: 'var(--faint)', fontSize: 13 }}>Nothing open. Capture something in Today.</p>}
              {longest.map((t) => (
                <div key={t.id} className="act-row">
                  <span>{t.title}</span>
                  <span className="e">{t.daysOpen}d</span>
                </div>
              ))}
            </Panel>
            <Panel title="Abandoned, with reasons" hint="visible here only · never deleted">
              {abandoned.length === 0 && <p style={{ color: 'var(--faint)', fontSize: 13 }}>Nothing abandoned in this range.</p>}
              {abandoned.map((t) => (
                <div key={t.id} style={{ padding: '9px 0', borderBottom: '1px solid var(--line-soft)' }}>
                  <div style={{ fontSize: 13.5 }}>{t.title}</div>
                  <div style={{ color: 'var(--dim)', fontSize: 12.5 }}>{t.reason}</div>
                </div>
              ))}
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
