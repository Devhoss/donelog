import { QueryClient, dehydrate } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SCOPE = 'https://server.example|id:7';
const state = vi.hoisted(() => ({
  scope: null as string | null,
  rows: [] as Array<{ key: string; state: string; updated_at: string }>,
  cursors: {} as Record<string, number>,
  legacyCursor: 0,
  cursorGate: null as Promise<number> | null,
  rowGate: null as Promise<{ key: string; state: string; updated_at: string } | undefined> | null,
}));

vi.mock('./offline', () => ({ currentOfflineScope: vi.fn(() => state.scope) }));
vi.mock('./db', () => ({
  scopedKey: (scope: string, key: string) => `${scope}:${key}`,
  db: {
    transaction: vi.fn(async (_mode: string, ...args: unknown[]) => {
      const operation = args.at(-1) as () => Promise<unknown>;
      return operation();
    }),
    meta: {
      put: vi.fn(async (row: { key: string; value: string }) => {
        const separator = row.key.lastIndexOf(':last_seen_seq');
        if (separator >= 0) state.cursors[row.key.slice(0, separator)] = Number(row.value);
      }),
    },
    queryCache: {
      put: vi.fn(async (row: { key: string; state: string; updated_at: string }) => {
        state.rows = state.rows.filter((existing) => existing.key !== row.key);
        state.rows.push(row);
      }),
      get: vi.fn(async (key: string) => {
        if (state.rowGate) return state.rowGate;
        return state.rows.find((row) => row.key === key);
      }),
    },
  },
  getLastSeq: vi.fn(async (scope?: string) => {
    if (state.cursorGate) return state.cursorGate;
    return scope === undefined ? state.legacyCursor : state.cursors[scope] ?? 0;
  }),
  setLastSeq: vi.fn(async (seq: number, scope: string) => {
    state.cursors[scope] = seq;
  }),
}));

import { BUSTER, CACHE_KEY, persistCacheNow, restoreCache, schedulePersist } from './query';
import { db, getLastSeq, setLastSeq } from './db';

function cacheRow(scope: string, title: string, seq = 4) {
  const source = new QueryClient();
  source.setQueryData(['tasks', 'all'], [{ id: 1, title }]);
  return {
    key: `${scope}:${CACHE_KEY}`,
    state: JSON.stringify({ buster: BUSTER, seq, dehydrated: dehydrate(source) }),
    updated_at: '2026-11-23T08:00:00.000Z',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.scope = SCOPE;
  state.rows = [];
  state.cursors = { [SCOPE]: 4 };
  state.legacyCursor = 99;
  state.cursorGate = null;
  state.rowGate = null;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('identity-scoped query cache', () => {
  it('persists the active identity under its own key and cursor', async () => {
    const client = new QueryClient();
    client.setQueryData(['tasks', 'all'], [{ id: 1, title: 'Alice task' }]);
    state.rows.push({ key: CACHE_KEY, state: 'legacy', updated_at: 'old' });

    await expect(persistCacheNow(client)).resolves.toBe(true);

    expect(db.queryCache.put).toHaveBeenCalledWith(expect.objectContaining({ key: `${SCOPE}:${CACHE_KEY}` }));
    expect(getLastSeq).toHaveBeenCalledWith(SCOPE);
    expect(JSON.parse(state.rows.find((row) => row.key === `${SCOPE}:${CACHE_KEY}`)!.state).seq).toBe(4);
    expect(state.rows.find((row) => row.key === CACHE_KEY)?.state).toBe('legacy');
  });

  it('does not persist without an active identity', async () => {
    state.scope = null;

    await expect(persistCacheNow(new QueryClient())).resolves.toBe(false);

    expect(db.queryCache.put).not.toHaveBeenCalled();
  });

  it('does not persist data after the identity changes while reading its cursor', async () => {
    let resolveCursor!: (seq: number) => void;
    state.cursorGate = new Promise<number>((resolve) => { resolveCursor = resolve; });
    const client = new QueryClient();
    client.setQueryData(['tasks', 'all'], [{ id: 1, title: 'Alice task' }]);

    const save = persistCacheNow(client);
    await vi.waitFor(() => expect(getLastSeq).toHaveBeenCalledWith(SCOPE));
    state.scope = 'https://server.example|id:8';
    resolveCursor(4);

    await expect(save).resolves.toBe(false);
    expect(db.queryCache.put).not.toHaveBeenCalled();
  });

  it('captures the query snapshot after its cursor so both describe the same state', async () => {
    let resolveCursor!: (seq: number) => void;
    state.cursorGate = new Promise<number>((resolve) => { resolveCursor = resolve; });
    const client = new QueryClient();
    client.setQueryData(['tasks', 'all'], [{ id: 1, title: 'Before cursor read' }]);

    const save = persistCacheNow(client);
    await vi.waitFor(() => expect(getLastSeq).toHaveBeenCalledWith(SCOPE));
    client.setQueryData(['tasks', 'all'], [{ id: 1, title: 'After cursor read' }]);
    resolveCursor(4);

    await expect(save).resolves.toBe(true);
    const row = state.rows.find((entry) => entry.key === `${SCOPE}:${CACHE_KEY}`)!;
    expect(JSON.parse(row.state).dehydrated.queries[0].state.data).toEqual([{ id: 1, title: 'After cursor read' }]);
    expect(JSON.parse(row.state).seq).toBe(4);
  });

  it('persists a sync delta and its cursor in one transaction', async () => {
    const query = await import('./query') as typeof import('./query') & { persistCacheAndSeq?: (client: QueryClient, scope: string, seq: number) => Promise<boolean> };
    expect(query.persistCacheAndSeq).toBeTypeOf('function');
    const client = new QueryClient();
    client.setQueryData(['tasks', 'all'], [{ id: 1, title: 'Durable delta' }]);

    await expect(query.persistCacheAndSeq!(client, SCOPE, 42)).resolves.toBe(true);

    expect(db.transaction).toHaveBeenCalledWith('rw', db.queryCache, db.meta, expect.any(Function));
    expect(db.meta.put).toHaveBeenCalledWith({ key: `${SCOPE}:last_seen_seq`, value: '42' });
    const row = state.rows.find((entry) => entry.key === `${SCOPE}:${CACHE_KEY}`)!;
    expect(JSON.parse(row.state).seq).toBe(42);
    expect(state.cursors[SCOPE]).toBe(42);
  });

  it('restores only the active identity cache and never the legacy global cache', async () => {
    const client = new QueryClient();
    state.rows = [
      { key: CACHE_KEY, state: 'not-json', updated_at: 'old' },
      cacheRow('https://server.example|id:8', 'Bob task'),
      cacheRow(SCOPE, 'Alice task'),
    ];

    await expect(restoreCache(client)).resolves.toBe(4);

    expect(db.queryCache.get).toHaveBeenCalledWith(`${SCOPE}:${CACHE_KEY}`);
    expect(client.getQueryData(['tasks', 'all'])).toEqual([{ id: 1, title: 'Alice task' }]);
  });

  it('does not restore cache without an active identity', async () => {
    state.scope = null;
    state.rows = [cacheRow(SCOPE, 'Alice task')];

    await expect(restoreCache(new QueryClient())).resolves.toBe(0);

    expect(db.queryCache.get).not.toHaveBeenCalled();
  });

  it('rewinds the cursor when the cache is missing or unusable', async () => {
    state.rows = [{ key: `${SCOPE}:${CACHE_KEY}`, state: 'not-json', updated_at: 'old' }];

    await expect(restoreCache(new QueryClient())).resolves.toBe(0);

    expect(setLastSeq).toHaveBeenCalledWith(0, SCOPE);
    expect(state.cursors[SCOPE]).toBe(0);
  });

  it('rewinds the cursor to the restored snapshot when the cursor is ahead', async () => {
    state.rows = [cacheRow(SCOPE, 'Alice task', 2)];
    state.cursors[SCOPE] = 4;
    const client = new QueryClient();

    await expect(restoreCache(client)).resolves.toBe(2);

    expect(setLastSeq).toHaveBeenCalledWith(2, SCOPE);
    expect(state.cursors[SCOPE]).toBe(2);
    expect(client.getQueryData(['tasks', 'all'])).toEqual([{ id: 1, title: 'Alice task' }]);
  });

  it('does not hydrate a delayed cache row after the identity changes', async () => {
    let resolveRow!: (row: { key: string; state: string; updated_at: string }) => void;
    state.rowGate = new Promise((resolve) => { resolveRow = resolve; });
    const client = new QueryClient();

    const restore = restoreCache(client);
    await vi.waitFor(() => expect(db.queryCache.get).toHaveBeenCalled());
    state.scope = 'https://server.example|id:8';
    resolveRow(cacheRow(SCOPE, 'Alice task'));

    await expect(restore).resolves.toBe(0);
    expect(client.getQueryData(['tasks', 'all'])).toBeUndefined();
  });

  it('captures the identity when a cache save is scheduled', async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    client.setQueryData(['tasks', 'all'], [{ id: 1, title: 'Alice task' }]);

    schedulePersist(client);
    state.scope = 'https://server.example|id:8';
    await vi.advanceTimersByTimeAsync(800);

    expect(db.queryCache.put).not.toHaveBeenCalled();
  });
});
