import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../lib/types';

const mocks = vi.hoisted(() => ({ timezone: 'America/New_York' }));
vi.mock('../lib/user', () => ({ useUser: () => ({ timezone: mocks.timezone }) }));

import { TaskDrawer } from './TaskDrawer';
import * as TaskDrawerModule from './TaskDrawer';

const task: Task = {
  id: 7,
  title: 'Account-zone reminder',
  status: 'open',
  notes: '',
  priority: 'none',
  recurrence: 'none',
  reminder_enabled: true,
  remind_at: '2026-11-08T02:30:00Z',
  seq: 1,
  created_at: '2026-11-01T12:00:00Z',
  updated_at: '2026-11-01T12:00:00Z',
};

beforeEach(() => {
  mocks.timezone = 'America/New_York';
});

describe('TaskDrawer account-zone dates', () => {
  it('builds every deferral shortcut from the account calendar date', () => {
    expect(TaskDrawerModule.deferDates(new Date('2026-11-09T02:30:00Z'), 'America/New_York')).toEqual({
      tomorrow: '2026-11-09',
      inThreeDays: '2026-11-11',
      nextWeek: '2026-11-15',
      nextMonday: '2026-11-09',
    });
  });

  it('shows zero days since capture when the device date is already tomorrow', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-09T02:30:00Z'));
    try {
      const client = new QueryClient();
      const html = renderToStaticMarkup(createElement(
        QueryClientProvider,
        { client },
        createElement(TaskDrawer, {
          task: { ...task, created_at: '2026-11-08T12:00:00Z' },
          categories: [],
          onClose: () => undefined,
          onChanged: () => undefined,
        }),
      ));

      expect(html).toContain('0d since capture');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('TaskDrawer reminder timezone', () => {
  it('formats an existing instant in the labeled account zone on a UTC device', () => {
    const client = new QueryClient();
    const html = renderToStaticMarkup(createElement(
      QueryClientProvider,
      { client },
      createElement(TaskDrawer, {
        task,
        categories: [],
        onClose: () => undefined,
        onChanged: () => undefined,
      }),
    ));
    const reminderInput = html.match(/<input[^>]*id="f-remindat"[^>]*>/)?.[0];

    expect(reminderInput).toContain('value="2026-11-07T21:30"');
    expect(html).toContain('remind_at · America/New_York');
  });

  it('keeps the same wall value when the account zone is UTC', () => {
    mocks.timezone = 'UTC';
    const client = new QueryClient();
    const html = renderToStaticMarkup(createElement(
      QueryClientProvider,
      { client },
      createElement(TaskDrawer, {
        task,
        categories: [],
        onClose: () => undefined,
        onChanged: () => undefined,
      }),
    ));
    const reminderInput = html.match(/<input[^>]*id="f-remindat"[^>]*>/)?.[0];

    expect(reminderInput).toContain('value="2026-11-08T02:30"');
  });
});
