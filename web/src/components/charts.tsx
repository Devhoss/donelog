import { deriveCategoryBars, deriveMonthlyBars, donutStroke, formatPct } from '../lib/review-data';
import type { ReviewResult } from '../lib/types';

export function MonthlyBars({ review, selected, onSelect }: { review: ReviewResult; selected: string | null; onSelect: (month: string) => void }) {
  const bars = deriveMonthlyBars(review);
  const W = 640;
  const H = 210;
  const padL = 8;
  const padR = 8;
  const padT = 22;
  const padB = 26;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const slot = bars.length ? innerW / bars.length : innerW;
  const barW = Math.min(34, slot * 0.62);
  const max = bars.reduce((m, b) => Math.max(m, b.max), 0) || 1;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Items done per month" style={{ width: '100%', height: 'auto', display: 'block' }}>
      {bars.map((b, i) => {
        const cx = padL + slot * i + slot / 2;
        const x = cx - barW / 2;
        const h = max > 0 ? (b.done / max) * innerH : 0;
        const y = padT + (innerH - h);
        const isSel = selected === b.month;
        const isLast = i === bars.length - 1;
        return (
          <g
            key={b.month}
            role="button"
            tabIndex={0}
            aria-label={`${b.label}: ${b.done} done`}
            style={{ cursor: 'pointer' }}
            onClick={() => onSelect(b.month)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelect(b.month);
              }
            }}
          >
            <rect x={x} y={y} width={barW} height={Math.max(h, 2)} rx={4} fill={isSel ? 'var(--accent)' : isLast ? 'var(--text)' : 'var(--raise)'} opacity={isSel || isLast ? 1 : 0.9} stroke={isSel ? 'var(--faint)' : 'none'} strokeWidth={isSel ? 1 : 0} />
            <text x={cx} y={y - 8} textAnchor="middle" fontSize={11} fill="var(--text)" fontFamily="var(--mono)" fontWeight={isSel || isLast ? 700 : 400}>
              {b.done}
            </text>
            <text x={cx} y={H - 8} textAnchor="middle" fontSize={10.5} fill={isSel ? 'var(--text)' : 'var(--faint)'} fontFamily="var(--mono)">
              {b.short}
            </text>
          </g>
        );
      })}
      <line x1={padL} y1={padT + innerH + 0.5} x2={W - padR} y2={padT + innerH + 0.5} stroke="var(--line)" strokeWidth={1} />
    </svg>
  );
}

export function Donut({ review }: { review: ReviewResult }) {
  const size = 120;
  const r = 48;
  const c = 2 * Math.PI * r;
  const rate = typeof review.completion_rate === 'number' ? Math.min(1, Math.max(0, review.completion_rate)) : 0;
  const denom = (review.done ?? 0) + (review.abandoned ?? 0);
  const pct = denom > 0 ? rate : 0;
  const dash = donutStroke(pct, c);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
      <svg viewBox={`0 0 ${size} ${size}`} aria-label={`Completion ${formatPct(pct)}`} style={{ width: 120, height: 120, flex: 'none' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-2)" strokeWidth={12} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={12}
          strokeLinecap="round"
          strokeDasharray={`${dash} ${c - dash}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
        <text x={size / 2} y={size / 2 + 1} textAnchor="middle" dominantBaseline="middle" fontSize={22} fontWeight={700} fill="var(--text)" fontFamily="var(--serif)">
          {formatPct(pct)}
        </text>
      </svg>
      <div>
        <div className="mono" style={{ fontSize: 22, fontWeight: 700 }}>{formatPct(pct)}</div>
        <p style={{ margin: '4px 0 0', color: 'var(--dim)', fontSize: 12.5 }}>
          done ÷ (done + abandoned) · {review.done ?? 0} / {denom}
        </p>
      </div>
    </div>
  );
}

export function CategoryBars({ review, colors }: { review: ReviewResult; colors: Map<number, string> }) {
  const rows = deriveCategoryBars(review);
  if (!rows.length) return <p style={{ color: 'var(--faint)', fontSize: 13 }}>No category activity in this range.</p>;
  const max = Math.max(1, ...rows.map((r) => r.done));
  const fallback = ['#0A84FF', '#30D158', '#FF375F', '#FF9F0A', '#BF5AF2', '#64D2FF', '#5E5CE6'];
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {rows.map((row, i) => {
        const color = colors.get(row.categoryId) ?? fallback[i % fallback.length];
        const w = max > 0 ? (row.done / max) * 100 : 0;
        return (
          <div key={row.categoryId}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <span style={{ width: 9, height: 9, borderRadius: '50%', background: color, flex: 'none', display: 'inline-block' }} />
              <span style={{ fontSize: 13.5 }}>{row.name}</span>
              <span className="mono" style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--dim)' }}>
                {row.done} done · {row.abandoned} abandoned · {row.open} open
              </span>
            </div>
            <div style={{ height: 8, borderRadius: 99, background: 'var(--surface-2)', overflow: 'hidden' }}>
              <div style={{ width: `${w}%`, height: '100%', background: color, borderRadius: 99 }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
