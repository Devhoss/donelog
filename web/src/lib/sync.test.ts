import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OutboxEntry } from './db';
import type { Task } from './types';

interface TestOutboxEntry extends OutboxEntry {}

const native = vi.hoisted(() => ({
  isNative: vi.fn(() => true),
  deviceLabel: vi.fn(() => 'Android app'),
  readStoredServerUrl: vi.fn(async () => null),
  readStoredToken: vi.fn(async () => null),
  writeStoredServerUrl: vi.fn(async () => {}),
  writeStoredToken: vi.fn(async (_token: string | null) => {}),
  writeStoredTokenWrite: vi.fn(async (_marker: string | null) => {}),
}));

const offline = vi.hoisted(() => ({
  scope: null as string | null,
  entries: [] as TestOutboxEntry[],
  cursors: {} as Record<string, number>,
  legacyCursor: 0,
}));

const cache = vi.hoisted(() => ({
  persistCacheAndSeq: vi.fn(async (_client: unknown, scope: string, seq: number) => {
    offline.cursors[scope] = seq;
    return true;
  }),
}));

vi.mock('./native', () => native);
vi.mock('./offline', () => ({ currentOfflineScope: vi.fn(() => offline.scope) }));
vi.mock('./events', () => ({ openEventStream: vi.fn(() => vi.fn()) }));
vi.mock('./query', () => ({ schedulePersist: vi.fn(), persistCacheAndSeq: cache.persistCacheAndSeq }));
vi.mock('./db', () => ({
  listOutbox: vi.fn(async (scope?: string) => scope === undefined
    ? [...offline.entries]
    : offline.entries.filter((entry) => entry.scope === scope)),
  removeOutbox: vi.fn(async (id: number, scope?: string) => {
    if (scope === undefined || offline.entries.find((entry) => entry.id === id)?.scope !== scope) return;
    offline.entries = offline.entries.filter((entry) => entry.id !== id);
  }),
  getLastSeq: vi.fn(async (scope?: string) => scope === undefined ? offline.legacyCursor : offline.cursors[scope] ?? 0),
  enqueueOutbox: vi.fn(async () => 1),
}));

import { api, authHeaders, setAuthToken, setUnauthorizedHandler, setWebAccountId } from './api';
import { applyDelta, replayOutbox, syncNow } from './sync';
import { persistCacheAndSeq, schedulePersist } from './query';
import { getLastSeq, listOutbox, removeOutbox } from './db';

const SCOPE = 'https://server.example|id:7';
const OTHER_SCOPE = 'https://server.example|id:8';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function queued(overrides: Partial<OutboxEntry> = {}): OutboxEntry {
  return {
    id: 1,
    scope: SCOPE,
    client_op_id: 'op-1',
    op: { type: 'create-task', input: { client_op_id: 'op-1', title: 'Queued while offline' } },
    created_at: '2026-11-23T08:00:00.000Z',
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.clearAllMocks();
  native.isNative.mockReturnValue(true);
  setAuthToken(null);
  setWebAccountId(null);
  setUnauthorizedHandler(null);
  offline.scope = SCOPE;
  offline.entries = [queued()];
  offline.cursors = {};
  offline.legacyCursor = 0;
  cache.persistCacheAndSeq.mockImplementation(async (_client, scope, seq) => {
    offline.cursors[scope] = seq;
    return true;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  setAuthToken(null);
  setWebAccountId(null);
  setUnauthorizedHandler(null);
});

describe('outbox replay after session revocation', () => {
  it('keeps queued work on 401 and replays it after the next native sign-in', async () => {
    const client = new QueryClient();
    const unauthorized = vi.fn();
    const authorizations: Array<string | undefined> = [];
    setAuthToken('revoked-token');
    setUnauthorizedHandler(unauthorized);
    vi.stubGlobal('fetch', vi.fn(async (href: string, init?: RequestInit) => {
      const path = String(href);
      const headers = new Headers(init?.headers);
      if (path.endsWith('api/login')) {
        authorizations.push(headers.get('Authorization') ?? undefined);
        return jsonResponse({ user: { id: 1, username: 'alice' }, token: 'fresh-token' });
      }
      if (path.endsWith('api/tasks')) {
        authorizations.push(headers.get('Authorization') ?? undefined);
        if (headers.get('Authorization') === 'Bearer revoked-token') {
          return jsonResponse({ error: 'unauthorized' }, 401);
        }
        return jsonResponse({ task: { id: 9, title: 'Queued while offline' } });
      }
      throw new Error(`unexpected request: ${path}`);
    }));

    await replayOutbox(client);

    expect(offline.entries).toHaveLength(1);
    expect(authHeaders()).toEqual({});
    expect(native.writeStoredToken).toHaveBeenCalledWith(null);
    await vi.waitFor(() => expect(unauthorized).toHaveBeenCalledTimes(1));

    await api.login('alice', 'new-password');
    expect(authHeaders()).toEqual({ Authorization: 'Bearer fresh-token' });

    await replayOutbox(client);

    expect(offline.entries).toEqual([]);
    expect(authorizations).toEqual(['Bearer revoked-token', undefined, 'Bearer fresh-token']);
    client.clear();
  });
});

describe('web outbox account verification', () => {
  it('verifies the cookie account before replaying the matching web scope', async () => {
    native.isNative.mockReturnValue(false);
    setWebAccountId(7);
    const requests: Array<{ path: string; account: string | null }> = [];
    vi.stubGlobal('fetch', vi.fn(async (href: string, init?: RequestInit) => {
      const path = String(href);
      requests.push({ path, account: new Headers(init?.headers).get('X-Donelog-Account-ID') });
      if (path.endsWith('api/me')) return jsonResponse({ user: { id: 7, username: 'alice' } });
      if (path.endsWith('api/tasks')) return jsonResponse({ task: { id: 9, title: 'Queued while offline' } });
      throw new Error(`unexpected request: ${path}`);
    }));

    await expect(replayOutbox(new QueryClient())).resolves.toBe(true);

    expect(requests).toEqual([
      { path: '/api/me', account: '7' },
      { path: '/api/tasks', account: '7' },
    ]);
    expect(offline.entries).toEqual([]);
  });

  it('preserves queued work when the cookie belongs to another account', async () => {
    native.isNative.mockReturnValue(false);
    setWebAccountId(7);
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ user: { id: 8, username: 'bob' } }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(replayOutbox(new QueryClient())).resolves.toBe(false);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/me');
    expect(offline.entries).toHaveLength(1);
    expect(removeOutbox).not.toHaveBeenCalled();
  });

  it('preserves queued work when the web session is revoked before replay', async () => {
    native.isNative.mockReturnValue(false);
    setWebAccountId(7);
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ error: 'unauthorized' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    await expect(replayOutbox(new QueryClient())).resolves.toBe(false);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/me');
    expect(offline.entries).toHaveLength(1);
    expect(removeOutbox).not.toHaveBeenCalled();
  });
});

describe('identity-scoped outbox replay', () => {
  it('replays only the active identity and leaves other and legacy work untouched', async () => {
    offline.entries = [
      queued(),
      queued({ id: 2, scope: 'https://server.example|id:8', client_op_id: 'other-op', op: { type: 'create-task', input: { title: 'Other account' } } }),
      queued({ id: 3, scope: undefined as unknown as string, client_op_id: 'legacy-op', op: { type: 'create-task', input: { title: 'Legacy work' } } }),
    ];
    const fetchMock = vi.fn(async () => jsonResponse({ task: { id: 9, title: 'Queued while offline' } }));
    vi.stubGlobal('fetch', fetchMock);

    await replayOutbox(new QueryClient());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(listOutbox).toHaveBeenCalledWith(SCOPE);
    expect(offline.entries.map((entry) => entry.id)).toEqual([2, 3]);
  });

  it('passes each transition its required arguments followed by the operation id', async () => {
    offline.entries = [
      queued({ id: 1, client_op_id: 'complete-op', op: { type: 'transition', action: 'complete', taskId: 11, payload: {} } }),
      queued({ id: 2, client_op_id: 'abandon-op', op: { type: 'transition', action: 'abandon', taskId: 12, payload: { reason: 'Not needed' } } }),
      queued({ id: 3, client_op_id: 'defer-op', op: { type: 'transition', action: 'defer', taskId: 13, payload: { deferred_until: '2026-11-24' } } }),
      queued({ id: 4, client_op_id: 'reopen-op', op: { type: 'transition', action: 'reopen', taskId: 14, payload: {} } }),
      queued({ id: 5, client_op_id: 'skip-op', op: { type: 'transition', action: 'skip', taskId: 15, payload: {} } }),
    ];
    const requests: Array<{ path: string; body: unknown }> = [];
    vi.stubGlobal('fetch', vi.fn(async (href: string, init?: RequestInit) => {
      requests.push({ path: String(href), body: JSON.parse(String(init?.body)) });
      return new Response(null, { status: 204 });
    }));

    await replayOutbox(new QueryClient());

    expect(requests).toEqual([
      { path: '/api/tasks/11/complete', body: { client_op_id: 'complete-op' } },
      { path: '/api/tasks/12/abandon', body: { reason: 'Not needed', client_op_id: 'abandon-op' } },
      { path: '/api/tasks/13/defer', body: { deferred_until: '2026-11-24', client_op_id: 'defer-op' } },
      { path: '/api/tasks/14/reopen', body: { client_op_id: 'reopen-op' } },
      { path: '/api/tasks/15/skip', body: { client_op_id: 'skip-op' } },
    ]);
    expect(offline.entries).toEqual([]);
  });

  it('preserves a rejected 4xx operation and continues later queued work', async () => {
    offline.entries = [
      queued(),
      queued({ id: 2, client_op_id: 'op-2', op: { type: 'create-task', input: { title: 'Later work' } } }),
    ];
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'invalid task' }, 400))
      .mockResolvedValueOnce(jsonResponse({ task: { id: 10, title: 'Later work' } }));
    vi.stubGlobal('fetch', fetchMock);

    await replayOutbox(new QueryClient());

    expect(offline.entries.map((entry) => entry.id)).toEqual([1]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(removeOutbox).not.toHaveBeenCalledWith(1, SCOPE);
  });

  it('replays reminder acknowledgements with the registered reminder instant', async () => {
    offline.entries = [queued({
      client_op_id: 'reminder-ack:11:1795564800',
      op: { type: 'reminder-ack', taskId: 11, remindAt: '2026-11-25T00:00:00Z', clientOpId: 'reminder-ack:11:1795564800' },
    })];
    const requests: Array<{ path: string; body: unknown }> = [];
    vi.stubGlobal('fetch', vi.fn(async (href: string, init?: RequestInit) => {
      requests.push({ path: String(href), body: JSON.parse(String(init?.body)) });
      return jsonResponse({ ok: true });
    }));

    await expect(replayOutbox(new QueryClient())).resolves.toBe(true);

    expect(requests).toEqual([{
      path: '/api/reminders/ack',
      body: { task_id: 11, remind_at: '2026-11-25T00:00:00Z', client_op_id: 'reminder-ack:11:1795564800' },
    }]);
    expect(offline.entries).toEqual([]);
  });

  it('does nothing without an active identity', async () => {
    offline.scope = null;
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(replayOutbox(new QueryClient())).resolves.toBe(false);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(offline.entries).toHaveLength(1);
  });

  it('keeps the in-flight operation when credentials change before the scope does', async () => {
    const response = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn(() => response.promise));

    const replay = replayOutbox(new QueryClient());
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    setAuthToken('account-b-token');
    response.resolve(jsonResponse({ task: { id: 9, title: 'Queued while offline' } }));

    await expect(replay).resolves.toBe(false);
    expect(offline.entries).toHaveLength(1);
    expect(removeOutbox).not.toHaveBeenCalled();
  });

  it('keeps the in-flight operation when the active identity changes', async () => {
    const response = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn(() => response.promise));

    const replay = replayOutbox(new QueryClient());
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    offline.scope = 'https://server.example|id:8';
    response.resolve(jsonResponse({ task: { id: 9, title: 'Queued while offline' } }));

    await expect(replay).resolves.toBe(false);
    expect(offline.entries).toHaveLength(1);
    expect(removeOutbox).not.toHaveBeenCalled();
  });
});

describe('identity-scoped sync coalescing', () => {
  it.each([
    {
      changed: 'scope',
      changeIdentity: () => { offline.scope = OTHER_SCOPE; },
    },
    {
      changed: 'auth generation',
      changeIdentity: () => setAuthToken('account-b-token'),
    },
  ])('starts a new sync when only the $changed changes during a delayed sync', async ({ changed, changeIdentity }) => {
    offline.entries = [];
    const oldResponse = deferred<Response>();
    const newResponse = deferred<Response>();
    const oldDelta = {
      since: 0,
      seq: 42,
      tasks: [{ id: 99, title: 'Old identity task', status: 'open' }],
      activity: [],
      categories: [],
    };
    const newDelta = {
      since: 0,
      seq: 8,
      tasks: [{ id: 8, title: 'New identity task', status: 'open' }],
      activity: [],
      categories: [],
    };
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => oldResponse.promise)
      .mockImplementationOnce(() => newResponse.promise);
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient();
    client.setQueryData(['tasks', 'all'], []);

    const oldSync = syncNow(client);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    changeIdentity();
    const newSync = syncNow(client);

    try {
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      expect(newSync).not.toBe(oldSync);

      newResponse.resolve(jsonResponse(newDelta));
      await newSync;

      expect(client.getQueryData(['tasks', 'all'])).toEqual(newDelta.tasks);
      expect(persistCacheAndSeq).toHaveBeenCalledTimes(1);
      expect(persistCacheAndSeq).toHaveBeenCalledWith(client, changed === 'scope' ? OTHER_SCOPE : SCOPE, 8);
      expect(Object.values(offline.cursors)).toEqual([8]);
      expect(offline.legacyCursor).toBe(0);
      expect(schedulePersist).toHaveBeenCalledTimes(1);

      oldResponse.resolve(jsonResponse(oldDelta));
      await oldSync;

      expect(client.getQueryData(['tasks', 'all'])).toEqual(newDelta.tasks);
      expect(persistCacheAndSeq).toHaveBeenCalledTimes(1);
      expect(schedulePersist).toHaveBeenCalledTimes(1);
      if (changed === 'scope') expect(offline.cursors[SCOPE]).toBeUndefined();
    } finally {
      oldResponse.resolve(jsonResponse(oldDelta));
      newResponse.resolve(jsonResponse(newDelta));
      await Promise.all([oldSync, newSync]);
      client.clear();
    }
  });

  it('keeps the newer identity run coalescible after the stale run finishes', async () => {
    offline.entries = [];
    offline.scope = SCOPE;
    const oldResponse = deferred<Response>();
    const newResponse = deferred<Response>();
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => oldResponse.promise)
      .mockImplementationOnce(() => newResponse.promise);
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient();

    const oldSync = syncNow(client);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    offline.scope = OTHER_SCOPE;
    const newSync = syncNow(client);
    let coalesced: Promise<void> | undefined;

    try {
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      oldResponse.resolve(jsonResponse({
        since: 0,
        seq: 42,
        tasks: [{ id: 99, title: 'Old identity task', status: 'open' }],
        activity: [],
        categories: [],
      }));
      await oldSync;

      coalesced = syncNow(client);
      expect(coalesced).toBe(newSync);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      newResponse.resolve(jsonResponse({
        since: 0,
        seq: 8,
        tasks: [{ id: 8, title: 'New identity task', status: 'open' }],
        activity: [],
        categories: [],
      }));
      await newSync;

      expect(persistCacheAndSeq).toHaveBeenCalledTimes(1);
      expect(persistCacheAndSeq).toHaveBeenCalledWith(client, OTHER_SCOPE, 8);
      expect(offline.cursors[SCOPE]).toBeUndefined();
    } finally {
      oldResponse.resolve(jsonResponse({ since: 0, seq: 42, tasks: [], activity: [], categories: [] }));
      newResponse.resolve(jsonResponse({ since: 0, seq: 8, tasks: [], activity: [], categories: [] }));
      await Promise.all([oldSync, newSync, ...(coalesced ? [coalesced] : [])]);
      client.clear();
    }
  });

  it('coalesces concurrent calls for the same scope and auth generation', async () => {
    offline.entries = [];
    const response = deferred<Response>();
    const fetchMock = vi.fn(() => response.promise);
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient();

    const first = syncNow(client);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const second = syncNow(client);

    try {
      expect(second).toBe(first);
    } finally {
      response.resolve(jsonResponse({ since: 0, seq: 3, tasks: [], activity: [], categories: [] }));
      await Promise.all([first, second]);
      client.clear();
    }

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(persistCacheAndSeq).toHaveBeenCalledTimes(1);
    expect(persistCacheAndSeq).toHaveBeenCalledWith(client, SCOPE, 3);
  });
});

describe('account-zone delta membership', () => {
  it('uses the cached account timezone when applying Today task deltas', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-09T02:30:00Z'));
    try {
      const client = new QueryClient();
      const task = { id: 1, title: 'UTC tomorrow', status: 'open', due_at: '2026-11-09' } as Task;
      client.setQueryData(['settings'], { timezone: 'America/New_York' });
      client.setQueryData(['tasks', 'today'], [task]);

      applyDelta(client, { tasks: [{ ...task, title: 'Updated' }], categories: [], activity: [] });

      expect(client.getQueryData(['tasks', 'today'])).toEqual([]);
      expect(client.getQueryData(['tasks', 'all'])).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('applies a timezone settings delta before computing Today membership', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-09T02:30:00Z'));
    try {
      const client = new QueryClient();
      const task = { id: 1, title: 'Account tomorrow', status: 'open', due_at: '2026-11-09' } as Task;
      client.setQueryData(['settings'], { timezone: 'UTC' });
      client.setQueryData(['tasks', 'today'], [task]);

      applyDelta(client, {
        tasks: [task],
        categories: [],
        activity: [],
        settings: { timezone: 'America/New_York' },
      });

      expect(client.getQueryData(['settings'])).toEqual(expect.objectContaining({ timezone: 'America/New_York' }));
      expect(client.getQueryData(['tasks', 'today'])).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('recomputes unchanged Today members when the account timezone changes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-09T02:30:00Z'));
    try {
      const client = new QueryClient();
      const utcToday = { id: 1, title: 'Account yesterday', status: 'open', due_at: '2026-11-08' };
      const utcTomorrow = { id: 2, title: 'Account today', status: 'open', due_at: '2026-11-09' };
      client.setQueryData(['settings'], { timezone: 'UTC' });
      client.setQueryData(['tasks', 'all'], [utcToday, utcTomorrow]);
      client.setQueryData(['tasks', 'today'], [utcToday, utcTomorrow]);

      applyDelta(client, {
        tasks: [],
        categories: [],
        activity: [],
        settings: { timezone: 'America/New_York' },
      });

      expect(client.getQueryData(['tasks', 'today'])).toEqual([utcToday]);
      expect(client.getQueryData(['tasks', 'all'])).toEqual([utcToday, utcTomorrow]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('identity-scoped sync cursors', () => {
  it('applies changed settings before advancing the cursor', async () => {
    offline.entries = [];
    const settings = {
      timezone: 'America/New_York',
      theme: 'paper',
      accent: 'cyan',
      digest_on: true,
      digest_time: '09:15',
      remind_default: true,
      phone_reminders: false,
      week_start: '1',
      default_category_id: 4,
      tg_bot: 'donelog_bot',
      tg_chat: '12345',
      tg_connected: true,
      seq: 42,
    };
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ since: 0, seq: 42, tasks: [], activity: [], categories: [], settings })));
    const client = new QueryClient();
    client.setQueryData(['settings'], { theme: 'near-black', accent: 'white' });

    await syncNow(client);

    expect(client.getQueryData(['settings'])).toEqual(expect.objectContaining({
      timezone: 'America/New_York',
      theme: 'paper',
      accent: 'cyan',
      digest_on: true,
      digest_time: '09:15',
      remind_default: true,
      phone_reminders: false,
      week_start: 1,
      default_category_id: 4,
      tg_bot: 'donelog_bot',
      tg_chat: '12345',
      tg_connected: true,
      seq: 42,
    }));
    expect(offline.cursors[SCOPE]).toBe(42);
  });

  it('keeps the cursor unchanged when the delta cache cannot be persisted', async () => {
    offline.entries = [];
    offline.cursors[SCOPE] = 4;
    cache.persistCacheAndSeq.mockResolvedValueOnce(false);
    const delta = {
      since: 4,
      seq: 42,
      tasks: [{ id: 99, title: 'Must be fetched again after a crash', status: 'open' }],
      activity: [],
      categories: [],
    };
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(delta)));
    const client = new QueryClient();
    client.setQueryData(['tasks', 'all'], []);

    await syncNow(client);

    expect(persistCacheAndSeq).toHaveBeenCalledWith(client, SCOPE, 42);
    expect(offline.cursors[SCOPE]).toBe(4);
    expect(schedulePersist).toHaveBeenCalledWith(client);
  });

  it('reads and advances only the active identity cursor', async () => {
    offline.entries = [];
    offline.cursors[SCOPE] = 11;
    const fetchMock = vi.fn(async (_href: string) => jsonResponse({ since: 11, seq: 42, tasks: [], activity: [], categories: [] }));
    vi.stubGlobal('fetch', fetchMock);

    const client = new QueryClient();
    await syncNow(client);

    expect(String(fetchMock.mock.calls[0][0])).toContain('changes?since=11');
    expect(getLastSeq).toHaveBeenCalledWith(SCOPE);
    expect(persistCacheAndSeq).toHaveBeenCalledWith(client, SCOPE, 42);
    expect(offline.cursors[SCOPE]).toBe(42);
    expect(offline.legacyCursor).toBe(0);
  });

  it('does not apply a delayed delta or advance its cursor after credentials change', async () => {
    offline.entries = [];
    const response = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn(() => response.promise));
    const client = new QueryClient();
    client.setQueryData(['tasks', 'all'], []);

    const sync = syncNow(client);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    setAuthToken('account-b-token');
    response.resolve(jsonResponse({
      since: 0,
      seq: 42,
      tasks: [{ id: 99, title: 'Old identity task', status: 'open' }],
      activity: [],
      categories: [],
    }));

    await sync;

    expect(client.getQueryData(['tasks', 'all'])).toEqual([]);
    expect(persistCacheAndSeq).not.toHaveBeenCalled();
    expect(schedulePersist).not.toHaveBeenCalled();
  });

  it('does not apply a delayed delta or advance its cursor after an identity change', async () => {
    offline.entries = [];
    const response = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn(() => response.promise));
    const client = new QueryClient();
    client.setQueryData(['tasks', 'all'], []);

    const sync = syncNow(client);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    offline.scope = 'https://server.example|id:8';
    response.resolve(jsonResponse({
      since: 0,
      seq: 42,
      tasks: [{ id: 99, title: 'Old identity task', status: 'open' }],
      activity: [],
      categories: [],
    }));

    await sync;

    expect(client.getQueryData(['tasks', 'all'])).toEqual([]);
    expect(persistCacheAndSeq).not.toHaveBeenCalled();
    expect(schedulePersist).not.toHaveBeenCalled();
  });
});
