import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import type { ReviewResult, Task } from '../lib/types';

vi.mock('../lib/user', () => ({ useUser: () => ({ timezone: 'America/New_York' }) }));

import { SearchPalette } from '../components/SearchPalette';
import { DoneLog } from './DoneLog';
import { Review } from './Review';

const task: Task = {
  id: 7,
  title: 'Closed across midnight',
  status: 'done',
  notes: '',
  priority: 'none',
  recurrence: 'none',
  reminder_enabled: false,
  seq: 1,
  created_at: '2026-11-29T12:00:00Z',
  updated_at: '2026-12-01T02:30:00Z',
  completed_at: '2026-12-01T02:30:00Z',
};

function renderWithCache(element: React.ReactElement, entries: Array<[unknown[], unknown]>): string {
  const client = new QueryClient();
  for (const [key, value] of entries) client.setQueryData(key, value);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

describe('ledger account timezone', () => {
  it('groups and displays DoneLog entries in the account month and clock', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T02:30:00Z'));
    try {
      const html = renderWithCache(createElement(DoneLog), [
        [['tasks', 'all'], [task]],
        [['categories'], []],
      ]);

      expect(html).toContain('<option value="2026-11">Nov 2026</option>');
      expect(html).toContain('>2026-11-30</span>');
      expect(html).toContain('>21:30</span>');
      expect(html).toContain('1d open');
    } finally {
      vi.useRealTimers();
    }
  });

  it('groups and displays skipped occurrences by their transition time', () => {
    const skipped: Task = {
      ...task,
      id: 8,
      title: 'Skipped across midnight',
      status: 'skipped',
      due_at: '2026-12-02',
      created_at: '2026-12-01T12:00:00Z',
      updated_at: '2026-12-01T02:30:00Z',
      completed_at: undefined,
    };
    const html = renderWithCache(createElement(DoneLog), [
      [['tasks', 'all'], [skipped]],
      [['categories'], []],
    ]);

    expect(html).toContain('<option value="2026-11">Nov 2026</option>');
    expect(html).not.toContain('<option value="2026-12">Dec 2026</option>');
  });

  it('uses the account capture date for search result ages', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T02:30:00Z'));
    try {
      const html = renderWithCache(createElement(SearchPalette, {
        open: true,
        initialQuery: '',
        onClose: () => undefined,
      }), [
        [['tasks', 'all'], [task]],
        [['categories'], []],
      ]);

      expect(html).toContain('1d open');
    } finally {
      vi.useRealTimers();
    }
  });

  it('displays review abandonment dates in the account zone', () => {
    const review: ReviewResult = {
      range: 'month',
      done: 0,
      abandoned: 1,
      skipped: 0,
      still_open: 0,
      overdue: 0,
      completion_rate: 0,
      by_category: [],
      monthly: [],
      longest_open: [],
      abandoned_list: [{
        id: 7,
        title: 'Closed across midnight',
        reason: 'No longer needed.',
        abandoned_at: '2026-12-01T02:30:00Z',
      }],
    };
    const html = renderWithCache(createElement(Review), [
      [['review', 'month'], review],
      [['categories'], []],
    ]);

    expect(html).toContain('>11-30</span>');
    expect(html).not.toContain('>12-01</span>');
  });
});
