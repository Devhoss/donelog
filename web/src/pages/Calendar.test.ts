import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarActivity, CalendarRange, CalendarSeries, Category, Task } from '../lib/types';
import type { CalendarItem } from '../lib/calendar';

vi.mock('../lib/user', () => ({ useUser: () => ({ timezone: 'UTC' }) }));

import { Calendar, calendarRangeFor, calendarTitle } from './Calendar';
import { monthGridDates, weekDates, weekStartOf } from '../components/calendar/format';
import {
  eventAriaLabel,
  fmtWeekTitle,
  layoutTimedDay,
  rangeDayCount,
  shiftMonth,
} from '../components/calendar/format';
import { ForecastDetail } from '../components/calendar/ForecastDialog';
import { MonthView } from '../components/calendar/MonthView';

function mkTask(over: Partial<Task> & { id: number; title: string }): Task {
  return {
    status: 'open',
    notes: '',
    priority: 'none',
    recurrence: 'none',
    reminder_enabled: false,
    seq: over.id,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...over,
  };
}

const categories: Category[] = [
  { id: 1, name: 'Work', color: '#3D8BFF', archived: false },
  { id: 2, name: 'Home', color: '#E8A33D', archived: false },
];

function mkItem(over: Partial<CalendarItem> & { key: string; title: string; date: string; time?: string }): CalendarItem {
  const task = mkTask({ id: 1, title: over.title, due_at: over.date, due_time: over.time });
  return {
    kind: 'task',
    layer: 'schedule',
    status: 'open',
    task,
    ...over,
  };
}

function mkClient(seed: { tasks?: Task[]; activity?: unknown[]; range?: CalendarRange; weekStart?: number }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['tasks', 'all'], seed.tasks ?? []);
  qc.setQueryData(['activity'], seed.activity ?? []);
  qc.setQueryData(['categories'], categories);
  qc.setQueryData(['settings'], { week_start: seed.weekStart ?? 6, timezone: 'UTC', time_format: '24h' });
  if (seed.range) qc.setQueryData(['calendar', seed.range.from, seed.range.to], seed.range);
  return qc;
}

function renderCalendar(qc: QueryClient): string {
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client: qc }, createElement(Calendar, { onOpenTask: () => undefined })),
  );
}

function setStoredView(view: string) {
  const store = new Map<string, string>();
  store.set('donelog.ui.calendar.view', JSON.stringify(view));
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-25T10:30:00Z')); // Friday 25 Dec 2026, 10:30 UTC
});

afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('calendar range and title helpers', () => {
  it('aligns weeks to the account week start (Saturday, Sunday, Monday)', () => {
    expect(weekStartOf('2026-12-25', 6)).toBe('2026-12-19');
    expect(weekStartOf('2026-12-25', 0)).toBe('2026-12-20');
    expect(weekStartOf('2026-12-25', 1)).toBe('2026-12-21');
    expect(weekDates('2026-12-25', 1)[0]).toBe('2026-12-21');
    expect(weekDates('2026-12-25', 1)[6]).toBe('2026-12-27');
  });

  it('builds a 42-day month grid starting on the configured week start', () => {
    const grid = monthGridDates('2026-12-25', 1);
    expect(grid).toHaveLength(42);
    expect(grid[0]).toBe('2026-11-30'); // Monday before 1 Dec 2026
    expect(grid[41]).toBe('2027-01-10');
    expect(rangeDayCount(grid[0], grid[41])).toBe(42);
  });

  it('keeps the day of month across month navigation, clamped to short months', () => {
    expect(shiftMonth('2026-12-25', 1)).toBe('2027-01-25');
    expect(shiftMonth('2026-01-31', 1)).toBe('2026-02-28');
    expect(shiftMonth('2026-03-31', -1)).toBe('2026-02-28');
  });

  it('titles each view from the cursor and builds matching fetch ranges', () => {
    expect(calendarTitle('day', '2026-12-25', 6)).toBe('Friday, 25 December 2026');
    expect(calendarTitle('month', '2026-12-25', 6)).toBe('December 2026');
    expect(calendarTitle('agenda', '2026-12-25', 6)).toBe('Agenda from Friday, 25 December 2026');
    expect(fmtWeekTitle('2026-12-19', '2026-12-25')).toBe('19–25 Dec 2026');

    expect(calendarRangeFor('day', '2026-12-25', 1, { past: 7, ahead: 45 })).toEqual({ from: '2026-12-25', to: '2026-12-25' });
    expect(calendarRangeFor('week', '2026-12-25', 1, { past: 7, ahead: 45 })).toEqual({ from: '2026-12-21', to: '2026-12-27' });
    expect(calendarRangeFor('month', '2026-12-25', 1, { past: 7, ahead: 45 })).toEqual({ from: '2026-11-30', to: '2027-01-10' });
    expect(calendarRangeFor('agenda', '2026-12-25', 1, { past: 7, ahead: 45 })).toEqual({ from: '2026-12-18', to: '2027-02-08' });
  });
});

describe('overlap layout', () => {
  const items = [
    mkItem({ key: 'task:1', title: 'One', date: '2026-12-25', time: '09:00' }),
    mkItem({ key: 'task:2', title: 'Two', date: '2026-12-25', time: '09:10' }),
    mkItem({ key: 'task:3', title: 'Three', date: '2026-12-25', time: '09:20' }),
  ];

  it('caps a week column at two lanes and reports the rest as +n', () => {
    const layout = layoutTimedDay(items, 2);
    expect(layout.placed).toHaveLength(2);
    expect(layout.placed.map((p) => p.lane)).toEqual([0, 1]);
    expect(layout.placed.every((p) => p.lanes === 2)).toBe(true);
    expect(layout.overflow.map((i) => i.key)).toEqual(['task:3']);
    expect(layout.overflowTop).toBe(9 * 60 + 20);
  });

  it('lets Day view grow as many lanes as it needs', () => {
    const layout = layoutTimedDay(items, null);
    expect(layout.placed).toHaveLength(3);
    expect(layout.placed.map((p) => p.lane)).toEqual([0, 1, 2]);
    expect(layout.overflow).toHaveLength(0);
  });

  it('does not create overlap lanes for tasks that do not collide', () => {
    const layout = layoutTimedDay(
      [
        mkItem({ key: 'task:1', title: 'Early', date: '2026-12-25', time: '09:00' }),
        mkItem({ key: 'task:2', title: 'Late', date: '2026-12-25', time: '11:00' }),
      ],
      2,
    );
    expect(layout.placed.map((p) => p.lanes)).toEqual([1, 1]);
    expect(layout.overflow).toHaveLength(0);
  });
});

describe('event accessibility labels', () => {
  const cats = new Map(categories.map((c) => [c.id, c]));

  it('names status, title, date, time and category', () => {
    const item = mkItem({
      key: 'task:1',
      title: 'Ship release notes',
      date: '2026-12-25',
      time: '11:00',
      category_id: 1,
    });
    expect(eventAriaLabel(item, cats)).toBe('Scheduled: Ship release notes, Friday, 25 December 2026, 11:00, Work');
  });

  it('marks date-only items and history entries and forecasts explicitly', () => {
    const dateOnly = mkItem({ key: 'task:1', title: 'Back up homelab', date: '2026-12-25' });
    expect(eventAriaLabel(dateOnly, cats)).toContain('no specific time');

    const hist = mkItem({ key: 'act:7', title: 'Ship release notes', date: '2026-12-25', kind: 'history', layer: 'history', status: 'done' });
    expect(eventAriaLabel(hist, cats)).toContain('Completed (history): Ship release notes');

    const proj = mkItem({ key: 'proj:1:2026-12-31', title: 'Morning walk', date: '2026-12-31', kind: 'projection', layer: 'forecast', status: 'projected' });
    expect(eventAriaLabel(proj, cats)).toContain('Forecast, not a saved task');
  });
});

describe('Calendar page markup', () => {
  it('renders the toolbar, filters, legend and a seven-day week grid', () => {
    const tasks = [
      mkTask({ id: 1, title: 'Ship release notes', due_at: '2026-12-25', due_time: '11:00', category_id: 1 }),
      mkTask({ id: 2, title: 'Back up homelab', due_at: '2026-12-25', category_id: 2 }),
      mkTask({ id: 3, title: 'Undated errand', status: 'open' }),
    ];
    const html = renderCalendar(mkClient({ tasks }));
    expect(html).toContain('<h1>Calendar</h1>');
    expect(html).toContain('19–25 Dec 2026');
    expect(html).toContain('aria-label="Calendar view"');
    expect(html).toContain('aria-label="Previous period"');
    expect(html).toContain('aria-label="Next period"');
    expect(html).toContain('Add task</button>');
    expect(html).toContain('aria-label="Search tasks"');
    expect(html).toContain('aria-label="Calendar filters"');
    expect(html).toContain('Schedule');
    expect(html).toContain('Forecasts');
    expect(html).toContain('aria-label="Legend"');
    expect(html).toContain('Completed');
    expect(html).toContain('Date-only');
    expect(html).toContain('aria-label="Current time 10:30"');
    expect(html).toContain('Scheduled: Ship release notes, Friday, 25 December 2026, 11:00, Work');
    expect(html).toContain('Unscheduled · 1');
    expect(html).toContain('Undated errand');
    // Seven day headers in the week grid
    expect((html.match(/aria-label="Open day view for /g) ?? []).length).toBe(7);
  });

  it('honours the account week start in the header', () => {
    const html = renderCalendar(mkClient({ tasks: [], weekStart: 1 }));
    expect(html.indexOf('Open day view for Monday, 21 December 2026')).toBeGreaterThan(-1);
    expect(html.indexOf('Open day view for Sunday, 27 December 2026')).toBeGreaterThan(-1);
  });

  it('places history from the range payload on its activity timestamp, not task state', () => {
    const task = mkTask({ id: 5, title: 'File expense report', status: 'open', due_at: '2026-12-25' });
    const activity: CalendarActivity = {
      id: 77,
      task_id: 5,
      event: 'completed',
      note: '',
      created_at: '2026-12-22T08:12:00Z',
      task,
    };
    const range: CalendarRange = {
      from: '2026-12-19',
      to: '2026-12-25',
      timezone: 'UTC',
      tasks: [task],
      series: [],
      activity: [activity],
    };
    const html = renderCalendar(mkClient({ tasks: [task], range }));
    expect(html).toContain('Completed (history): File expense report, Tuesday, 22 December 2026, 08:12');
  });

  it('keeps creation events off the timeline while still showing reopened ones', () => {
    const task = mkTask({ id: 6, title: 'Reopened task', status: 'open', due_at: '2026-12-25' });
    const activity: CalendarActivity[] = [
      { id: 80, task_id: 6, event: 'created', note: '', created_at: '2026-12-20T08:00:00Z', task },
      { id: 81, task_id: 6, event: 'reopened', note: '', created_at: '2026-12-21T09:15:00Z', task },
    ];
    const range: CalendarRange = {
      from: '2026-12-19',
      to: '2026-12-25',
      timezone: 'UTC',
      tasks: [task],
      series: [],
      activity,
    };
    const html = renderCalendar(mkClient({ tasks: [task], range }));
    expect(html).toContain('Reopened (history): Reopened task');
    expect(html).not.toContain('Created (history): Reopened task');
  });

  it('shows projections in Month view as forecasts and never as saved tasks', () => {
    setStoredView('month');
    const root = mkTask({
      id: 9,
      title: 'Morning walk',
      due_at: '2026-12-24',
      instance_date: '2026-12-24',
      recurrence: 'daily',
      recurrence_anchor: 'fixed',
      category_id: 2,
    });
    const series: CalendarSeries = {
      root_id: 9,
      recurrence: 'daily',
      recurrence_anchor: 'fixed',
      root_task: root,
      latest: root,
      occurrences: [{ id: 9, instance_date: '2026-12-24', status: 'open' }],
    };
    const range: CalendarRange = {
      from: '2026-11-30',
      to: '2027-01-10',
      timezone: 'UTC',
      tasks: [root],
      series: [series],
      activity: [],
    };
    const html = renderCalendar(mkClient({ tasks: [root], range }));
    expect(html).toContain('Forecast, not a saved task');
    expect(html).toContain('Projected');
    expect(html).toContain('cal-month-grid');
    // The persisted occurrence stays a scheduled item.
    expect(html).toContain('Scheduled: Morning walk, Thursday, 24 December 2026');
  });

  it('keeps Month cells informative on small layouts: dots and counts markup exist', () => {
    const items = [
      mkItem({ key: 'task:1', title: 'One', date: '2026-12-25' }),
      mkItem({ key: 'task:2', title: 'Two', date: '2026-12-25' }),
      mkItem({ key: 'task:3', title: 'Three', date: '2026-12-25' }),
      mkItem({ key: 'task:4', title: 'Four', date: '2026-12-25' }),
    ];
    const html = renderToStaticMarkup(
      createElement(MonthView, {
        cursor: '2026-12-25',
        weekStart: 1,
        items,
        today: '2026-12-25',
        selected: '2026-12-25',
        categories: new Map(categories.map((c) => [c.id, c])),
        onOpenItem: () => undefined,
        onOpenDay: () => undefined,
      }),
    );
    expect(html).toContain('cal-cell-dots');
    expect(html).toContain('+1 more');
    expect((html.match(/class="cal-cell[ "]/g) ?? []).length).toBe(42);
  });
});

describe('forecast detail panel', () => {
  const cats = categories;
  const today = '2026-12-25';

  function forecastItem(over: Partial<CalendarItem> = {}): CalendarItem {
    const root = mkTask({
      id: 4,
      title: 'Morning walk',
      due_at: '2026-12-24',
      instance_date: '2026-12-24',
      recurrence: 'daily',
      recurrence_anchor: 'completion',
      category_id: 1,
    });
    return {
      key: 'proj:4:2026-12-26',
      kind: 'projection',
      layer: 'forecast',
      status: 'projected',
      title: 'Morning walk',
      category_id: 1,
      date: '2026-12-26',
      task: root,
      series: {
        root_id: 4,
        recurrence: 'daily',
        recurrence_anchor: 'completion',
        root_task: root,
        latest: root,
        occurrences: [{ id: 4, instance_date: '2026-12-24', status: 'open' }],
      } as CalendarSeries,
      provisional: true,
      ...over,
    };
  }

  it('states it is a forecast, not a saved task, and explains the overdue completion assumption', () => {
    const html = renderToStaticMarkup(createElement(ForecastDetail, { item: forecastItem(), today, categories: cats }));
    expect(html).toContain('Forecast · Projected');
    expect(html).toContain('This is a forecast, not a saved task.');
    expect(html).toContain('Estimated date');
    expect(html).toContain('Saturday, 26 December 2026');
    expect(html).toContain('current occurrence is overdue');
    expect(html).toContain('Friday, 25 December 2026');
    expect(html).toContain('Source recurring task');
    expect(html).toContain('Morning walk');
    expect(html).toContain('no specific time');
    expect(html).not.toContain('Complete');
    expect(html).not.toContain('Abandon');
    expect(html).not.toContain('Skip');
  });

  it('explains a fixed-schedule forecast without a completion assumption', () => {
    const item = forecastItem({
      series: {
        root_id: 4,
        recurrence: 'daily',
        recurrence_anchor: 'fixed',
        root_task: mkTask({ id: 4, title: 'Morning walk', recurrence: 'daily' }),
        occurrences: [],
      } as CalendarSeries,
      provisional: false,
    });
    const html = renderToStaticMarkup(createElement(ForecastDetail, { item, today, categories: cats }));
    expect(html).toContain('fixed recurrence schedule');
    expect(html).not.toContain('Provisional date');
  });
});
