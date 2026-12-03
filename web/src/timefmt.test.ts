import { afterEach, describe, expect, it } from 'vitest';
import { fmtClock, setTimeFormat } from './lib/timefmt';
import { fmtUserTime } from './lib/timezone';

afterEach(() => setTimeFormat('24h'));

describe('clock preference', () => {
  it('prints 24-hour times by default', () => {
    expect(fmtClock('00:05')).toBe('00:05');
    expect(fmtClock('14:30')).toBe('14:30');
  });

  it('prints AM/PM in 12-hour mode, midnight and noon included', () => {
    setTimeFormat('12h');
    expect(fmtClock('00:05')).toBe('12:05 AM');
    expect(fmtClock('09:30')).toBe('9:30 AM');
    expect(fmtClock('12:00')).toBe('12:00 PM');
    expect(fmtClock('23:45')).toBe('11:45 PM');
  });

  it('formats instants in the selected clock', () => {
    const iso = '2026-12-02T17:05:00Z';
    expect(fmtUserTime(iso, 'UTC')).toBe('17:05');
    setTimeFormat('12h');
    // Node's ICU may separate the hour and the suffix with a narrow no-break space.
    expect(fmtUserTime(iso, 'UTC').replace(/\u202f/g, ' ')).toBe('5:05 PM');
  });
});
