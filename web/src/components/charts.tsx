// Hand-rolled SVG/CSS charts for the Review screen. No chart library: every
// mark is a div or a path, so theming is pure CSS.
import { useId, useState } from 'react';
import type { ReactNode } from 'react';

export interface TipData {
  x: number;
  y: number;
  cap: string;
  val: ReactNode;
  sub?: string;
  items?: string[];
}

export function Tooltip({ tip }: { tip: TipData | null }) {
  if (!tip) return null;
  return (
    <div className="tip" role="status" style={{ left: tip.x, top: tip.y }}>
      <div className="t-cap">{tip.cap}</div>
      <div className="t-val">{tip.val}</div>
      {tip.sub && <div className="t-sub">{tip.sub}</div>}
      {tip.items && tip.items.length > 0 && (
        <div className="t-items">
          {tip.items.map((it, i) => (
            <span key={i}>· {it}</span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Level buckets from the design: 0, 1–2, 3–4, 5–7, 8+. */
export function heatLevel(done: number): 0 | 1 | 2 | 3 | 4 {
  if (done <= 0) return 0;
  if (done <= 2) return 1;
  if (done <= 4) return 2;
  if (done <= 7) return 3;
  return 4;
}

export interface HeatDay {
  date: string;
  done: number;
  items?: { id: number; title: string }[];
}

/** Column-per-week heatmap; rows follow the account's week start. */
export function heatWeeks(days: HeatDay[], weeks: number, weekStart: number, today: string): (HeatDay | null)[][] {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const anchor = new Date(`${today}T00:00:00.000Z`);
  const dow = anchor.getUTCDay();
  const sinceStart = (dow - weekStart + 7) % 7;
  const lastStart = new Date(anchor.getTime() - sinceStart * 864e5);
  const columns: (HeatDay | null)[][] = [];
  for (let w = weeks - 1; w >= 0; w--) {
    const start = new Date(lastStart.getTime() - w * 7 * 864e5);
    const col: (HeatDay | null)[] = [];
    for (let d = 0; d < 7; d++) {
      const date = new Date(start.getTime() + d * 864e5).toISOString().slice(0, 10);
      if (date > today) {
        col.push(null);
        continue;
      }
      col.push(byDate.get(date) ?? { date, done: 0, items: [] });
    }
    columns.push(col);
  }
  return columns;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function dayLabel(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${Number(m[3])} ${MONTH_SHORT[Number(m[2]) - 1]}`;
}

export function Heatmap({
  days,
  weeks,
  weekStart,
  today,
  onTip,
  onSelect,
}: {
  days: HeatDay[];
  weeks: number;
  weekStart: number;
  today: string;
  onTip: (t: TipData | null) => void;
  onSelect?: (day: HeatDay) => void;
}) {
  const uid = useId();
  const cols = heatWeeks(days, weeks, weekStart, today);
  return (
    <div>
      <div className="heat" style={{ gridTemplateColumns: `repeat(${cols.length}, 14px)` }}>
        {cols.flatMap((col, ci) =>
          col.map((cell, ri) => {
            if (!cell) {
              return <span key={`${uid}-${ci}-${ri}`} className="cell future" aria-hidden="true" />;
            }
            const lvl = heatLevel(cell.done);
            return (
              <button
                key={`${uid}-${ci}-${ri}`}
                className={`cell${lvl ? ` l${lvl}` : ''}`}
                aria-label={`${dayLabel(cell.date)}: ${cell.done} recorded`}
                onClick={() => onSelect?.(cell)}
                onMouseEnter={(e) => {
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  onTip({
                    x: r.left + r.width / 2,
                    y: r.top,
                    cap: dayLabel(cell.date),
                    val: `${cell.done} recorded`,
                    sub: cell.done === 0 ? 'nothing logged' : undefined,
                    items: (cell.items ?? []).slice(0, 3).map((i) => i.title),
                  });
                }}
                onMouseLeave={() => onTip(null)}
                onFocus={(e) => {
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  onTip({ x: r.left + r.width / 2, y: r.top, cap: dayLabel(cell.date), val: `${cell.done} recorded`, items: (cell.items ?? []).slice(0, 3).map((i) => i.title) });
                }}
                onBlur={() => onTip(null)}
              />
            );
          }),
        )}
      </div>
      <div className="hleg">
        less
        <i /><i className="l1" style={{ background: 'color-mix(in srgb, var(--accent) 22%, transparent)' }} />
        <i style={{ background: 'color-mix(in srgb, var(--accent) 42%, transparent)' }} />
        <i style={{ background: 'color-mix(in srgb, var(--accent) 64%, transparent)' }} />
        <i className="m" />
        more
      </div>
    </div>
  );
}

export function Bars({
  bars,
  onTip,
  selected,
  onSelect,
}: {
  bars: { key: string; short: string; label: string; value: number; max: number }[];
  onTip: (t: TipData | null) => void;
  selected?: string | null;
  onSelect?: (key: string) => void;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <div className="bars">
      {bars.map((b) => {
        const h = Math.max(2, Math.round((b.value / max) * 118));
        const dim = selected ? selected !== b.key : hover !== null && hover !== b.key;
        return (
          <button
            key={b.key}
            className={`col${selected === b.key ? ' sel' : ''}${dim ? ' dim' : ''}`}
            aria-label={`${b.label}: ${b.value} recorded`}
            onClick={() => onSelect?.(b.key)}
            onMouseEnter={(e) => {
              setHover(b.key);
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              onTip({ x: r.left + r.width / 2, y: r.top, cap: b.label, val: `${b.value} recorded` });
            }}
            onMouseLeave={() => { setHover(null); onTip(null); }}
            onFocus={(e) => {
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              onTip({ x: r.left + r.width / 2, y: r.top, cap: b.label, val: `${b.value} recorded` });
            }}
            onBlur={() => onTip(null)}
          >
            <span className="n">{b.value || ''}</span>
            <span className="bar" style={{ height: h }} />
            <span className="lb">{b.short}</span>
          </button>
        );
      })}
    </div>
  );
}

export function CategoryBars({ bars }: { bars: { id: number; name: string; color: string; done: number; max: number }[] }) {
  const max = Math.max(1, ...bars.map((b) => b.done));
  return (
    <div className="catbars">
      {bars.map((b) => (
        <div className="cb" key={b.id}>
          <span className="nm">
            <span className="cdot" style={{ width: 7, height: 7, borderRadius: '50%', background: b.color, flex: 'none' }} />
            <span>{b.name}</span>
          </span>
          <span className="tr"><i style={{ width: `${Math.max(4, Math.round((b.done / max) * 100))}%`, background: b.color }} /></span>
          <span className="n">{b.done}</span>
        </div>
      ))}
      {bars.length === 0 && <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>No categories recorded in this range.</span>}
    </div>
  );
}
