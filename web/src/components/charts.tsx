import { deriveCategoryBars, deriveMonthlyBars, formatPct } from '../lib/review-data';
import type { ReviewResult, ThemeName } from '../lib/types';
import { chartHue } from '../lib/contrast';

export function MonthlyBars({ review, selected, onSelect, theme = 'near-black' }: { review: ReviewResult; selected: string | null; onSelect: (month: string) => void; theme?: ThemeName }) {
  const bars = deriveMonthlyBars(review);
  const W = 640;
  const H = 210;
  const padB = 26;
  const padT = 18;
  const bw = W / 12;
  const gap = 12;
  const mx = Math.max(4, ...bars.map((b) => b.done));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Items done per month" style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}>
      <style>{`.col{transition:opacity .15s;cursor:pointer}svg:hover .col{opacity:.55}svg .col:hover{opacity:1}`}</style>
      <line x1={0} y1={H - padB} x2={W} y2={H - padB} stroke="var(--line)" strokeWidth={1} />
      {bars.map((b, i) => {
        const h = (b.done / mx) * (H - padB - padT);
        const x = i * bw + gap / 2;
        const w = bw - gap;
        const y = H - padB - h;
        const col = chartHue(i, theme);
        const isSel = selected === b.month;
        return (
          <g key={b.month}>
            <defs>
              <linearGradient id={`g${i}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={col} stopOpacity=".95" />
                <stop offset="1" stopColor={col} stopOpacity=".28" />
              </linearGradient>
            </defs>
            <rect
              className="col"
              x={x}
              y={y}
              width={w}
              height={Math.max(h, 0)}
              rx={4}
              fill={`url(#g${i})`}
              stroke={isSel ? 'var(--text)' : 'none'}
              strokeWidth={isSel ? 1.5 : 0}
              role="button"
              tabIndex={0}
              aria-label={`${b.label}: ${b.done} done`}
              onClick={() => onSelect(b.month)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(b.month);
                }
              }}
            >
              <animate attributeName="height" from="0" to={h} dur="0.7s" begin={`${i * 0.04}s`} fill="freeze" calcMode="spline" keySplines="0.2 0.8 0.2 1" keyTimes="0;1" values={`0;${h}`} />
              <animate attributeName="y" from={H - padB} to={y} dur="0.7s" begin={`${i * 0.04}s`} fill="freeze" calcMode="spline" keySplines="0.2 0.8 0.2 1" keyTimes="0;1" values={`${H - padB};${y}`} />
            </rect>
            <text x={x + w / 2} y={y - 6} textAnchor="middle" fontSize={10} fill="var(--dim)" fontFamily="var(--mono)">{b.done}</text>
            <text x={x + w / 2} y={H - 8} textAnchor="middle" fontSize={9.5} fill="var(--faint)" fontFamily="var(--mono)">{b.short}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function Donut({ review, rangeLabel = 'this month', theme = 'near-black' }: { review: ReviewResult; rangeLabel?: string; theme?: ThemeName }) {
  const R = 42;
  const C = 2 * Math.PI * R;
  const rate = typeof review.completion_rate === 'number' ? Math.min(1, Math.max(0, review.completion_rate)) : 0;
  const denom = (review.done ?? 0) + (review.abandoned ?? 0);
  const pct = denom > 0 ? rate : 0;
  const off = C * (1 - pct);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
      <svg viewBox="0 0 100 100" aria-label={`Completion ${formatPct(pct)}`} style={{ width: 104, height: 104, flex: 'none', transform: 'rotate(-90deg)' }}>
        <defs>
          <linearGradient id="rg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={chartHue(1, theme)} />
            <stop offset="1" stopColor={chartHue(5, theme)} />
          </linearGradient>
        </defs>
        <circle cx="50" cy="50" r={R} fill="none" stroke="var(--raise)" strokeWidth="9" />
        <circle cx="50" cy="50" r={R} fill="none" stroke="url(#rg)" strokeWidth="9" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={off} style={{ transition: 'stroke-dashoffset 1s cubic-bezier(.2,.8,.2,1)' }} />
      </svg>
      <div>
        <div style={{ fontSize: 30, fontWeight: 600, letterSpacing: '-.03em', fontFamily: 'var(--sans, var(--ui))' }}>{formatPct(pct)}</div>
        <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--faint)', lineHeight: 1.5 }}>
          {review.abandoned ?? 0} abandoned {rangeLabel}. Abandoning with a reason is a decision, not a failure — it stays countable.
        </p>
      </div>
    </div>
  );
}

export function CategoryBars({ review, colors }: { review: ReviewResult; colors: Map<number, string> }) {
  const rows = deriveCategoryBars(review);
  if (!rows.length) return <p style={{ color: 'var(--faint)', fontSize: 13 }}>No category activity in this range.</p>;
  const max = Math.max(1, ...rows.map((r) => r.done));
  const fallback = ['#0A84FF', '#30D158', '#FF375F', '#FF9F0A', '#BF5AF2'];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
      {rows.map((row, i) => {
        const color = colors.get(row.categoryId) ?? fallback[i % fallback.length];
        const w = max > 0 ? (row.done / max) * 100 : 0;
        return (
          <div key={row.categoryId} style={{ display: 'grid', gridTemplateColumns: '88px minmax(0,1fr) auto', alignItems: 'center', gap: 10, fontSize: 13 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--dim)', minWidth: 0 }}>
              <span className="cat-dot" style={{ background: color, color }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{row.name}</span>
            </span>
            <span style={{ height: 9, borderRadius: 6, background: 'var(--raise)', overflow: 'hidden', position: 'relative', display: 'block' }}>
              <span style={{ display: 'block', height: '100%', borderRadius: 6, width: `${w}%`, background: `linear-gradient(90deg, ${color}, ${color}55)` }} />
            </span>
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--dim)', textAlign: 'right', whiteSpace: 'nowrap' }}>
              {row.done} done{row.abandoned ? ` · ${row.abandoned} left` : ''}
            </span>
          </div>
        );
      })}
    </div>
  );
}
