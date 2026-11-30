import { QueryClient, dehydrate, hydrate, type DehydratedState } from '@tanstack/react-query';
import { db, getLastSeq } from './db';

export const CACHE_KEY = 'tasks-cache';
export const BUSTER = 'donelog-v1';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 7 * 24 * 60 * 60_000,
        retry: 1,
        refetchOnWindowFocus: false,
      },
      mutations: { retry: 0 },
    },
  });
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

export async function persistCacheNow(client: QueryClient): Promise<void> {
  try {
    const state = dehydrate(client, { shouldDehydrateQuery: (q) => {
      const k = q.queryKey[0];
      return k === 'tasks' || k === 'categories' || k === 'activity' || k === 'settings';
    } });
    const seq = await getLastSeq();
    await db.queryCache.put({
      key: CACHE_KEY,
      state: JSON.stringify({ buster: BUSTER, seq, dehydrated: state }),
      updated_at: new Date().toISOString(),
    });
  } catch {
  }
}

export function schedulePersist(client: QueryClient): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void persistCacheNow(client);
  }, 800);
}

export async function restoreCache(client: QueryClient): Promise<number> {
  try {
    const row = await db.queryCache.get(CACHE_KEY);
    if (!row) return await getLastSeq();
    const payload = JSON.parse(row.state) as { buster?: string; seq?: number; dehydrated?: DehydratedState };
    if (payload.buster !== BUSTER || !payload.dehydrated) return await getLastSeq();
    hydrate(client, payload.dehydrated);
    return typeof payload.seq === 'number' ? payload.seq : await getLastSeq();
  } catch {
    try {
      return await getLastSeq();
    } catch {
      return 0;
    }
  }
}


export async function clearUserCache(client: QueryClient): Promise<void> {
  try {
    client.clear();
  } catch {
  }
  try {
    await db.queryCache.delete(CACHE_KEY);
  } catch {
  }
}
