import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({
  createTask: vi.fn(),
  enqueueOfflineOp: vi.fn(),
  current: true,
  timezone: 'America/New_York',
}));

vi.mock('../lib/api', () => ({ api: { createTask: mocks.createTask } }));
vi.mock('../lib/offline', () => ({
  captureOfflineIdentity: () => ({ scope: 'https://old.example|id:7', generation: 1 }),
  isCurrentOfflineIdentity: () => mocks.current,
  enqueueOfflineOp: mocks.enqueueOfflineOp,
}));
vi.mock('../lib/user', () => ({ useUser: () => ({ timezone: mocks.timezone }) }));

import { createCapturedTask, Capture } from './Capture';
import type { CreateTaskInput, Task } from '../lib/types';

const input: CreateTaskInput = { title: 'Old account task', client_op_id: 'op-1' };
const task = { id: 99, title: input.title, status: 'open' } as Task;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.current = true;
  mocks.timezone = 'America/New_York';
  mocks.enqueueOfflineOp.mockResolvedValue(1);
});

describe('capture account timezone', () => {
  it('initializes the manual time control from the account clock on a UTC device', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-08T02:30:00Z'));
    try {
      const client = new QueryClient();
      // The clock appears once there is a draft (the bar is a single line while empty).
      const html = renderToStaticMarkup(createElement(
        QueryClientProvider,
        { client },
        createElement(Capture, { categories: [], initialText: 'Draft' }),
      ));
      const timeInput = html.match(/<input[^>]*type="time"[^>]*>/)?.[0];

      expect(timeInput).toContain('value="21:30"');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('captured task identity isolation', () => {
  it('adds a successful task to the current account caches', async () => {
    const client = new QueryClient();
    mocks.createTask.mockResolvedValue({ task });

    await expect(createCapturedTask(input, 'op-1', client)).resolves.toEqual({ kind: 'saved' });

    expect(client.getQueryData(['tasks', 'all'])).toEqual([task]);
    expect(client.getQueryData(['tasks', 'today'])).toEqual([task]);
    expect(client.getQueryData(['tasks', 'open'])).toEqual([task]);
  });

  it('does not cache a successful response after the account changes', async () => {
    const client = new QueryClient();
    let finish!: (value: { task: Task }) => void;
    mocks.createTask.mockReturnValue(new Promise((resolve) => { finish = resolve; }));

    const pending = createCapturedTask(input, 'op-1', client);
    mocks.current = false;
    finish({ task });

    await expect(pending).resolves.toEqual({ kind: 'stale' });
    expect(client.getQueryData(['tasks', 'all'])).toBeUndefined();
  });

  it('queues a network failure only for the identity that started the capture', async () => {
    const client = new QueryClient();
    mocks.createTask.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(createCapturedTask(input, 'op-1', client)).resolves.toEqual({ kind: 'offline' });

    expect(mocks.enqueueOfflineOp).toHaveBeenCalledWith({ type: 'create-task', input }, 'op-1');
  });

  it('does not queue a stale network failure under the newer account', async () => {
    const client = new QueryClient();
    let fail!: (error: Error) => void;
    mocks.createTask.mockReturnValue(new Promise((_resolve, reject) => { fail = reject; }));

    const pending = createCapturedTask(input, 'op-1', client);
    mocks.current = false;
    fail(new TypeError('Failed to fetch'));

    await expect(pending).resolves.toEqual({ kind: 'stale' });
    expect(mocks.enqueueOfflineOp).not.toHaveBeenCalled();
  });

  it('returns client errors without queuing them', async () => {
    const client = new QueryClient();
    const error = Object.assign(new Error('invalid'), { status: 400, body: 'Invalid task' });
    mocks.createTask.mockRejectedValue(error);

    await expect(createCapturedTask(input, 'op-1', client)).resolves.toEqual({ kind: 'error', error });
    expect(mocks.enqueueOfflineOp).not.toHaveBeenCalled();
  });
});
