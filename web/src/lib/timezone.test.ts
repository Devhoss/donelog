import { describe, expect, it } from 'vitest';
import { fmtUserDate, fmtUserTime, isValidTimezone, resolveTimezone, todayInZone } from './timezone';

describe('timezone helpers', () => {
  const utcNoon = new Date('2024-06-15T12:00:00Z');
  it('rejects invalid zones', () => {
    expect(isValidTimezone('Mars/Olympus')).toBe(false);
    expect(isValidTimezone('')).toBe(false);
    expect(isValidTimezone(null)).toBe(false);
    expect(isValidTimezone('Europe/London')).toBe(true);
  });
  it('resolveTimezone falls back to Africa/Cairo', () => {
    expect(resolveTimezone(undefined)).toBe('Africa/Cairo');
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
  it('fmtUserDate includes weekday and zone-correct day', () => {
    expect(fmtUserDate(utcNoon, 'UTC')).toMatch(/Saturday/);
    expect(fmtUserDate(utcNoon, 'Africa/Cairo')).toMatch(/15 June 2024/);
  });
  it('invalid tz falls back to Cairo', () => {
    expect(fmtUserTime(utcNoon, 'Mars/Olympus')).toBe('15:00');
  });
});
