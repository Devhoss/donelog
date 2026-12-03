import { getTimeFormat } from './timefmt';

export const DEFAULT_TIMEZONE = 'UTC';

export const COMMON_TIMEZONES = [
  'Africa/Cairo',
  'UTC',
  'Europe/London',
  'America/New_York',
  'Asia/Dubai',
  'Asia/Riyadh',
] as const;

export function isValidTimezone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function resolveTimezone(raw: unknown): string {
  return isValidTimezone(raw) ? (raw as string) : DEFAULT_TIMEZONE;
}

export function fmtUserDate(date: Date | string | number, timezone: string): string {
  const tz = resolveTimezone(timezone);
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(date));
  } catch {
    return new Date(date).toISOString().slice(0, 10);
  }
}

export function fmtUserTime(date: Date | string | number, timezone: string): string {
  const tz = resolveTimezone(timezone);
  const twelveHour = getTimeFormat() === '12h';
  try {
    return new Intl.DateTimeFormat(twelveHour ? 'en-US' : 'en-GB', {
      timeZone: tz,
      hour: twelveHour ? 'numeric' : '2-digit',
      minute: '2-digit',
      hour12: twelveHour,
    }).format(new Date(date));
  } catch {
    return '';
  }
}

export function todayInZone(date: Date | string | number, timezone: string): string {
  return dateKeyInZone(date, timezone) ?? '1970-01-01';
}

export function dateKeyInZone(value: Date | string | number, timezone: string): string | undefined {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    try {
      return new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value ? value : undefined;
    } catch {
      return undefined;
    }
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  try {
    const { year, month, day } = wallPartsInZone(date, resolveTimezone(timezone));
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  } catch {
    return undefined;
  }
}

export function monthKeyInZone(value: Date | string | number, timezone: string): string | undefined {
  return dateKeyInZone(value, timezone)?.slice(0, 7);
}

interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallPartsInZone(instant: Date, timezone: string): WallParts {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

function wallPartsAsUtc(parts: WallParts): number {
  const date = new Date(0);
  date.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  date.setUTCHours(parts.hour, parts.minute, parts.second, 0);
  return date.getTime();
}

function sameWallTime(a: WallParts, b: WallParts): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day
    && a.hour === b.hour && a.minute === b.minute && a.second === b.second;
}

/** Format an absolute instant as an account-zone datetime-local value. */
export function utcToWallTime(instant: Date | string | number, timezone: string): string | undefined {
  const date = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(date.getTime())) return undefined;
  const tz = resolveTimezone(timezone);
  try {
    const parts = wallPartsInZone(date, tz);
    const p = (value: number) => String(value).padStart(2, '0');
    return `${parts.year}-${p(parts.month)}-${p(parts.day)}T${p(parts.hour)}:${p(parts.minute)}`;
  } catch {
    return undefined;
  }
}

/**
 * Convert an account-zone datetime-local value to a UTC instant.
 * Ambiguous times use the earlier occurrence; nonexistent times shift forward
 * by the size of the DST gap (the compatible Temporal disambiguation policy).
 */
export function wallTimeToUtc(wallTime: string, timezone: string): string | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(wallTime);
  if (!match) return undefined;
  const parts: WallParts = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6] ?? 0),
  };
  const wallMs = wallPartsAsUtc(parts);
  const check = new Date(wallMs);
  if (Number.isNaN(wallMs)
    || check.getUTCFullYear() !== parts.year
    || check.getUTCMonth() !== parts.month - 1
    || check.getUTCDate() !== parts.day
    || check.getUTCHours() !== parts.hour
    || check.getUTCMinutes() !== parts.minute
    || check.getUTCSeconds() !== parts.second) return undefined;

  const tz = resolveTimezone(timezone);
  try {
    const offsets = [-36 * 60 * 60 * 1000, 0, 36 * 60 * 60 * 1000].map((delta) => {
      const sample = wallMs + delta;
      const sampleParts = wallPartsInZone(new Date(sample), tz);
      return (wallPartsAsUtc(sampleParts) - Math.floor(sample / 1000) * 1000) / 60000;
    });
    const candidates = [...new Set(offsets.map((offset) => wallMs - offset * 60000))].sort((a, b) => a - b);
    const exact = candidates.find((candidate) => sameWallTime(wallPartsInZone(new Date(candidate), tz), parts));
    if (exact !== undefined) return new Date(exact).toISOString();

    const shifted = candidates
      .map((candidate) => ({
        candidate,
        delta: wallPartsAsUtc(wallPartsInZone(new Date(candidate), tz)) - wallMs,
      }))
      .filter(({ delta }) => delta > 0)
      .sort((a, b) => a.delta - b.delta)[0];
    return shifted ? new Date(shifted.candidate).toISOString() : undefined;
  } catch {
    return undefined;
  }
}

/** Add calendar days to a date already expressed in the account zone. */
export function addDaysInZone(date: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match || !Number.isInteger(days)) return date;
  const value = new Date(0);
  value.setUTCFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (value.getUTCFullYear() !== Number(match[1])
    || value.getUTCMonth() !== Number(match[2]) - 1
    || value.getUTCDate() !== Number(match[3])) return date;
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
