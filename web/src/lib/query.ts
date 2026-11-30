import { QueryClient, dehydrate, hydrate, type DehydratedState } from '@tanstack/react-query';
import { db, getLastSeq, scopedKey, setLastSeq } from './db';
import { currentOfflineScope } from './offline';

export const CACHE_KEY = 'tasks-cache';
export const BUSTER = 'donelog-v2';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 7 * 24 * 60 * 60 * 1000,
        retry: 1,
        refetchOnWindowFocus: false,
      },
      mutations: { retry: 0 },
    },
  });
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saveScope: string | null = null;

function cacheSnapshot(client: QueryClient): DehydratedState {
  return dehydrate(client, { shouldDehydrateQuery: (q) => {
    const k = q.queryKey[0];
    return k === 'tasks' || k === 'categories' || k === 'activity' || k === 'settings';
  } });
}

export async function persistCacheNow(client: QueryClient, scope = currentOfflineScope()): Promise<boolean> {
  if (!scope || currentOfflineScope() !== scope) return false;
  try {
    return await db.transaction('rw', db.queryCache, db.meta, async () => {
      const seq = await getLastSeq(scope);
      if (currentOfflineScope() !== scope) return false;
      const state = cacheSnapshot(client);
      if (currentOfflineScope() !== scope) return false;
      await db.queryCache.put({
        key: scopedKey(scope, CACHE_KEY),
        state: JSON.stringify({ buster: BUSTER, seq, dehydrated: state }),
        updated_at: new Date().toISOString(),
      });
      return currentOfflineScope() === scope;
    });
  } catch {
    return false;
  }
}

export async function persistCacheAndSeq(client: QueryClient, scope: string, seq: number): Promise<boolean> {
  if (!scope || currentOfflineScope() !== scope) return false;
  try {
    return await db.transaction('rw', db.queryCache, db.meta, async () => {
      if (currentOfflineScope() !== scope) return false;
      const state = cacheSnapshot(client);
      if (currentOfflineScope() !== scope) return false;
      await db.queryCache.put({
        key: scopedKey(scope, CACHE_KEY),
        state: JSON.stringify({ buster: BUSTER, seq, dehydrated: state }),
        updated_at: new Date().toISOString(),
      });
      await db.meta.put({ key: scopedKey(scope, 'last_seen_seq'), value: String(seq) });
      return currentOfflineScope() === scope;
    });
  } catch {
    return false;
  }
}

export function schedulePersist(client: QueryClient): void {
  const scope = currentOfflineScope();
  if (!scope) return;
  if (saveTimer) {
    if (saveScope === scope) return;
    clearTimeout(saveTimer);
  }
  saveScope = scope;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveScope = null;
    void persistCacheNow(client, scope);
  }, 800);
}

async function rewindCursor(scope: string): Promise<number> {
  if (currentOfflineScope() !== scope) return 0;
  try {
    await setLastSeq(0, scope);
  } catch {
    return 0;
  }
  return 0;
}

export async function restoreCache(client: QueryClient): Promise<number> {
  const scope = currentOfflineScope();
  if (!scope) return 0;
  try {
    const row = await db.queryCache.get(scopedKey(scope, CACHE_KEY));
    if (currentOfflineScope() !== scope) return 0;
    if (!row) return rewindCursor(scope);
    const payload = JSON.parse(row.state) as { buster?: string; seq?: number; dehydrated?: DehydratedState };
    if (payload.buster !== BUSTER || !payload.dehydrated || !Number.isSafeInteger(payload.seq) || (payload.seq ?? -1) < 0) return rewindCursor(scope);
    const cursor = await getLastSeq(scope);
    if (currentOfflineScope() !== scope) return 0;
    const seq = Math.min(cursor, payload.seq!);
    if (cursor > seq) await setLastSeq(seq, scope);
    if (currentOfflineScope() !== scope) return 0;
    hydrate(client, payload.dehydrated);
    return seq;
  } catch {
    return rewindCursor(scope);
  }
}
