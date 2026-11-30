import { describe, expect, it } from 'vitest';
import {
  bestMonth,
  currentMonthKey,
  deriveAbandoned,
  deriveCategoryBars,
  deriveChartFoot,
  deriveDonut,
  deriveKpis,
  deriveLongest,
  deriveMonthlyBars,
  donutStroke,
  formatPct,
  last12Months,
  monthLabel,
} from './review-data';
import type { ReviewResult } from './types';

const FIXTURE: ReviewResult = {
  range: 'month',
  done: 5,
  abandoned: 1,
  skipped: 2,
  still_open: 15,
  overdue: 1,
  completion_rate: 0.8333,
  by_category: [
    { category_id: 2, name: 'Money', done: 3, abandoned: 0, open: 1 },
    { category_id: 1, name: 'Work', done: 2, abandoned: 1, open: 4 },
  ],
  monthly: [
    { month: '2025-11', done: 2 },
    { month: '2025-12', done: 7 },
    { month: '2026-01', done: 5 },
  ],
  longest_open: [
    { id: 9, title: 'Pay rent', days_open: 400 },
    { id: 4, title: 'Dentist', days_open: 120 },
  ],
  abandoned_list: [
    { id: 3, title: 'Legacy report', reason: 'No longer relevant.', abandoned_at: '2026-01-05T10:00:00Z' },
  ],
};

describe('review data derivation', () => {
  it('maps KPI cards from a live ReviewResult', () => {
    const kpis = deriveKpis(FIXTURE);
    expect(kpis.done).toBe(5);
    expect(kpis.abandoned).toBe(1);
    expect(kpis.skipped).toBe(2);
    expect(kpis.stillOpen).toBe(15);
    expect(kpis.overdue).toBe(1);
    expect(kpis.completionRate).toBeCloseTo(0.8333, 3);
  });

  it('completion_rate edge case: 0 done + 0 abandoned -> 0, never NaN', () => {
    const empty: ReviewResult = {
      ...FIXTURE,
      done: 0,
      abandoned: 0,
      completion_rate: 0,
      monthly: [],
      by_category: [],
      longest_open: [],
      abandoned_list: [],
    };
    const kpis = deriveKpis(empty);
    expect(kpis.completionRate).toBe(0);
    expect(Number.isFinite(kpis.completionRate)).toBe(true);
    const donut = deriveDonut(empty);
    expect(donut.pct).toBe(0);
    expect(donutStroke(donut.pct, 100)).toBe(0);
    expect(formatPct(donut.pct)).toBe('0%');
  });

  it('monthly bars keep order and carry max + labels', () => {
    const bars = deriveMonthlyBars(FIXTURE);
    expect(bars.map((b) => b.month)).toEqual(['2025-11', '2025-12', '2026-01']);
    expect(bars.map((b) => b.done)).toEqual([2, 7, 5]);
    expect(bars[0].max).toBe(7);
    expect(bars[1].label).toBe('Dec 2025');
    expect(bars[1].short).toBe('Dec');
  });

  it('category bars sort by done desc and carry the shared max', () => {
    const bars = deriveCategoryBars(FIXTURE);
    expect(bars[0].name).toBe('Money');
    expect(bars[0].done).toBe(3);
    expect(bars[0].max).toBe(3);
    expect(bars[1].name).toBe('Work');
  });

  it('donut derives from the server completion rate', () => {
    const donut = deriveDonut(FIXTURE);
    expect(donut.pct).toBeCloseTo(0.8333, 3);
    expect(donut.done).toBe(5);
    expect(donut.abandoned).toBe(1);
    expect(formatPct(donut.pct)).toBe('83%');
  });

  it('longest-open list keeps days_open', () => {
    const longest = deriveLongest(FIXTURE);
    expect(longest).toEqual([
      { id: 9, title: 'Pay rent', daysOpen: 400 },
      { id: 4, title: 'Dentist', daysOpen: 120 },
    ]);
  });

  it('abandoned list keeps reasons, defaulting an empty reason', () => {
    expect(deriveAbandoned(FIXTURE)[0].reason).toBe('No longer relevant.');
    const withBlank: ReviewResult = {
      ...FIXTURE,
      abandoned_list: [{ id: 8, title: 'X', reason: '   ', abandoned_at: '2026-01-01T00:00:00Z' }],
    };
    expect(deriveAbandoned(withBlank)[0].reason).toBe('No reason recorded');
    const withNull = {
      ...FIXTURE,
      abandoned_list: [{ id: 8, title: 'X', reason: null, abandoned_at: null }],
    } as unknown as ReviewResult;
    expect(deriveAbandoned(withNull)[0].reason).toBe('No reason recorded');
  });

  it('month helpers produce YYYY-MM keys and a 12-month window', () => {
    expect(currentMonthKey(new Date(2026, 0, 5), 'UTC')).toBe('2026-01');
    const months = last12Months(new Date(2026, 0, 5), 'UTC');
    expect(months).toHaveLength(12);
    expect(months[0]).toBe('2025-02');
    expect(months[11]).toBe('2026-01');
    expect(monthLabel('2025-12')).toBe('Dec 2025');
  });

  it('uses the account month when the device is already in the next month', () => {
    const now = new Date('2026-01-01T02:30:00Z');
    expect(currentMonthKey(now, 'America/New_York')).toBe('2025-12');
    const months = last12Months(now, 'America/New_York');
    expect(months[0]).toBe('2025-01');
    expect(months[11]).toBe('2025-12');
  });

  it('chart footer: avg/streak/this-month incl 0/0 fixture', () => {
    const foot = deriveChartFoot(FIXTURE.monthly);
    expect(foot.total).toBe(14);
    expect(foot.avgLabel).toBe('4.7');
    expect(foot.longestStreak).toBe(3);
    expect(foot.thisMonth).toBe(5);
    expect(bestMonth(FIXTURE.monthly)).toBe('2025-12');
    const empty = deriveChartFoot([]);
    expect(empty.avgLabel).toBe('0.0');
    expect(empty.longestStreak).toBe(0);
    expect(empty.thisMonth).toBe(0);
    expect(empty.total).toBe(0);
    const zeros = deriveChartFoot([{ month: '2025-11', done: 0 }, { month: '2025-12', done: 0 }]);
    expect(zeros.avgLabel).toBe('0.0');
    expect(zeros.longestStreak).toBe(0);
    const broken = deriveChartFoot([
      { month: '2025-10', done: 3 },
      { month: '2025-11', done: 0 },
      { month: '2025-12', done: 2 },
      { month: '2026-01', done: 1 },
    ]);
    expect(broken.longestStreak).toBe(2);
  });

  it('monthly bars with all-zero counts carry max 0 and finite labels', () => {
    const bars = deriveMonthlyBars({ ...FIXTURE, monthly: [{ month: '2025-12', done: 0 }, { month: '2026-01', done: 0 }] });
    expect(bars).toHaveLength(2);
    expect(bars[0].done).toBe(0);
    expect(bars[0].max).toBe(0);
    expect(bars[0].short).toBe('Dec');
  });
});
