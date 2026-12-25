import type { CalendarItem, CalendarItemStatus } from '../../lib/calendar';
import type { Category } from '../../lib/types';
import { addDaysInZone } from '../../lib/timezone';
import { fmtClock } from '../../lib/timefmt';

export type CalendarViewKind = 'day' | 'week' | 'month' | 'agenda';

export const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAYS_NARROW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
export const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const STATUS_LABEL: Record<CalendarItemStatus, string> = {
  open: 'Scheduled',
  deferred: 'Deferred',
  done: 'Completed',
  abandoned: 'Abandoned',
  skipped: 'Skipped',
  reopened: 'Reopened',
  created: 'Created',
  projected: 'Projected',
};

export const STATUS_GLYPH: Record<CalendarItemStatus, string> = {
  open: '○',
  deferred: '↷',
  done: '✓',
  abandoned: '✕',
  skipped: '⊘',
  reopened: '↺',
  created: '+',
  projected: '↻',
};

export const STATUS_FILTERS: { value: 'all' | CalendarItemStatus; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'open', label: 'Scheduled' },
  { value: 'done', label: 'Completed' },
  { value: 'deferred', label: 'Deferred' },
  { value: 'abandoned', label: 'Abandoned' },
  { value: 'skipped', label: 'Skipped' },
  { value: 'projected', label: 'Projected' },
  { value: 'reopened', label: 'Reopened' },
];

const EVENT_LABEL: Record<string, string> = {
  completed: 'Completed',
  abandoned: 'Abandoned',
  deferred: 'Deferred',
  skipped: 'Skipped',
  reopened: 'Reopened',
  created: 'Created',
};

export function eventLabel(event: string): string {
  return EVENT_LABEL[event] ?? event.charAt(0).toUpperCase() + event.slice(1).replace(/_/g, ' ');
}

export interface IsoParts {
  year: number;
  month: number;
  day: number;
  dow: number;
}

export function isoParts(iso: string): IsoParts {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return { year: 1970, month: 1, day: 1, dow: 4 };
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return { year, month, day, dow };
}

export function weekdayShort(iso: string): string {
  return WEEKDAYS_SHORT[isoParts(iso).dow];
}

export function weekdayNarrow(iso: string): string {
  return WEEKDAYS_NARROW[isoParts(iso).dow];
}

export function dayNumber(iso: string): number {
  return isoParts(iso).day;
}

export function fmtDayLong(iso: string): string {
  const p = isoParts(iso);
  return `${WEEKDAYS_LONG[p.dow]}, ${p.day} ${MONTHS_LONG[p.month - 1]} ${p.year}`;
}

export function fmtDayShortYear(iso: string): string {
  const p = isoParts(iso);
  return `${p.day} ${MONTHS_SHORT[p.month - 1]} ${p.year}`;
}

export function fmtDayShort(iso: string): string {
  const p = isoParts(iso);
  return `${p.day} ${MONTHS_SHORT[p.month - 1]}`;
}

export function fmtMonthYear(iso: string): string {
  const p = isoParts(iso);
  return `${MONTHS_LONG[p.month - 1]} ${p.year}`;
}

export function fmtAgendaDay(iso: string): string {
  const p = isoParts(iso);
  return `${WEEKDAYS_SHORT[p.dow]}, ${p.day} ${MONTHS_SHORT[p.month - 1]} ${p.year}`;
}

export function fmtWeekTitle(start: string, end: string): string {
  const a = isoParts(start);
  const b = isoParts(end);
  if (a.month === b.month && a.year === b.year) return `${a.day}–${b.day} ${MONTHS_SHORT[b.month - 1]} ${b.year}`;
  return `${a.day} ${MONTHS_SHORT[a.month - 1]} – ${b.day} ${MONTHS_SHORT[b.month - 1]} ${b.year}`;
}

export function parseHM(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function minutesToHHMM(minutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(minutes)));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

/** Wall-clock minutes for an item's time ("09:30" → 570). */
export function itemMinutes(item: CalendarItem): number | null {
  return item.time ? parseHM(item.time) : null;
}

export function weekStartOf(iso: string, weekStart: number): string {
  const dow = isoParts(iso).dow;
  const ws = Number.isInteger(weekStart) && weekStart >= 0 && weekStart <= 6 ? weekStart : 6;
  return addDaysInZone(iso, -((dow - ws + 7) % 7));
}

export function weekDates(iso: string, weekStart: number): string[] {
  const start = weekStartOf(iso, weekStart);
  return Array.from({ length: 7 }, (_, i) => addDaysInZone(start, i));
}

/** First day of the six-week grid that shows the month containing `iso`, in account week order. */
export function monthGridDates(iso: string, weekStart: number): string[] {
  const p = isoParts(iso);
  const first = `${p.year}-${String(p.month).padStart(2, '0')}-01`;
  const start = weekStartOf(first, weekStart);
  return Array.from({ length: 42 }, (_, i) => addDaysInZone(start, i));
}

export function shiftMonth(iso: string, delta: number): string {
  const p = isoParts(iso);
  const target = new Date(Date.UTC(p.year, p.month - 1 + delta, 1));
  const year = target.getUTCFullYear();
  const month = target.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(p.day, lastDay);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function rangeDayCount(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00.000Z`);
  const b = Date.parse(`${to}T00:00:00.000Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000) + 1;
}

export function categoryColor(categories: Map<number, Category>, categoryId?: number): string {
  if (categoryId !== undefined) {
    const c = categories.get(categoryId);
    if (c) return c.color;
  }
  return 'var(--accent)';
}

export function categoryName(categories: Map<number, Category>, categoryId?: number): string {
  return (categoryId !== undefined ? categories.get(categoryId)?.name : undefined) ?? '';
}

/** Accessible name: status + title + date/time + category (+ forecast marker). */
export function eventAriaLabel(item: CalendarItem, categories: Map<number, Category>): string {
  const status = STATUS_LABEL[item.status] ?? item.status;
  const kind = item.kind === 'history' ? ' (history)' : '';
  const cat = categoryName(categories, item.category_id);
  const when = item.time ? fmtClock(item.time) : 'no specific time';
  const forecast = item.kind === 'projection' ? '. Forecast, not a saved task' : '';
  return `${status}${kind}: ${item.title}, ${fmtDayLong(item.date)}, ${when}${cat ? `, ${cat}` : ''}${forecast}`;
}

export interface HistoryContext {
  activityId: number;
  event: string;
  date: string;
  time?: string;
  note?: string;
}

export function historyContextLabel(ctx: HistoryContext): string {
  const when = `${fmtDayLong(ctx.date)}${ctx.time ? `, ${fmtClock(ctx.time)}` : ''}`;
  return `${eventLabel(ctx.event)} · ${when}${ctx.note ? ` · ${ctx.note}` : ''}`;
}

export interface PlacedTimedItem {
  item: CalendarItem;
  lane: number;
  /** Effective lane count for this overlap group (never larger than the cap). */
  lanes: number;
}

export interface TimedDayLayout {
  placed: PlacedTimedItem[];
  overflow: CalendarItem[];
  /** Minutes of the earliest overflowed item, if any. */
  overflowTop?: number;
}

/**
 * Pack a day's timed items the way the approved prototype does: cards are
 * point-in-time, each occupies a 26-minute visual slot, overlapping cards get
 * their own lane. Week columns cap at two lanes and report the rest as +n;
 * Day view passes `maxLanes = null` and grows as many lanes as it needs.
 */
export function layoutTimedDay(items: CalendarItem[], maxLanes: number | null): TimedDayLayout {
  const timed = items
    .filter((i) => typeof i.time === 'string' && /^\d{1,2}:\d{2}$/.test(i.time))
    .slice()
    .sort((a, b) => parseHM(a.time!) - parseHM(b.time!) || a.key.localeCompare(b.key));

  const placed: PlacedTimedItem[] = [];
  const overflow: CalendarItem[] = [];
  let overflowTop: number | undefined;
  let group: { item: CalendarItem; lane: number }[] = [];
  let ends: number[] = [];
  let max = -1;

  const flush = () => {
    if (!group.length) return;
    const lanes = maxLanes === null ? ends.length : Math.min(ends.length, maxLanes);
    for (const g of group) {
      if (g.lane < lanes) {
        placed.push({ item: g.item, lane: g.lane, lanes });
      } else {
        overflow.push(g.item);
        if (overflowTop === undefined) overflowTop = parseHM(g.item.time!);
      }
    }
    group = [];
    ends = [];
    max = -1;
  };

  for (const item of timed) {
    const t = parseHM(item.time!);
    if (t >= max) flush();
    let lane = ends.findIndex((e) => e <= t);
    if (lane < 0) lane = ends.length;
    ends[lane] = t + 26;
    max = Math.max(max, t + 26);
    group.push({ item, lane });
  }
  flush();

  return { placed, overflow, overflowTop };
}
