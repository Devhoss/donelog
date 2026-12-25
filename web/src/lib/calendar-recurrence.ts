import type { CalendarSeries, Recurrence } from './types';
import type { CalendarItem } from './calendar';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

interface DateParts {
  year: number;
  month: number;
  day: number;
}

function parseDateParts(value: unknown): DateParts | null {
  if (typeof value !== 'string') return null;
  const match = DATE_RE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const probe = new Date(0);
  probe.setUTCFullYear(year, month - 1, day);
  probe.setUTCHours(0, 0, 0, 0);
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  return { year, month, day };
}

export function isValidCalendarDate(value: unknown): value is string {
  return parseDateParts(value) !== null;
}

export function validCalendarTime(value: unknown): string | undefined {
  return typeof value === 'string' && TIME_RE.test(value) ? value : undefined;
}

function utcDate(parts: DateParts): Date {
  const date = new Date(0);
  date.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

function formatUtcDate(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Calendar arithmetic on a date string, with Go time.AddDate's overflow normalization. */
function addDateParts(date: string, years: number, months: number, days: number): string {
  const parts = parseDateParts(date);
  if (!parts) return date;
  const value = new Date(0);
  value.setUTCFullYear(parts.year + years, parts.month - 1 + months, parts.day + days);
  value.setUTCHours(0, 0, 0, 0);
  return formatUtcDate(value);
}

function daysBetween(from: string, to: string): number {
  const a = parseDateParts(from);
  const b = parseDateParts(to);
  if (!a || !b) return 0;
  return Math.round((utcDate(b).getTime() - utcDate(a).getTime()) / 86400000);
}

function monthsBetween(from: DateParts, to: DateParts): number {
  return (to.year - from.year) * 12 + (to.month - from.month);
}

function laterDate(a: string, b: string): string {
  return a >= b ? a : b;
}

/** Go time.AddDate(0,1,0) / (1,0,0) overflow semantics, chained from the given date. */
export function nextRecurrenceDate(recurrence: Recurrence, date: string): string {
  if (!isValidCalendarDate(date)) return date;
  switch (recurrence) {
    case 'daily':
      return addDateParts(date, 0, 0, 1);
    case 'weekly':
      return addDateParts(date, 0, 0, 7);
    case 'monthly':
      return addDateParts(date, 0, 1, 0);
    case 'yearly':
      return addDateParts(date, 1, 0, 0);
    default:
      return date;
  }
}

/** Throws nothing; returns null for recurrence 'none' or an invalid date. */
export function nextOccurrenceOrNull(recurrence: Recurrence, date: string): string | null {
  if (recurrence !== 'daily' && recurrence !== 'weekly' && recurrence !== 'monthly' && recurrence !== 'yearly') return null;
  if (!isValidCalendarDate(date)) return null;
  return nextRecurrenceDate(recurrence, date);
}

export interface ProjectSeriesInput {
  from: string;
  to: string;
  today: string;
  timezone: string;
}

function isSafeToJump(date: string, recurrence: 'monthly' | 'yearly'): boolean {
  const parts = parseDateParts(date);
  if (!parts) return false;
  if (recurrence === 'monthly') return parts.day <= 28;
  return !(parts.month === 2 && parts.day === 29);
}

/**
 * Find the first projected occurrence >= lower without walking from the series start.
 * Daily/weekly are exact arithmetic. Monthly/yearly chain only until the day-of-month
 * has settled out of an overflow (day <= 28 for monthly, or past Feb 29 for yearly),
 * both reached within a small bounded number of steps; from there the cadence is
 * exact calendar arithmetic and we jump straight to the target month/year.
 */
function firstOccurrenceOnOrAfter(
  base: string,
  recurrence: 'daily' | 'weekly' | 'monthly' | 'yearly',
  lower: string,
): string {
  if (recurrence === 'daily' || recurrence === 'weekly') {
    const step = recurrence === 'daily' ? 1 : 7;
    const gap = Math.max(0, daysBetween(base, lower));
    const steps = Math.max(1, Math.ceil(gap / step));
    let candidate = addDateParts(base, 0, 0, steps * step);
    while (candidate < lower) candidate = addDateParts(candidate, 0, 0, step);
    return candidate;
  }

  let current = nextRecurrenceDate(recurrence, base);
  let guard = 0;
  while (current < lower && !isSafeToJump(current, recurrence) && guard < 240) {
    current = nextRecurrenceDate(recurrence, current);
    guard += 1;
  }
  if (current < lower) {
    const currentParts = parseDateParts(current);
    const lowerParts = parseDateParts(lower);
    if (currentParts && lowerParts) {
      if (recurrence === 'monthly') {
        const delta = Math.max(0, monthsBetween(currentParts, lowerParts));
        current = addDateParts(current, 0, delta, 0);
      } else {
        const delta = Math.max(0, lowerParts.year - currentParts.year);
        current = addDateParts(current, delta, 0, 0);
      }
    }
    let extra = 0;
    while (current < lower && extra < 64) {
      current = nextRecurrenceDate(recurrence, current);
      extra += 1;
    }
  }
  return current;
}

function anchorOf(series: CalendarSeries): 'fixed' | 'completion' {
  const anchor = series.recurrence_anchor ?? series.root_task?.recurrence_anchor;
  return anchor === 'completion' ? 'completion' : 'fixed';
}

function baseDateFor(series: CalendarSeries, anchor: 'fixed' | 'completion', today: string): string | null {
  const latest = series.latest;
  if (!latest) return null;
  if (anchor === 'completion') {
    if (latest.status === 'deferred' && isValidCalendarDate(latest.deferred_until)) return latest.deferred_until;
    if (isValidCalendarDate(latest.due_at)) return latest.due_at >= today ? latest.due_at : today;
    return null;
  }
  if (isValidCalendarDate(latest.instance_date)) return latest.instance_date;
  if (isValidCalendarDate(latest.due_at)) return latest.due_at;
  return null;
}

function seriesEndDate(series: CalendarSeries): string | null {
  if (isValidCalendarDate(series.recurrence_end_date)) return series.recurrence_end_date;
  if (isValidCalendarDate(series.root_task?.recurrence_end_date)) return series.root_task.recurrence_end_date;
  return null;
}

/** Virtual future items for one series within [from, to] (inclusive), never before/at today, never past
 *  the inclusive end date, never when series_stopped_at is set, never a date already in series.occurrences.
 *  Returns [] when there is no reliable base date. */
export function projectSeries(series: CalendarSeries, input: ProjectSeriesInput): CalendarItem[] {
  const { from, to, today } = input;
  if (!isValidCalendarDate(from) || !isValidCalendarDate(to) || !isValidCalendarDate(today) || from > to) return [];
  const recurrence = series.recurrence;
  if (recurrence !== 'daily' && recurrence !== 'weekly' && recurrence !== 'monthly' && recurrence !== 'yearly') return [];
  if (series.series_stopped_at) return [];

  const anchor = anchorOf(series);
  const base = baseDateFor(series, anchor, today);
  if (!base) return [];
  const latest = series.latest;
  if (!latest) return [];

  const endDate = seriesEndDate(series);
  if (endDate && endDate <= base) return [];

  const occupied = new Set<string>();
  for (const occurrence of series.occurrences ?? []) {
    if (isValidCalendarDate(occurrence.instance_date)) occupied.add(occurrence.instance_date);
  }

  const afterToday = addDateParts(today, 0, 0, 1);
  const afterBase = addDateParts(base, 0, 0, 1);
  const lower = laterDate(laterDate(from, afterToday), afterBase);
  if (lower > to) return [];
  if (endDate && lower > endDate) return [];

  const time = validCalendarTime(latest.due_time) ?? validCalendarTime(series.root_task?.due_time);
  const items: CalendarItem[] = [];
  let current = firstOccurrenceOnOrAfter(base, recurrence, lower);
  let guard = 0;
  while (current <= to && (!endDate || current <= endDate) && guard < 100000) {
    if (current > today && current > base && current >= from && !occupied.has(current)) {
      items.push({
        key: `proj:${series.root_id}:${current}`,
        kind: 'projection',
        layer: 'forecast',
        status: 'projected',
        title: latest.title ?? series.root_task?.title ?? '',
        category_id: latest.category_id ?? series.root_task?.category_id,
        date: current,
        time,
        task: latest,
        series,
        provisional: anchor === 'completion' ? true : undefined,
        seriesRootId: series.root_id,
      });
    }
    const next = nextRecurrenceDate(recurrence, current);
    if (next <= current) break;
    current = next;
    guard += 1;
  }
  return items;
}
