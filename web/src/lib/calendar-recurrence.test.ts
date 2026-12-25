import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  isValidCalendarDate,
  nextOccurrenceOrNull,
  nextRecurrenceDate,
  projectSeries,
  type ProjectSeriesInput,
} from './calendar-recurrence';
import type { CalendarSeries, Recurrence, Task } from './types';

interface VectorCase {
  name: string;
  recurrence: Recurrence;
  anchor: string;
  start: string;
  end_date: string;
  timezone: string;
  steps: number;
  expected: string[];
}

const vectors = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../server/internal/store/testdata/recurrence_vectors.json', import.meta.url)), 'utf8'),
) as { cases: VectorCase[] };

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 1,
    title: 'Series',
    status: 'open',
    notes: '',
    priority: 'none',
    recurrence: 'daily',
    reminder_enabled: false,
    seq: 1,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeSeries(overrides: Partial<CalendarSeries> = {}): CalendarSeries {
  const root = overrides.root_task ?? makeTask({ id: 10, recurrence: 'daily', instance_date: '2026-12-01' });
  const latest = overrides.latest ?? root;
  return {
    root_id: root.id,
    recurrence: root.recurrence,
    recurrence_anchor: 'fixed',
    root_task: root,
    latest,
    occurrences: [{ id: root.id, instance_date: '2026-12-01', status: root.status }],
    ...overrides,
  };
}

const baseInput = (overrides: Partial<ProjectSeriesInput> = {}): ProjectSeriesInput => ({
  from: '2026-12-01',
  to: '2026-12-31',
  today: '2026-12-25',
  timezone: 'Africa/Cairo',
  ...overrides,
});

describe('nextRecurrenceDate parity with Go', () => {
  it('asserts every generated Go vector', () => {
    expect(vectors.cases.length).toBeGreaterThan(0);
    for (const vector of vectors.cases) {
      let current = vector.start;
      const produced: string[] = [];
      for (let i = 0; i < vector.steps; i += 1) {
        current = nextRecurrenceDate(vector.recurrence, current);
        if (vector.end_date && current > vector.end_date) break;
        produced.push(current);
      }
      expect(produced, vector.name).toEqual(vector.expected);
    }
  });

  it('keeps Go overflow semantics when chaining', () => {
    expect(nextRecurrenceDate('monthly', '2027-01-31')).toBe('2027-03-03');
    expect(nextRecurrenceDate('monthly', '2027-03-03')).toBe('2027-04-03');
    expect(nextRecurrenceDate('monthly', '2027-05-31')).toBe('2027-07-01');
    expect(nextRecurrenceDate('yearly', '2028-02-29')).toBe('2029-03-01');
  });

  it('returns null from nextOccurrenceOrNull for none or invalid input', () => {
    expect(nextOccurrenceOrNull('none', '2027-01-01')).toBeNull();
    expect(nextOccurrenceOrNull('daily', '2027-02-30')).toBeNull();
    expect(nextOccurrenceOrNull('daily', 'not-a-date')).toBeNull();
    expect(nextOccurrenceOrNull('daily', '2027-01-01')).toBe('2027-01-02');
  });

  it('validates real calendar dates without browser-local parsing', () => {
    expect(isValidCalendarDate('2028-02-29')).toBe(true);
    expect(isValidCalendarDate('2027-02-29')).toBe(false);
    expect(isValidCalendarDate('2027-04-31')).toBe(false);
    expect(isValidCalendarDate('2027-4-1')).toBe(false);
  });
});

describe('projectSeries', () => {
  it('projects an unbounded daily series far into the future (year 2400)', () => {
    const series = makeSeries({
      root_task: makeTask({ id: 5, recurrence: 'daily', instance_date: '2026-12-01', due_time: '09:30' }),
      occurrences: [{ id: 5, instance_date: '2026-12-01', status: 'open' }],
    });
    const items = projectSeries(series, baseInput({ from: '2400-02-27', to: '2400-03-02', today: '2026-12-25' }));
    expect(items.map((item) => item.date)).toEqual(['2400-02-27', '2400-02-28', '2400-02-29', '2400-03-01', '2400-03-02']);
    expect(items.every((item) => item.key === `proj:5:${item.date}`)).toBe(true);
    expect(items[0]).toMatchObject({
      kind: 'projection',
      layer: 'forecast',
      status: 'projected',
      title: 'Series',
      time: '09:30',
      seriesRootId: 5,
    });
    expect(items[0].provisional).toBeUndefined();
  });

  it('projects a weekly series with arithmetic steps', () => {
    const series = makeSeries({
      root_task: makeTask({ id: 6, recurrence: 'weekly', instance_date: '2026-12-03' }),
      occurrences: [{ id: 6, instance_date: '2026-12-03', status: 'open' }],
    });
    const items = projectSeries(series, baseInput({ from: '2026-12-01', to: '2027-01-15', today: '2026-12-25' }));
    expect(items.map((item) => item.date)).toEqual(['2026-12-31', '2027-01-07', '2027-01-14']);
  });

  it('projects a monthly series with chained Go overflow near the start', () => {
    const series = makeSeries({
      root_task: makeTask({ id: 7, recurrence: 'monthly', instance_date: '2027-01-31' }),
      occurrences: [{ id: 7, instance_date: '2027-01-31', status: 'open' }],
      recurrence_end_date: '2027-05-31',
    });
    const items = projectSeries(series, {
      from: '2027-01-15',
      to: '2027-12-31',
      today: '2027-01-01',
      timezone: 'UTC',
    });
    expect(items.map((item) => item.date)).toEqual(['2027-03-03', '2027-04-03', '2027-05-03']);
  });

  it('projects a monthly series in a year-2400 range with bounded cost', () => {
    const series = makeSeries({
      root_task: makeTask({ id: 8, recurrence: 'monthly', instance_date: '2026-12-03' }),
      occurrences: [{ id: 8, instance_date: '2026-12-03', status: 'open' }],
    });
    const started = Date.now();
    const items = projectSeries(series, baseInput({ from: '2400-01-01', to: '2400-04-30', today: '2026-12-25' }));
    expect(items.map((item) => item.date)).toEqual(['2400-01-03', '2400-02-03', '2400-03-03', '2400-04-03']);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('projects a monthly overflow series in year 2400 exactly', () => {
    const series = makeSeries({
      root_task: makeTask({ id: 9, recurrence: 'monthly', instance_date: '2027-01-31' }),
      occurrences: [{ id: 9, instance_date: '2027-01-31', status: 'open' }],
    });
    const items = projectSeries(series, baseInput({ from: '2400-01-01', to: '2400-03-31', today: '2026-12-25' }));
    expect(items.map((item) => item.date)).toEqual(['2400-01-03', '2400-02-03', '2400-03-03']);
  });

  it('projects a yearly leap-day series in year 2400', () => {
    const series = makeSeries({
      root_task: makeTask({ id: 11, recurrence: 'yearly', instance_date: '2028-02-29' }),
      occurrences: [{ id: 11, instance_date: '2028-02-29', status: 'open' }],
    });
    const items = projectSeries(series, baseInput({ from: '2399-12-01', to: '2400-04-30', today: '2026-12-25' }));
    expect(items.map((item) => item.date)).toEqual(['2400-03-01']);
  });

  it('respects the inclusive end date and stops after it', () => {
    const series = makeSeries({
      root_task: makeTask({ id: 12, recurrence: 'daily', instance_date: '2026-12-24' }),
      recurrence_end_date: '2026-12-27',
    });
    const items = projectSeries(series, baseInput({ from: '2026-12-20', to: '2027-01-05', today: '2026-12-25' }));
    expect(items.map((item) => item.date)).toEqual(['2026-12-26', '2026-12-27']);
  });

  it('never projects on or before today', () => {
    const series = makeSeries({
      root_task: makeTask({ id: 13, recurrence: 'daily', instance_date: '2026-12-20' }),
    });
    const items = projectSeries(series, baseInput({ from: '2026-12-20', to: '2026-12-30', today: '2026-12-25' }));
    expect(items.map((item) => item.date)).toEqual(['2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30']);
  });

  it('returns no items when the series is stopped', () => {
    const series = makeSeries({
      root_task: makeTask({ id: 14, recurrence: 'daily', instance_date: '2026-12-01' }),
      series_stopped_at: '2026-12-20T10:00:00Z',
    });
    expect(projectSeries(series, baseInput())).toEqual([]);
  });

  it('dedupes against persisted occurrences', () => {
    const series = makeSeries({
      root_task: makeTask({ id: 15, recurrence: 'daily', instance_date: '2026-12-01' }),
      occurrences: [
        { id: 15, instance_date: '2026-12-01', status: 'done' },
        { id: 16, instance_date: '2026-12-26', status: 'open' },
      ],
    });
    const items = projectSeries(series, baseInput({ from: '2026-12-25', to: '2026-12-28', today: '2026-12-25' }));
    expect(items.map((item) => item.date)).toEqual(['2026-12-27', '2026-12-28']);
  });

  it('marks completion-anchored projections as provisional', () => {
    const latest = makeTask({ id: 17, recurrence: 'weekly', status: 'open', due_at: '2026-12-28', instance_date: '2026-12-28' });
    const series = makeSeries({
      root_task: makeTask({ id: 17, recurrence: 'weekly', recurrence_anchor: 'completion' }),
      recurrence_anchor: 'completion',
      latest,
      occurrences: [{ id: 17, instance_date: '2026-12-28', status: 'open' }],
    });
    const items = projectSeries(series, baseInput({ from: '2026-12-01', to: '2027-01-31', today: '2026-12-25' }));
    expect(items.map((item) => item.date)).toEqual(['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25']);
    expect(items.every((item) => item.provisional === true)).toBe(true);
  });

  it('completion anchor uses deferred_until as provisional base', () => {
    const latest = makeTask({
      id: 18,
      recurrence: 'weekly',
      status: 'deferred',
      due_at: '2026-12-01',
      deferred_until: '2026-12-29',
      instance_date: '2026-12-01',
    });
    const series = makeSeries({
      root_task: makeTask({ id: 18, recurrence: 'weekly', recurrence_anchor: 'completion' }),
      recurrence_anchor: 'completion',
      latest,
      occurrences: [{ id: 18, instance_date: '2026-12-01', status: 'deferred' }],
    });
    const items = projectSeries(series, baseInput({ from: '2026-12-01', to: '2027-01-20', today: '2026-12-25' }));
    expect(items.map((item) => item.date)).toEqual(['2027-01-05', '2027-01-12', '2027-01-19']);
  });

  it('completion anchor treats an overdue occurrence as completed today', () => {
    const latest = makeTask({
      id: 19,
      recurrence: 'daily',
      status: 'open',
      due_at: '2026-12-20',
      instance_date: '2026-12-20',
    });
    const series = makeSeries({
      root_task: makeTask({ id: 19, recurrence: 'daily', recurrence_anchor: 'completion' }),
      recurrence_anchor: 'completion',
      latest,
      occurrences: [{ id: 19, instance_date: '2026-12-20', status: 'open' }],
    });
    const items = projectSeries(series, baseInput({ from: '2026-12-20', to: '2026-12-29', today: '2026-12-25' }));
    expect(items.map((item) => item.date)).toEqual(['2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29']);
  });

  it('does not invent dates for undated completion-anchored tasks', () => {
    const latest = makeTask({ id: 20, recurrence: 'daily', status: 'open' });
    const series = makeSeries({
      root_task: makeTask({ id: 20, recurrence: 'daily', recurrence_anchor: 'completion' }),
      recurrence_anchor: 'completion',
      latest,
      occurrences: [{ id: 20, status: 'open' }],
    });
    expect(projectSeries(series, baseInput())).toEqual([]);
  });

  it('does not invent dates for undated fixed tasks without instance_date', () => {
    const latest = makeTask({ id: 21, recurrence: 'daily', status: 'open' });
    const series = makeSeries({
      root_task: makeTask({ id: 21, recurrence: 'daily' }),
      latest,
      occurrences: [{ id: 21, status: 'open' }],
    });
    expect(projectSeries(series, baseInput())).toEqual([]);
  });

  it('fixed series uses instance_date even without due_at', () => {
    const latest = makeTask({ id: 22, recurrence: 'daily', status: 'open', instance_date: '2026-12-24' });
    const series = makeSeries({
      root_task: makeTask({ id: 22, recurrence: 'daily' }),
      latest,
      occurrences: [{ id: 22, instance_date: '2026-12-24', status: 'open' }],
    });
    const items = projectSeries(series, baseInput({ from: '2026-12-24', to: '2026-12-27', today: '2026-12-25' }));
    expect(items.map((item) => item.date)).toEqual(['2026-12-26', '2026-12-27']);
    expect(items[0].time).toBeUndefined();
  });

  it('returns nothing for a none recurrence', () => {
    const series = makeSeries({
      root_task: makeTask({ id: 23, recurrence: 'none', instance_date: '2026-12-01' }),
      recurrence: 'none',
    });
    expect(projectSeries(series, baseInput())).toEqual([]);
  });
});
