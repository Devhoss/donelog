import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({
  complete: vi.fn(),
  defer: vi.fn(),
  enqueueOfflineOp: vi.fn(),
  current: true,
}));

vi.mock('../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/api')>()),
  api: {
    ...(await importOriginal<typeof import('../lib/api')>()).api,
    complete: mocks.complete,
    defer: mocks.defer,
  },
}));

vi.mock('../lib/offline', () => ({
  captureOfflineIdentity: () => ({ scope: 'https://old.example|id:7', generation: 1 }),
  isCurrentOfflineIdentity: () => mocks.current,
  enqueueOfflineOp: mocks.enqueueOfflineOp,
}));
vi.mock('../lib/user', () => ({ useUser: () => ({ timezone: 'America/New_York' }) }));

import { ApiError, AuthChangedError } from '../lib/api';
import { completeTaskMutation, deferTaskMutation } from './TaskRow';
import * as TaskRowModule from './TaskRow';
import type { Task } from '../lib/types';

const identity = { scope: 'https://old.example|id:7', generation: 1 };
const oldTask = { id: 9, title: 'Old account task', status: 'open' } as Task;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.current = true;
  mocks.enqueueOfflineOp.mockResolvedValue(1);
});

describe('task row account timezone', () => {
  it('defers to tomorrow in the account zone when UTC is on the next date', () => {
    expect(TaskRowModule.defaultDeferDate(new Date('2026-11-08T02:30:00Z'), 'America/New_York')).toBe('2026-11-08');
  });

  it('measures age from the account-zone capture date', () => {
    expect(TaskRowModule.daysOpen({
      ...oldTask,
      created_at: '2026-11-08T02:30:00Z',
    }, '2026-11-08', 'America/New_York')).toBe(1);
  });

  it('marks the account-zone date as today instead of comparing it with UTC', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-08T02:30:00Z'));
    try {
      const task: Task = {
        ...oldTask,
        due_at: '2026-11-07',
        due_time: '15:00',
        recurrence: 'none',
        reminder_enabled: false,
        notes: '',
        seq: 1,
        created_at: '2026-11-01T12:00:00Z',
        updated_at: '2026-11-01T12:00:00Z',
      };
      const html = renderToStaticMarkup(createElement(TaskRowModule.TaskRow, {
        task,
        onOpen: () => undefined,
        onComplete: () => undefined,
        onDefer: () => undefined,
      }));

      expect(html).toContain('class="soon">today</span>');
      expect(html).not.toContain('overdue');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('task transition identity isolation', () => {
  it('keeps one identity snapshot through completion rollback and settlement', async () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    client.setQueryData(['tasks', 'all'], [oldTask]);
    const mutation = completeTaskMutation(client);
    const variables = { id: oldTask.id, identity };

    const context = await mutation.onMutate!(variables);
    expect(client.getQueryData(['tasks', 'all'])).toEqual([]);
    mocks.current = false;
    mocks.complete.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(mutation.mutationFn!(variables)).rejects.toBeInstanceOf(AuthChangedError);
    mutation.onError!(new AuthChangedError(), variables, context);
    mutation.onSettled!(undefined, new AuthChangedError(), variables, context);

    expect(mocks.enqueueOfflineOp).not.toHaveBeenCalled();
    expect(client.getQueryData(['tasks', 'all'])).toEqual([]);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('rolls back and refetches a current completion error', async () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    client.setQueryData(['tasks', 'all'], [oldTask]);
    const mutation = completeTaskMutation(client);
    const variables = { id: oldTask.id, identity };
    const error = new ApiError(400, 'invalid transition');

    const context = await mutation.onMutate!(variables);
    mocks.complete.mockRejectedValue(error);
    await expect(mutation.mutationFn!(variables)).rejects.toBe(error);
    mutation.onError!(error, variables, context);
    mutation.onSettled!(undefined, error, variables, context);

    expect(client.getQueryData(['tasks', 'all'])).toEqual([oldTask]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['tasks'] });
    expect(mocks.enqueueOfflineOp).not.toHaveBeenCalled();
  });

  it('queues a current completion network failure', async () => {
    const client = new QueryClient();
    const mutation = completeTaskMutation(client);
    const variables = { id: oldTask.id, identity };
    mocks.complete.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(mutation.mutationFn!(variables)).resolves.toEqual({ offline: true });
    expect(mocks.enqueueOfflineOp).toHaveBeenCalledWith(
      { type: 'transition', action: 'complete', taskId: oldTask.id, payload: {} },
      expect.any(String),
    );
  });

  it('does not queue or refetch a stale defer failure', async () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    client.setQueryData(['tasks', 'all'], [oldTask]);
    const mutation = deferTaskMutation(client);
    const variables = { id: oldTask.id, until: '2026-11-25', timezone: 'UTC', identity };

    const context = await mutation.onMutate!(variables);
    mocks.current = false;
    mocks.defer.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(mutation.mutationFn!(variables)).rejects.toBeInstanceOf(AuthChangedError);
    mutation.onError!(new AuthChangedError(), variables, context);
    mutation.onSettled!(undefined, new AuthChangedError(), variables, context);

    expect(mocks.enqueueOfflineOp).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });
});
