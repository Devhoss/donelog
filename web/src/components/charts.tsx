// Hand-rolled SVG/CSS charts for the Review screen. No chart library: every
// mark is a div or a path, so theming is pure CSS.
import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

export interface TipItem {
  title: string;
  color?: string;
}

export interface TipData {
  /** Cursor position; the panel places itself beside it like the redesign. */
  x: number;
  y: number;
  cap: string;
  val: ReactNode;
  sub?: string;
  subTone?: 'up' | 'down';
  sub2?: string;
  items?: TipItem[];
  note?: string;
}

export function Tooltip({ tip }: { tip: TipData | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!tip || !ref.current) {
      setPos(null);
      return;
    }
    const r = ref.current.getBoundingClientRect();
    let left = tip.x + 16;
    let top = tip.y + 18;
    if (left + r.width > window.innerWidth - 10) left = tip.x - r.width - 16;
    if (top + r.height > window.innerHeight - 10) top = tip.y - r.height - 14;
    setPos({ left: Math.max(8, left), top: Math.max(8, top) });
  }, [tip]);

  if (!tip) return null;
  return (
    <div
      ref={ref}
      className={`tip${pos ? ' on' : ''}`}
      role="status"
      style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999 }}
    >
      <div className="tt">{tip.cap}</div>
      <div className="tv">{tip.val}</div>
      {tip.sub && <div className={`ts${tip.subTone ? ` ${tip.subTone}` : ''}`}>{tip.sub}</div>}
      {tip.sub2 && <div className="ts">{tip.sub2}</div>}
      {tip.items?.map((it, i) => (
        <div className="ti" key={i}>
          <i style={{ background: it.color ?? 'var(--faint)' }} />
          <span>{it.title}</span>
        </div>
      ))}
      {tip.note && <div className="tn">{tip.note}</div>}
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
  items?: { id: number; title: string; color?: string }[];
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
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()];
  return `${wd} ${Number(m[3])} ${MONTH_SHORT[Number(m[2]) - 1]}`;
}

export function Heatmap({
  days,
  weeks,
  weekStart,
  today,
  onTip,
  onSelect,
  subFor,
}: {
  days: HeatDay[];
  weeks: number;
  weekStart: number;
  today: string;
  onTip: (t: TipData | null) => void;
  onSelect?: (day: HeatDay) => void;
  subFor?: (day: HeatDay) => string | undefined;
}) {
  const uid = useId();
  const cols = heatWeeks(days, weeks, weekStart, today);
  return (
    <div>
      <div className="heat">
        {cols.flatMap((col, ci) =>
          col.map((cell, ri) => {
            if (!cell) {
              return <span key={`${uid}-${ci}-${ri}`} className="cell future" aria-hidden="true" />;
            }
            const lvl = heatLevel(cell.done);
            return (
              <button
                key={`${uid}-${ci}-${ri}`}
                style={{ ['--i' as string]: ci * 7 + ri }}
                className={`cell${lvl ? ` l${lvl}` : ''}${cell.date === today ? ' today' : ''}`}
                aria-label={`${dayLabel(cell.date)}: ${cell.done} recorded`}
                onClick={() => onSelect?.(cell)}
                onMouseEnter={(e) => {
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  onTip({
                    x: e.clientX || r.left + r.width / 2,
                    y: e.clientY || r.top,
                    cap: dayLabel(cell.date),
                    val: (
                      <>
                        <b>{cell.done}</b> {cell.done === 1 ? 'item recorded' : 'items recorded'}
                      </>
                    ),
                    sub: cell.done === 0 ? 'Nothing recorded' : subFor?.(cell),
                    items: cell.done === 0 ? undefined : (cell.items ?? []).slice(0, 3),
                  });
                }}
                onMouseLeave={() => onTip(null)}
                onFocus={(e) => {
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  onTip({
                    x: r.left + r.width / 2,
                    y: r.top,
                    cap: dayLabel(cell.date),
                    val: (
                      <>
                        <b>{cell.done}</b> {cell.done === 1 ? 'item recorded' : 'items recorded'}
                      </>
                    ),
                    sub: cell.done === 0 ? 'Nothing recorded' : subFor?.(cell),
                    items: cell.done === 0 ? undefined : (cell.items ?? []).slice(0, 3),
                  });
                }}
                onBlur={() => onTip(null)}
              />
            );
          }),
        )}
      </div>
      <div className="hleg">
        <span>less</span>
        <i className="l0" /><i className="l1" /><i className="l2" /><i className="l3" /><i className="l4" />
        <span>more</span>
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
  const avg = Math.round(bars.reduce((sum, b) => sum + b.value, 0) / Math.max(1, bars.length));
  const lastKey = bars[bars.length - 1]?.key;
  // The panel explains the number: change against last month, and against
  // the 12-month average — the same arithmetic the footer prints.
  const tipFor = (b: (typeof bars)[number], bi: number): TipData => {
    const prev = bi > 0 ? bars[bi - 1] : null;
    const delta = prev ? b.value - prev.value : 0;
    const pct = prev && prev.value > 0 ? Math.round((delta / prev.value) * 100) : null;
    const vsAvg = b.value - avg;
    return {
      x: 0,
      y: 0,
      cap: `${b.label}${b.key === lastKey ? ' · so far' : ''}`,
      val: (
        <>
          <b>{b.value}</b> recorded
        </>
      ),
      sub: prev
        ? `${delta >= 0 ? '▲ +' : '▼ '}${delta}${pct == null ? '' : ` (${delta >= 0 ? '+' : ''}${pct}%)`} vs ${prev.short}`
        : undefined,
      subTone: prev ? (delta >= 0 ? 'up' : 'down') : undefined,
      sub2: `${vsAvg >= 0 ? '+' : ''}${vsAvg} vs ${avg}/mo average`,
      note: 'Click to open in the Ledger',
    };
  };
  return (
    <div className="bars">
      {bars.map((b, bi) => {
        const h = Math.max(3, Math.round((b.value / max) * 88));
        const dim = selected ? selected !== b.key : hover !== null && hover !== b.key;
        return (
          <button
            key={b.key}
            style={{ ['--i' as string]: bi }}
            className={`col${selected === b.key ? ' sel' : ''}${dim ? ' dim' : ''}`}
            aria-label={`${b.label}: ${b.value} recorded`}
            onClick={() => onSelect?.(b.key)}
            onMouseEnter={(e) => {
              setHover(b.key);
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              onTip({ ...tipFor(b, bi), x: r.left + r.width / 2, y: r.top });
            }}
            onMouseLeave={() => { setHover(null); onTip(null); }}
            onFocus={(e) => {
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              onTip({ ...tipFor(b, bi), x: r.left + r.width / 2, y: r.top });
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
      {bars.map((b, bi) => (
        <div className="cb" key={b.id} style={{ ['--i' as string]: bi }}>
          <span className="nm">
            <span className="cdot" style={{ width: 7, height: 7, borderRadius: '50%', background: b.color, flex: 'none' }} />
            <span>{b.name}</span>
          </span>
          <span className="tr"><i style={{ width: `${Math.round((b.done / max) * 100)}%`, background: b.color }} /></span>
          <span className="n">{b.done}</span>
        </div>
      ))}
      {bars.length === 0 && <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>No categories recorded in this range.</span>}
    </div>
  );
}
