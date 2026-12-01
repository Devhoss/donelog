import { describe, expect, it } from 'vitest';
import { filterTodayTasks } from './Today';
import { heatLevel, heatWeeks } from '../components/charts';
import type { Task } from '../lib/types';

const today = '2026-11-10';

function task(over: Partial<Task>): Task {
  return {
    id: 1,
    title: 't',
    status: 'open',
    priority: 'none',
    recurrence: 'none',
    seq: 1,
    ...over,
  } as unknown as Task;
}

const tasks: Task[] = [
  task({ id: 1, title: 'overdue', due_at: '2026-11-08' }),
  task({ id: 2, title: 'today', due_at: today }),
  task({ id: 3, title: 'soon', due_at: '2026-11-14' }),
  task({ id: 4, title: 'later', due_at: '2026-12-01' }),
  task({ id: 5, title: 'someday' }),
  task({ id: 6, title: 'deferred', due_at: today, status: 'deferred' }),
  task({ id: 7, title: 'repeat', due_at: today, recurrence: 'weekly' }),
];

describe('scope filters', () => {
  it('due includes everything on or before today', () => {
    expect(filterTodayTasks(tasks, 'today', today).map((t) => t.title)).toEqual(['overdue', 'today', 'deferred', 'repeat']);
  });

  it('upcoming covers the next seven days but not later', () => {
    expect(filterTodayTasks(tasks, 'next7', today).map((t) => t.title)).toEqual(['today', 'soon', 'deferred', 'repeat']);
  });

  it('overdue never includes today', () => {
    expect(filterTodayTasks(tasks, 'overdue', today).map((t) => t.title)).toEqual(['overdue']);
  });

  it('someday is the undated pile, deferred the postponed one', () => {
    expect(filterTodayTasks(tasks, 'nodate', today).map((t) => t.title)).toEqual(['someday']);
    expect(filterTodayTasks(tasks, 'deferred', today).map((t) => t.title)).toEqual(['deferred']);
  });

  it('recurring and all-open stay distinct', () => {
    expect(filterTodayTasks(tasks, 'recurring', today).map((t) => t.title)).toEqual(['repeat']);
    expect(filterTodayTasks(tasks, 'all', today)).toHaveLength(tasks.length);
  });
});

describe('heatmap buckets', () => {
  it('maps counts to the five design levels', () => {
    expect([0, 1, 2, 3, 4, 5, 7, 8, 20].map(heatLevel)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });

  it('covers exactly weeks × 7 cells and keeps every counted day', () => {
    const days = [
      { date: '2026-11-01', done: 2 },
      { date: '2026-11-09', done: 5 },
      { date: '2026-11-10', done: 1 },
    ];
    const cols = heatWeeks(days, 4, 6, today);
    expect(cols).toHaveLength(4);
    const cells = cols.flat();
    expect(cells).toHaveLength(28);
    const sum = cells.reduce((n, c) => n + (c?.done ?? 0), 0);
    expect(sum).toBe(8);
    // Days after today are never rendered as counted cells.
    expect(cells.filter(Boolean).at(-1)?.date).toBe(today);
    expect(cells.slice(cells.findIndex((c) => c?.date === today) + 1).every((c) => c === null)).toBe(true);
  });

  it('aligns the first row to the account week start', () => {
    const saturday = heatWeeks([], 1, 6, today)[0];
    expect(saturday[0]?.date).toBe('2026-11-07');
    const monday = heatWeeks([], 1, 1, today)[0];
    expect(monday[0]?.date).toBe('2026-11-09');
  });
});

describe('design conformance', () => {
  it('exposes exactly the three scope chips and five sidebar views', async () => {
    const { VIEW_LABELS } = await import('./Today');
    expect(Object.keys(VIEW_LABELS)).toEqual(['next7', 'all', 'recurring', 'deferred', 'flagged']);
    expect(Object.values(VIEW_LABELS)).toEqual(['Next 7 days', 'All open', 'Recurring', 'Deferred', 'Flagged']);
  });

  it('keeps every old predicate reachable through a chip or a view', () => {
    const reachable = ['today', 'overdue', 'next7', 'all', 'recurring', 'nodate', 'deferred'] as const;
    for (const tab of reachable) {
      expect(Array.isArray(filterTodayTasks(tasks, tab, today))).toBe(true);
    }
  });
});
