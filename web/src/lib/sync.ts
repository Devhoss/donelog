import type { QueryClient } from '@tanstack/react-query';
import { api, eventsUrl, ApiError } from './api';
import { getLastSeq, listOutbox, removeOutbox, setLastSeq, enqueueOutbox } from './db';
import type { Task, TaskView } from './types';
import { schedulePersist } from './query';

export const lastSynced = { at: null as string | null, listeners: new Set<() => void>() };

export function markSynced(): void {
  lastSynced.at = new Date().toISOString();
  lastSynced.listeners.forEach((fn) => fn());
}

function todayStr(): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const d = new Date();
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function belongs(status: Task['status'], dueAt: string | undefined, view: TaskView): boolean {
  if (view === 'all') return true;
  if (view === 'done') return status === 'done';
  if (view === 'open') return status === 'open';
  if (view === 'today') return (status === 'open' || status === 'deferred') && !!dueAt && dueAt <= todayStr();
  return false;
}

export function applyDelta(client: QueryClient, delta: { tasks: Task[]; categories: any[]; activity: any[] }): void {
  const tasks = delta.tasks ?? [];
  if (tasks.length) {
    const views: TaskView[] = ['today', 'all', 'done', 'open'];
    for (const view of views) {
      const key = ['tasks', view];
      const old = client.getQueryData<Task[]>(key);
      if (!old) continue;
      let next = [...old];
      for (const t of tasks) {
        const ix = next.findIndex((x) => x.id === t.id);
        if (belongs(t.status, t.due_at ?? undefined, view)) {
          if (ix >= 0) next[ix] = t;
          else next.push(t);
        } else if (ix >= 0) {
          next.splice(ix, 1);
        }
      }
      client.setQueryData(key, next);
    }
  }
  if ((delta.categories ?? []).length) {
    client.setQueryData(['categories'], (old: any) => {
      const cats = (old as any[]) ?? [];
      const map = new Map(cats.map((c: any) => [c.id, c]));
      for (const c of delta.categories) map.set(c.id, c);
      return [...map.values()];
    });
  }
  if ((delta.activity ?? []).length) {
    client.setQueryData(['activity'], (old: any) => {
      const arr = (old as any[]) ?? [];
      const ids = new Set(arr.map((a: any) => a.id));
      const fresh = delta.activity.filter((a: any) => !ids.has(a.id));
      return [...arr, ...fresh].sort((a: any, b: any) => a.seq - b.seq);
    });
  }
}

export async function replayOutbox(client: QueryClient): Promise<void> {
  const entries = await listOutbox();
  for (const e of entries) {
    try {
      const op = e.op as any;
      if (op.type === 'create-task') {
        await api.createTask(op.input as any);
      } else if (op.type === 'transition') {
        const fn = { complete: api.complete, abandon: api.abandon, defer: api.defer, reopen: api.reopen, skip: api.skip } as any;
        await fn[op.action](op.taskId, op.payload?.reason ?? op.payload?.deferred_until ?? undefined, e.client_op_id);
      } else if (op.type === 'patch') {
        await api.updateTask(op.taskId, op.payload as any);
      }
      await removeOutbox(e.id!);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) return;
        if (err.status >= 400 && err.status < 500) {
          await removeOutbox(e.id!);
          continue;
        }
      }
      return;
    }
    void client;
  }
  markSynced();
}

let syncing: Promise<void> | null = null;

export function syncNow(client: QueryClient): Promise<void> {
  if (syncing) return syncing;
  syncing = (async () => {
    try {
      await replayOutbox(client);
    } catch {
      return;
    }
    try {
      const since = await getLastSeq();
      const delta = await api.getChanges(since);
      applyDelta(client, delta);
      if (delta.seq) await setLastSeq(delta.seq);
      markSynced();
      schedulePersist(client);
      void client.invalidateQueries({ queryKey: ['activity'] });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
    }
  })().finally(() => {
    syncing = null;
  });
  return syncing;
}

export function startSync(client: QueryClient): () => void {
  const es = new EventSource(eventsUrl(), { withCredentials: true });
  const onChanged = () => {
    void syncNow(client);
  };
  es.addEventListener('tasks_changed', onChanged);
  es.onmessage = onChanged;
  es.onerror = () => {
  };

  const onVisible = () => {
    if (document.visibilityState === 'visible') void syncNow(client);
  };
  const onOnline = () => {
    void syncNow(client);
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);

  const unsub = client.getQueryCache().subscribe(() => schedulePersist(client));

  void syncNow(client);

  return () => {
    es.close();
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onOnline);
    unsub();
  };
}

export function enqueueAndReplay(op: any, clientOpId: string): Promise<number> {
  return enqueueOutbox(op, clientOpId);
}
