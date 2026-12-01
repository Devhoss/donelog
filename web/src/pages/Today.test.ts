import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import type { Task } from '../lib/types';

vi.mock('../lib/user', () => ({ useUser: () => ({ timezone: 'America/New_York' }) }));

import * as TodayPage from './Today';

function task(id: number, title: string, due_at?: string): Task {
  return {
    id,
    title,
    due_at,
    status: 'open',
    notes: '',
    priority: 'none',
    recurrence: 'none',
    reminder_enabled: false,
    seq: id,
    created_at: '2026-11-01T12:00:00Z',
    updated_at: '2026-11-01T12:00:00Z',
  };
}

describe('Today account-zone filtering', () => {
  const tasks = [
    task(1, 'overdue', '2026-11-06'),
    task(2, 'account today', '2026-11-07'),
    task(3, 'UTC tomorrow', '2026-11-08'),
    task(4, 'last next-seven day', '2026-11-14'),
    task(5, 'after next seven', '2026-11-15'),
    task(6, 'no date'),
  ];

  it('uses the supplied account date for Today, overdue, and next-seven boundaries', () => {
    expect(TodayPage.filterTodayTasks(tasks, 'today', '2026-11-07').map((t) => t.id)).toEqual([1, 2]);
    expect(TodayPage.filterTodayTasks(tasks, 'overdue', '2026-11-07').map((t) => t.id)).toEqual([1]);
    expect(TodayPage.filterTodayTasks(tasks, 'next7', '2026-11-07').map((t) => t.id)).toEqual([2, 3, 4]);
  });

  it('renders the New York today group when the UTC device is already on the next date', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-08T02:30:00Z'));
    try {
      const client = new QueryClient();
      client.setQueryData(['tasks', 'all'], tasks);
      client.setQueryData(['categories'], []);
      const html = renderToStaticMarkup(createElement(
        QueryClientProvider,
        { client },
        createElement(TodayPage.Today, { viewRequest: null, onSaveView: () => undefined }),
      ));

      expect(html).toContain('account today');
      expect(html).toContain('overdue');
      expect(html).not.toContain('UTC tomorrow');
      expect(html).toContain('Today · ');
      expect(html).toContain('0 of 1');
    } finally {
      vi.useRealTimers();
    }
  });
});
