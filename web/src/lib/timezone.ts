export const DEFAULT_TIMEZONE = 'Africa/Cairo';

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
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(date));
  } catch {
    return '';
  }
}

export function todayInZone(date: Date | string | number, timezone: string): string {
  const tz = resolveTimezone(timezone);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(date));
    const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
    const month = String(Number(get('month'))).padStart(2, '0');
    const day = String(Number(get('day'))).padStart(2, '0');
    return `${get('year')}-${month}-${day}`;
  } catch {
    return new Date(date).toISOString().slice(0, 10);
  }
}
