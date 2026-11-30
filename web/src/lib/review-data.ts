import { DEFAULT_TIMEZONE, monthKeyInZone } from './timezone';
import type { ReviewResult } from './types';

export interface Kpis {
  done: number;
  abandoned: number;
  skipped: number;
  stillOpen: number;
  overdue: number;
  completionRate: number;
}

export interface MonthlyBar {
  month: string;
  label: string;
  short: string;
  done: number;
  max: number;
}

export interface CategoryBar {
  categoryId: number;
  name: string;
  done: number;
  abandoned: number;
  open: number;
  max: number;
}

export interface DonutData {
  pct: number;
  done: number;
  abandoned: number;
}

export interface LongestItem {
  id: number;
  title: string;
  daysOpen: number;
}

export interface AbandonedItem {
  id: number;
  title: string;
  reason: string;
  abandonedAt: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function monthLabel(monthKey: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!m) return monthKey;
  const idx = Number(m[2]) - 1;
  return `${MONTHS[idx] ?? m[2]} ${m[1]}`;
}

export function monthShort(monthKey: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!m) return monthKey;
  const idx = Number(m[2]) - 1;
  return MONTHS[idx] ?? monthKey;
}

export function currentMonthKey(now: Date = new Date(), timezone: string = DEFAULT_TIMEZONE): string {
  return monthKeyInZone(now, timezone) ?? '1970-01';
}

export function last12Months(now: Date = new Date(), timezone: string = DEFAULT_TIMEZONE): string[] {
  const out: string[] = [];
  const [year, month] = currentMonthKey(now, timezone).split('-').map(Number);
  for (let back = 11; back >= 0; back--) {
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1 - back, 1);
    out.push(date.toISOString().slice(0, 7));
  }
  return out;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

export function deriveKpis(r: ReviewResult): Kpis {
  const denom = (r.done ?? 0) + (r.abandoned ?? 0);
  const serverRate = typeof r.completion_rate === 'number' ? clamp01(r.completion_rate) : 0;
  const derived = denom > 0 ? (r.done ?? 0) / denom : 0;
  const completionRate = denom > 0 ? serverRate : 0;
  void derived;
  return {
    done: r.done ?? 0,
    abandoned: r.abandoned ?? 0,
    skipped: r.skipped ?? 0,
    stillOpen: r.still_open ?? 0,
    overdue: r.overdue ?? 0,
    completionRate,
  };
}

export function deriveMonthlyBars(r: ReviewResult): MonthlyBar[] {
  const monthly = r.monthly ?? [];
  const max = monthly.reduce((m, p) => Math.max(m, p.done ?? 0), 0);
  return monthly.map((p) => ({
    month: p.month,
    label: monthLabel(p.month),
    short: monthShort(p.month),
    done: p.done ?? 0,
    max,
  }));
}

export function deriveCategoryBars(r: ReviewResult): CategoryBar[] {
  const rows = (r.by_category ?? []).map((c) => ({
    categoryId: c.category_id,
    name: c.name,
    done: c.done ?? 0,
    abandoned: c.abandoned ?? 0,
    open: c.open ?? 0,
    max: 0,
  }));
  const max = rows.reduce((m, c) => Math.max(m, c.done), 0);
  const withMax = rows.map((c) => ({ ...c, max }));
  withMax.sort((a, b) => b.done - a.done || a.name.localeCompare(b.name));
  return withMax;
}

export function deriveDonut(r: ReviewResult): DonutData {
  const kpis = deriveKpis(r);
  return { pct: kpis.completionRate, done: kpis.done, abandoned: kpis.abandoned };
}

export function deriveLongest(r: ReviewResult): LongestItem[] {
  return (r.longest_open ?? []).map((x) => ({ id: x.id, title: x.title, daysOpen: x.days_open ?? 0 }));
}

export function deriveAbandoned(r: ReviewResult): AbandonedItem[] {
  return (r.abandoned_list ?? []).map((x) => {
    const raw = x as unknown as { reason?: string | null; abandoned_at?: string | null };
    return {
      id: x.id,
      title: x.title,
      reason: (raw.reason ?? '').trim() || 'No reason recorded',
      abandonedAt: raw.abandoned_at ?? '',
    };
  });
}

export function donutStroke(rate: number, circumference: number): number {
  return clamp01(rate) * circumference;
}

export function formatPct(rate: number): string {
  return `${Math.round(clamp01(rate) * 100)}%`;
}

export interface ChartFoot {
  avgPerMonth: number;
  avgLabel: string;
  longestStreak: number;
  thisMonth: number;
  total: number;
}

export function deriveChartFoot(monthly: { month: string; done: number }[]): ChartFoot {
  const counts = monthly.map((p) => Math.max(0, p.done ?? 0));
  const total = counts.reduce((a, b) => a + b, 0);
  let streak = 0;
  let longestStreak = 0;
  for (const c of counts) {
    streak = c > 0 ? streak + 1 : 0;
    longestStreak = Math.max(longestStreak, streak);
  }
  const avg = counts.length > 0 ? total / counts.length : 0;
  return {
    avgPerMonth: avg,
    avgLabel: avg.toFixed(1),
    longestStreak,
    thisMonth: counts.length > 0 ? counts[counts.length - 1] : 0,
    total,
  };
}

export function bestMonth(monthly: { month: string; done: number }[]): string {
  if (!monthly.length) return '';
  const top = monthly.reduce((m, p) => ((p.done ?? 0) > (m.done ?? 0) ? p : m), monthly[0]);
  return top.month;
}

export function barHueIndex(i: number, hueCount: number = 8): number {
  const n = ((i % hueCount) + hueCount) % hueCount;
  return n;
}
