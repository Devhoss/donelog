import { describe, expect, it } from 'vitest';
import { fmtUserDate, fmtUserTime, isValidTimezone, resolveTimezone, todayInZone } from './timezone';
import * as timezone from './timezone';

describe('timezone helpers', () => {
  const utcNoon = new Date('2024-06-15T12:00:00Z');
  it('rejects invalid zones', () => {
    expect(isValidTimezone('Mars/Olympus')).toBe(false);
    expect(isValidTimezone('')).toBe(false);
    expect(isValidTimezone(null)).toBe(false);
    expect(isValidTimezone('Europe/London')).toBe(true);
  });
  it('resolveTimezone falls back to UTC', () => {
    expect(resolveTimezone(undefined)).toBe('UTC');
    expect(resolveTimezone('UTC')).toBe('UTC');
  });
  it('UTC noon formats as 15:00 in Cairo (UTC+3 DST in June, +2 in winter)', () => {
    expect(fmtUserTime(utcNoon, 'Africa/Cairo')).toBe('15:00');
    expect(fmtUserTime(new Date('2024-01-15T12:00:00Z'), 'Africa/Cairo')).toBe('14:00');
    expect(fmtUserTime(utcNoon, 'UTC')).toBe('12:00');
  });
  it('UTC offset zones shift hours (New York -4 in June)', () => {
    expect(fmtUserTime(utcNoon, 'America/New_York')).toBe('08:00');
    expect(fmtUserTime(utcNoon, 'Asia/Dubai')).toBe('16:00');
  });
  it('todayInZone respects offset near midnight', () => {
    expect(todayInZone(new Date('2024-06-15T23:30:00Z'), 'UTC')).toBe('2024-06-15');
    expect(todayInZone(new Date('2024-06-15T23:30:00Z'), 'Asia/Dubai')).toBe('2024-06-16');
    expect(todayInZone(new Date('2024-06-15T23:30:00Z'), 'America/New_York')).toBe('2024-06-15');
  });
  it('formats calendar dates and months in the account zone', () => {
    expect(timezone.dateKeyInZone('2026-12-01T02:30:00Z', 'America/New_York')).toBe('2026-11-30');
    expect(timezone.dateKeyInZone('2026-12-01', 'America/New_York')).toBe('2026-12-01');
    expect(timezone.monthKeyInZone('2026-12-01T02:30:00Z', 'America/New_York')).toBe('2026-11');
    expect(timezone.monthKeyInZone('2026-11-30T23:30:00Z', 'Asia/Dubai')).toBe('2026-12');
    expect(timezone.monthKeyInZone('not-an-instant', 'UTC')).toBeUndefined();
  });
  it('fmtUserDate includes weekday and zone-correct day', () => {
    expect(fmtUserDate(utcNoon, 'UTC')).toMatch(/Saturday/);
    expect(fmtUserDate(utcNoon, 'Africa/Cairo')).toMatch(/15 June 2024/);
  });
  it('invalid tz falls back to UTC', () => {
    expect(fmtUserTime(utcNoon, 'Mars/Olympus')).toBe('12:00');
  });
});

describe('IANA wall-time conversion', () => {
  it('round-trips UTC wall times without changing the instant', () => {
    expect(timezone.wallTimeToUtc('2026-01-15T09:00', 'UTC')).toBe('2026-01-15T09:00:00.000Z');
    expect(timezone.utcToWallTime('2026-01-15T09:00:00Z', 'UTC')).toBe('2026-01-15T09:00');
  });

  it('uses the New York offset for the target date, not the device offset', () => {
    expect(timezone.wallTimeToUtc('2026-01-15T09:00', 'America/New_York')).toBe('2026-01-15T14:00:00.000Z');
    expect(timezone.wallTimeToUtc('2026-07-15T09:00', 'America/New_York')).toBe('2026-07-15T13:00:00.000Z');
  });

  it('formats an absolute instant on the previous New York calendar day', () => {
    expect(timezone.utcToWallTime('2026-11-08T02:30:00Z', 'America/New_York')).toBe('2026-11-07T21:30');
  });

  it('chooses the earlier occurrence of an ambiguous fall-back wall time', () => {
    expect(timezone.wallTimeToUtc('2026-11-01T01:30', 'America/New_York')).toBe('2026-11-01T05:30:00.000Z');
    expect(timezone.utcToWallTime('2026-11-01T05:30:00Z', 'America/New_York')).toBe('2026-11-01T01:30');
    expect(timezone.utcToWallTime('2026-11-01T06:30:00Z', 'America/New_York')).toBe('2026-11-01T01:30');
  });

  it('shifts a nonexistent spring-forward wall time forward by the gap', () => {
    expect(timezone.wallTimeToUtc('2026-03-08T02:30', 'America/New_York')).toBe('2026-03-08T07:30:00.000Z');
    expect(timezone.utcToWallTime('2026-03-08T07:30:00Z', 'America/New_York')).toBe('2026-03-08T03:30');
  });

  it('adds calendar days without device-time or DST arithmetic', () => {
    expect(timezone.addDaysInZone('2026-02-28', 1)).toBe('2026-03-01');
    expect(timezone.addDaysInZone('2026-03-08', 1)).toBe('2026-03-09');
    expect(timezone.addDaysInZone('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('rejects invalid wall times and instants', () => {
    expect(timezone.wallTimeToUtc('not-a-date', 'UTC')).toBeUndefined();
    expect(timezone.wallTimeToUtc('2026-02-30T09:00', 'UTC')).toBeUndefined();
    expect(timezone.utcToWallTime('not-an-instant', 'UTC')).toBeUndefined();
  });
});
