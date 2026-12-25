import { describe, expect, it } from 'vitest';
import {
  buildCalendarItems,
  defaultCalendarFilters,
  filterCalendarItems,
  unscheduledTasks,
  type CalendarItem,
} from './calendar';
import type { Activity, CalendarRange, CalendarSeries, Task } from './types';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 1,
    title: 'Task',
    status: 'open',
    notes: '',
    priority: 'none',
    recurrence: 'none',
    reminder_enabled: false,
    seq: 1,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeActivity(overrides: Partial<Activity> = {}): Activity {
  return {
    id: 1,
    task_id: 1,
    event: 'completed',
    seq: 1,
    created_at: '2026-12-26T10:00:00Z',
    ...overrides,
  };
}

function makeSeries(overrides: Partial<CalendarSeries> = {}): CalendarSeries {
  const root = overrides.root_task ?? makeTask({ id: 10, title: 'Standup', recurrence: 'daily', instance_date: '2026-12-24', due_at: '2026-12-24' });
  return {
    root_id: root.id,
    recurrence: root.recurrence,
    recurrence_anchor: 'fixed',
    root_task: root,
    latest: root,
    occurrences: [{ id: root.id, instance_date: root.instance_date ?? root.due_at, status: root.status }],
    ...overrides,
  };
}

const BASE = {
  from: '2026-12-25',
  to: '2026-12-31',
  timezone: 'UTC',
  today: '2026-12-25',
};

describe('buildCalendarItems', () => {
  it('places schedule tasks per classification and sorts date-only before timed', () => {
    const timed = makeTask({ id: 1, title: 'Timed', due_at: '2026-12-26', due_time: '14:00' });
    const dateOnly = makeTask({ id: 2, title: 'Date only', due_at: '2026-12-26' });
    const deferred = makeTask({
      id: 3,
      title: 'Deferred',
      status: 'deferred',
      due_at: '2026-12-20',
      deferred_until: '2026-12-27',
      due_time: '08:00',
    });
    const done = makeTask({ id: 4, title: 'Done', status: 'done', due_at: '2026-12-26' });
    const undated = makeTask({ id: 5, title: 'Undated' });
    const outOfRange = makeTask({ id: 6, title: 'Later', due_at: '2027-01-10' });

    const items = buildCalendarItems({
      ...BASE,
      tasks: [timed, dateOnly, deferred, done, undated, outOfRange],
      activity: [],
    });

    expect(items.map((item) => item.key)).toEqual(['task:2', 'task:1', 'task:3']);
    expect(items[0]).toMatchObject({ kind: 'task', layer: 'schedule', status: 'open', date: '2026-12-26' });
    expect(items[0].time).toBeUndefined();
    expect(items[1]).toMatchObject({ date: '2026-12-26', time: '14:00' });
    expect(items[2]).toMatchObject({ date: '2026-12-27', time: '08:00', status: 'deferred' });
  });

  it('never parses a date-only task in the browser local zone', () => {
    const task = makeTask({ id: 1, due_at: '2026-12-01' });
    const items = buildCalendarItems({
      from: '2026-12-01',
      to: '2026-12-01',
      today: '2026-12-01',
      timezone: 'America/New_York',
      tasks: [task],
      activity: [],
    });
    expect(items).toHaveLength(1);
    expect(items[0].date).toBe('2026-12-01');
  });

  it('converts history timestamps into the account timezone', () => {
    const task = makeTask({ id: 3, title: 'Pay rent' });
    const activity = {
      id: 77,
      task_id: 3,
      event: 'completed',
      note: '',
      created_at: '2026-12-01T23:30:00Z',
      task,
    };
    const range: CalendarRange = {
      from: '2026-12-01',
      to: '2026-12-02',
      timezone: 'Africa/Cairo',
      tasks: [],
      series: [],
      activity: [activity],
    };
    const items = buildCalendarItems({
      from: '2026-12-01',
      to: '2026-12-02',
      timezone: 'Africa/Cairo',
      today: '2026-12-01',
      tasks: [],
      activity: [],
      range,
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      key: 'act:77',
      kind: 'history',
      layer: 'history',
      status: 'done',
      title: 'Pay rent',
      date: '2026-12-02',
      time: '01:30',
    });
    expect(items[0].activity?.task).toBe(task);
  });

  it('maps reopened and created events and ignores events without a known status', () => {
    const task = makeTask({ id: 4, title: 'Lifecycle' });
    const range: CalendarRange = {
      ...BASE,
      timezone: 'UTC',
      tasks: [],
      series: [],
      activity: [
        { id: 1, task_id: 4, event: 'reopened', created_at: '2026-12-26T09:00:00Z', task },
        { id: 2, task_id: 4, event: 'created', created_at: '2026-12-26T08:00:00Z', task },
        { id: 3, task_id: 4, event: 'mystery', created_at: '2026-12-26T07:00:00Z', task },
      ],
    };
    const items = buildCalendarItems({ ...BASE, tasks: [task], activity: [], range });
    expect(items.map((item) => [item.key, item.status])).toEqual([
      ['act:2', 'created'],
      ['act:1', 'reopened'],
    ]);
  });

  it('falls back to cached activity and tasks when the range payload is absent', () => {
    const task = makeTask({ id: 5, title: 'Cached' });
    const items = buildCalendarItems({
      ...BASE,
      tasks: [task],
      activity: [
        makeActivity({ id: 10, task_id: 5, event: 'abandoned', created_at: '2026-12-26T12:00:00Z' }),
        makeActivity({ id: 11, task_id: 999, event: 'completed', created_at: '2026-12-26T12:00:00Z' }),
        makeActivity({ id: 12, task_id: 5, event: 'completed', created_at: '2026-12-10T12:00:00Z' }),
      ],
    });
    expect(items.map((item) => item.key)).toEqual(['act:10']);
    expect(items[0]).toMatchObject({ status: 'abandoned', date: '2026-12-26', time: '12:00' });
  });

  it('uses range.series for forecasts and server tasks as a schedule fallback', () => {
    const root = makeTask({ id: 10, title: 'Standup', recurrence: 'daily', instance_date: '2026-12-24', due_at: '2026-12-24' });
    const child = makeTask({
      id: 11,
      title: 'Standup',
      recurrence: 'daily',
      instance_of_id: 10,
      instance_date: '2026-12-26',
      due_at: '2026-12-26',
    });
    const series = makeSeries({
      root_task: root,
      latest: child,
      occurrences: [
        { id: 10, instance_date: '2026-12-24', status: 'open' },
        { id: 11, instance_date: '2026-12-26', status: 'open' },
      ],
    });
    const range: CalendarRange = {
      ...BASE,
      timezone: 'UTC',
      tasks: [child],
      series: [series],
      activity: [],
    };
    const items = buildCalendarItems({ ...BASE, tasks: [root], activity: [], range });

    expect(items.map((item) => item.key)).toEqual([
      'task:11',
      'proj:10:2026-12-27',
      'proj:10:2026-12-28',
      'proj:10:2026-12-29',
      'proj:10:2026-12-30',
      'proj:10:2026-12-31',
    ]);
    expect(items[0]).toMatchObject({ layer: 'schedule', seriesRootId: 10, status: 'open' });
    expect(items[1]).toMatchObject({ kind: 'projection', layer: 'forecast', status: 'projected', provisional: undefined });
  });

  it('derives series from tasks for offline forecasts when range is absent', () => {
    const root = makeTask({ id: 20, title: 'Review', recurrence: 'weekly', instance_date: '2026-12-20', due_at: '2026-12-20' });
    const child = makeTask({
      id: 21,
      title: 'Review',
      recurrence: 'weekly',
      instance_of_id: 20,
      instance_date: '2026-12-27',
      due_at: '2026-12-27',
    });
    const items = buildCalendarItems({
      from: '2026-12-25',
      to: '2027-01-10',
      timezone: 'UTC',
      today: '2026-12-25',
      tasks: [root, child],
      activity: [],
    });
    expect(items.map((item) => item.key)).toEqual([
      'task:21',
      'proj:20:2027-01-03',
      'proj:20:2027-01-10',
    ]);
    expect(items[1].series?.root_id).toBe(20);
    expect(items[1].task.id).toBe(21);
  });

  it('marks completion-anchored forecasts provisional through the calendar model', () => {
    const root = makeTask({
      id: 30,
      title: 'Weekly',
      recurrence: 'weekly',
      recurrence_anchor: 'completion',
      instance_date: '2026-12-28',
      due_at: '2026-12-28',
    });
    const series = makeSeries({
      root_task: root,
      recurrence_anchor: 'completion',
      latest: root,
      occurrences: [{ id: 30, instance_date: '2026-12-28', status: 'open' }],
    });
    const range: CalendarRange = {
      ...BASE,
      to: '2027-01-31',
      timezone: 'UTC',
      tasks: [root],
      series: [series],
      activity: [],
    };
    const items = buildCalendarItems({ ...BASE, to: '2027-01-31', tasks: [root], activity: [], range });
    const projections = items.filter((item) => item.layer === 'forecast');
    expect(projections.map((item) => item.date)).toEqual(['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25']);
    expect(projections.every((item) => item.provisional === true)).toBe(true);
  });

  it('does not duplicate a persisted occurrence on the same date', () => {
    const root = makeTask({ id: 40, title: 'Daily', recurrence: 'daily', instance_date: '2026-12-24', due_at: '2026-12-24' });
    const range: CalendarRange = {
      ...BASE,
      timezone: 'UTC',
      tasks: [root],
      series: [makeSeries({
        root_task: root,
        occurrences: [
          { id: 40, instance_date: '2026-12-24', status: 'open' },
          { id: 41, instance_date: '2026-12-26', status: 'open' },
        ],
      })],
      activity: [],
    };
    const items = buildCalendarItems({ ...BASE, tasks: [root], activity: [], range });
    const forecastDates = items.filter((item) => item.layer === 'forecast').map((item) => item.date);
    expect(forecastDates).not.toContain('2026-12-26');
    expect(forecastDates).toEqual(['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']);
  });
});

describe('unscheduledTasks', () => {
  it('returns only open/deferred tasks without a usable schedule date', () => {
    const tasks = [
      makeTask({ id: 1, status: 'open' }),
      makeTask({ id: 2, status: 'open', due_at: '2026-12-01' }),
      makeTask({ id: 3, status: 'open', due_at: '2027-02-29' }),
      makeTask({ id: 4, status: 'deferred', due_at: '2026-12-01' }),
      makeTask({ id: 5, status: 'deferred', deferred_until: '2026-12-05' }),
      makeTask({ id: 6, status: 'deferred', deferred_until: 'bad' }),
      makeTask({ id: 7, status: 'done' }),
      makeTask({ id: 8, status: 'abandoned', due_at: '2026-12-01' }),
      makeTask({ id: 9, status: 'open', instance_date: '2026-12-01' }),
    ];
    expect(unscheduledTasks(tasks).map((task) => task.id)).toEqual([1, 3, 4, 6, 9]);
  });
});

describe('filterCalendarItems', () => {
  const scheduleOpen = makeTask({ id: 1, title: 'Buy milk', category_id: 2, due_at: '2026-12-26' });
  const scheduleDone = makeTask({ id: 2, title: 'Run', category_id: 3, due_at: '2026-12-27' });
  const items: CalendarItem[] = [
    {
      key: 'task:1',
      kind: 'task',
      layer: 'schedule',
      status: 'open',
      title: 'Buy milk',
      category_id: 2,
      date: '2026-12-26',
      task: scheduleOpen,
    },
    {
      key: 'task:2',
      kind: 'task',
      layer: 'schedule',
      status: 'open',
      title: 'Run',
      category_id: 3,
      date: '2026-12-27',
      task: scheduleDone,
    },
    {
      key: 'act:1',
      kind: 'history',
      layer: 'history',
      status: 'done',
      title: 'Buy milk',
      category_id: 2,
      date: '2026-12-25',
      time: '10:00',
      task: scheduleOpen,
    },
    {
      key: 'proj:9:2026-12-28',
      kind: 'projection',
      layer: 'forecast',
      status: 'projected',
      title: 'Buy milk',
      category_id: 2,
      date: '2026-12-28',
      task: scheduleOpen,
    },
  ];

  it('defaults to every layer enabled, all statuses, no category, empty query', () => {
    expect(defaultCalendarFilters()).toEqual({
      layers: { schedule: true, history: true, forecast: true },
      status: 'all',
      categoryId: null,
      query: '',
    });
    expect(filterCalendarItems(items, defaultCalendarFilters())).toHaveLength(4);
  });

  it('filters layers independently without re-enabling others', () => {
    const filtered = filterCalendarItems(items, {
      layers: { schedule: true, history: false, forecast: false },
      status: 'all',
      categoryId: null,
      query: '',
    });
    expect(filtered.map((item) => item.key)).toEqual(['task:1', 'task:2']);

    const onlyHistory = filterCalendarItems(items, {
      layers: { schedule: false, history: true, forecast: false },
      status: 'all',
      categoryId: 2,
      query: '',
    });
    expect(onlyHistory.map((item) => item.key)).toEqual(['act:1']);
  });

  it('filters by status, category and search query together', () => {
    const filtered = filterCalendarItems(items, {
      ...defaultCalendarFilters(),
      status: 'done',
      categoryId: 2,
      query: '  MILK ',
    });
    expect(filtered.map((item) => item.key)).toEqual(['act:1']);

    const projected = filterCalendarItems(items, { ...defaultCalendarFilters(), status: 'projected' });
    expect(projected.map((item) => item.key)).toEqual(['proj:9:2026-12-28']);
  });
});
