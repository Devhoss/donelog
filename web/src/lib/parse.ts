import * as Chrono from 'chrono-node';
import type { Category, CreateTaskInput, Priority, Recurrence } from './types';
import { DEFAULT_TIMEZONE, resolveTimezone, todayInZone, utcToWallTime, wallTimeToUtc } from './timezone';

export type TokenKind = 'text' | 'date' | 'category' | 'recurrence' | 'flag' | 'remind';

export interface Token {
  start: number;
  end: number;
  text: string;
  kind: TokenKind;
  value?: string;
}

export interface ParsedCapture {
  input: string;
  title: string;
  category_id?: number;
  category_name?: string;
  due_at?: string;
  due_time?: string;
  recurrence: Recurrence;
  /** `repeat` typed without a cadence: resolved to weekly, but the user has not said so. */
  recurrence_implied: boolean;
  priority: Priority;
  remind_at?: string;
  reminder_enabled: boolean;
  tokens: Token[];
  toInput: (clientOpId: string, overrides?: { dueTime?: string; reminderEnabled?: boolean; reminderTime?: string; recurrence?: Recurrence }) => CreateTaskInput;
}

const SYSTEM_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TIMEZONE;

function wallDateTimeToISO(date: string, time: string, timezone: string): string | undefined {
  return wallTimeToUtc(`${date}T${time}`, timezone);
}

function offsetDateTimeToISO(date: string, time: string, offsetMinutes: number): string | undefined {
  const utc = wallDateTimeToISO(date, time, 'UTC');
  return utc ? new Date(Date.parse(utc) - offsetMinutes * 60000).toISOString() : undefined;
}

function chronoTimezoneOffset(now: Date, timezone: string): number {
  const second = Math.floor(now.getTime() / 1000) * 1000;
  const wall = utcToWallTime(new Date(second), timezone);
  return wall ? (Date.parse(`${wall}:00Z`) - second) / 60000 : 0;
}

const RECURRENCE_WORDS: [RegExp, Recurrence][] = [
  [/\bevery\s+day|daily\b/i, 'daily'],
  [/\bweekly|every\s+week\b/i, 'weekly'],
  [/\bmonthly|every\s+month\b/i, 'monthly'],
  [/\byearly|every\s+year\b/i, 'yearly'],
];

export function parseCapture(raw: string, categories: Category[], now: Date = new Date(), timezone: string = SYSTEM_TIMEZONE): ParsedCapture {
  const tz = resolveTimezone(timezone);
  const tokens: Token[] = [];
  let working = raw;
  let category_id: number | undefined;
  let category_name: string | undefined;
  let priority: Priority = 'none';
  let recurrence: Recurrence = 'none';
  let recurrence_implied = false;
  let reminder_enabled = false;
  let remind_at: string | undefined;
  let due_at: string | undefined;
  let due_time: string | undefined;

  const active = categories.filter((c) => !c.archived);
  const mask = (start: number, end: number, kind: TokenKind, value?: string) => {
    tokens.push({ start, end, text: raw.slice(start, end), kind, value });
  };

  let m: RegExpExecArray | null;
  const hashRe = /#([A-Za-z][\w-]*)/g;
  while ((m = hashRe.exec(raw))) {
    const want = m[1].toLowerCase();
    const cat = active.find((c) => c.name.toLowerCase() === want);
    if (cat) {
      if (category_id === undefined) {
        category_id = cat.id;
        category_name = cat.name;
      }
      mask(m.index, m.index + m[0].length, 'category', cat.name);
    }
  }

  const flagRe = /!flag\b|!(?=\s|$)/g;
  while ((m = flagRe.exec(raw))) {
    priority = 'flag';
    mask(m.index, m.index + m[0].length, 'flag');
  }

  // The hint row advertises a bare `repeat`, so accept it with or without a
  // cadence: `repeat daily`, `repeat weekly`, … and `repeat` on its own, which
  // defaults to weekly (the token row shows the resolved cadence).
  const repeatRe = /\brepeat\b(?:\s+(daily|weekly|monthly|yearly)\b)?/gi;
  while ((m = repeatRe.exec(raw))) {
    const cadence = (m[1]?.toLowerCase() as Recurrence) ?? 'weekly';
    if (!m[1]) recurrence_implied = true;
    if (recurrence === 'none') recurrence = cadence;
    mask(m.index, m.index + m[0].length, 'recurrence', cadence);
  }

  for (const [re, val] of RECURRENCE_WORDS) {
    const r = new RegExp(re.source, 'gi');
    while ((m = r.exec(raw))) {
      if (recurrence === 'none') recurrence = val;
      mask(m.index, m.index + m[0].length, 'recurrence', val);
    }
  }

  const remindRe = /\bremind\b/gi;
  while ((m = remindRe.exec(raw))) {
    reminder_enabled = true;
    mask(m.index, m.index + m[0].length, 'remind');
  }

  const results = Chrono.parse(raw, { instant: now, timezone: chronoTimezoneOffset(now, tz) }, { forwardDate: true });
  let cursor = 0;
  for (const res of results) {
    const found = res.text ? raw.indexOf(res.text, cursor) : -1;
    const startIdx = found >= 0 ? found : raw.indexOf(res.text);
    if (startIdx < 0) continue;
    const endIdx = startIdx + res.text.length;
    cursor = endIdx;
    const remindIdx = raw.toLowerCase().indexOf('remind');
    const isRemindSegment = reminder_enabled && remindIdx >= 0 && startIdx > remindIdx;
    const d = res.start.date();
    const knownValues = (res.start as { knownValues?: Record<string, unknown> }).knownValues ?? {};
    const hasTime = typeof knownValues.hour === 'number';
    const hasDate = ['weekday', 'day', 'month', 'year'].some((key) => typeof knownValues[key] === 'number');
    const hasExplicitOffset = typeof knownValues.timezoneOffset === 'number';
    const p = (value: number | null) => String(value ?? 0).padStart(2, '0');
    const wallDate = `${res.start.get('year')}-${p(res.start.get('month'))}-${p(res.start.get('day'))}`;
    const wallTime = `${p(res.start.get('hour'))}:${p(res.start.get('minute'))}`;
    const instant = hasExplicitOffset
      ? d
      : new Date(wallDateTimeToISO(wallDate, wallTime, tz) ?? d.toISOString());
    const zonedWall = utcToWallTime(instant, tz);
    const dueDate = hasExplicitOffset ? zonedWall?.slice(0, 10) ?? wallDate : wallDate;
    const dueTime = hasTime
      ? hasExplicitOffset ? zonedWall?.slice(11, 16) ?? wallTime : wallTime
      : undefined;
    if (isRemindSegment && !remind_at) {
      const reminderDate = !hasDate && due_at ? due_at : wallDate;
      remind_at = hasExplicitOffset
        ? offsetDateTimeToISO(reminderDate, wallTime, knownValues.timezoneOffset as number)
        : wallDateTimeToISO(reminderDate, wallTime, tz);
      if (hasTime && !due_time) due_time = dueTime;
      mask(startIdx, endIdx, 'remind', remind_at);
    } else if (!due_at) {
      due_at = dueDate;
      // Chrono imputes hour/minute for date-only phrases (e.g. "tomorrow"
      // gets the current time in impliedValues). Only keep a due_time when
      // the user actually typed one — marked in knownValues.hour.
      if (hasTime) due_time = dueTime;
      mask(startIdx, endIdx, 'date', due_at + (due_time ? ' ' + due_time : ''));
    }
  }

  tokens.sort((a, b) => a.start - b.start);

  const cut = new Array(raw.length).fill(false);
  for (const t of tokens) {
    if (t.kind === 'text') continue;
    for (let i = t.start; i < t.end; i++) cut[i] = true;
  }
  let title = raw.split('').map((ch, i) => (cut[i] ? ' ' : ch)).join('');
  title = title.replace(/\s{2,}/g, ' ').trim();

  const captured = { title, category_id, category_name, due_at, due_time, recurrence, priority, remind_at, reminder_enabled };
  const recurrenceImplied = recurrence_implied && recurrence !== 'none';

  return {
    input: raw,
    title: captured.title,
    category_id: captured.category_id,
    category_name: captured.category_name,
    due_at: captured.due_at,
    due_time: captured.due_time,
    recurrence: captured.recurrence as Recurrence,
    recurrence_implied: recurrenceImplied,
    priority: captured.priority as Priority,
    remind_at: captured.remind_at,
    reminder_enabled: captured.reminder_enabled,
    tokens,
    toInput: (clientOpId, overrides) => {
      const dueTime = overrides?.dueTime ?? captured.due_time;
      const recurrence = overrides?.recurrence ?? captured.recurrence;
      const reminderEnabled = overrides?.reminderEnabled ?? captured.reminder_enabled;
      let remindAt: string | undefined;
      if (overrides?.reminderTime !== undefined) {
        const reminderDate = captured.remind_at
          ? todayInZone(captured.remind_at, tz)
          : captured.due_at ?? todayInZone(now, tz);
        remindAt = reminderEnabled ? wallDateTimeToISO(reminderDate, overrides.reminderTime, tz) : undefined;
      } else {
        remindAt = captured.remind_at ?? (
          reminderEnabled && captured.due_at && dueTime
            ? wallDateTimeToISO(captured.due_at, dueTime, tz)
            : undefined
        );
      }
      return {
        client_op_id: clientOpId,
        title: captured.title,
        category_id: captured.category_id,
        priority: captured.priority as Priority,
        due_at: captured.due_at,
        due_time: dueTime,
        recurrence: recurrence as Recurrence,
        remind_at: remindAt,
        reminder_enabled: reminderEnabled,
      };
    },
  };
}

export function newClientOpId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx`.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
