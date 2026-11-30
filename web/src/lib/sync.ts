import type { QueryClient } from '@tanstack/react-query';
import { api, ApiError, captureAuth, isAuthCurrent } from './api';
import { openEventStream } from './events';
import { getLastSeq, listOutbox, removeOutbox } from './db';
import { currentOfflineScope } from './offline';
import type { Task, TaskView } from './types';
import { persistCacheAndSeq, schedulePersist } from './query';
import { normalizeSettings, type LiveSettings } from './settings-api';
import { resolveTimezone, todayInZone } from './timezone';

export const lastSynced = { at: null as string | null, listeners: new Set<() => void>() };

export function markSynced(): void {
  lastSynced.at = new Date().toISOString();
  lastSynced.listeners.forEach((fn) => fn());
}

function belongs(status: Task['status'], dueAt: string | undefined, view: TaskView, today: string): boolean {
  if (view === 'all') return true;
  if (view === 'done') return status === 'done';
  if (view === 'open') return status === 'open';
  if (view === 'today') return (status === 'open' || status === 'deferred') && !!dueAt && dueAt <= today;
  return false;
}

export function applyDelta(client: QueryClient, delta: { tasks: Task[]; categories: any[]; activity: any[]; settings?: unknown }): void {
  const settings = delta.settings != null ? normalizeSettings(delta.settings) : client.getQueryData<LiveSettings>(['settings']);
  if (delta.settings != null) client.setQueryData(['settings'], settings);
  const today = todayInZone(new Date(), resolveTimezone(settings?.timezone));
  const tasks = delta.tasks ?? [];
  const views: TaskView[] = ['all', 'done', 'open', 'today'];
  for (const view of views) {
    const key = ['tasks', view];
    const old = client.getQueryData<Task[]>(key);
    if (!old) continue;
    const source = view === 'today' ? client.getQueryData<Task[]>(['tasks', 'all']) ?? old : old;
    let next = view === 'today' ? source.filter((task) => belongs(task.status, task.due_at ?? undefined, view, today)) : [...source];
    for (const t of tasks) {
      const ix = next.findIndex((x) => x.id === t.id);
      if (belongs(t.status, t.due_at ?? undefined, view, today)) {
        if (ix >= 0) next[ix] = t;
        else next.push(t);
      } else if (ix >= 0) {
        next.splice(ix, 1);
      }
    }
    client.setQueryData(key, next);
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

export async function replayOutbox(client: QueryClient): Promise<boolean> {
  const scope = currentOfflineScope();
  if (!scope) return false;
  const auth = captureAuth();
  const isCurrent = () => currentOfflineScope() === scope && isAuthCurrent(auth);
  if (!auth.native) {
    const separator = scope.lastIndexOf('|id:');
    const account = separator >= 0 ? Number(scope.slice(separator + 4)) : 0;
    if (!Number.isSafeInteger(account) || account <= 0 || account !== auth.webAccountId) return false;
    try {
      const me = await api.getMe();
      if (!isCurrent() || Number(me.user?.id) !== account) return false;
    } catch {
      return false;
    }
  }
  const entries = await listOutbox(scope);
  if (!isCurrent()) return false;
  for (const e of entries) {
    if (!isCurrent()) return false;
    try {
      const op = e.op;
      if (op.type === 'create-task') {
        await api.createTask(op.input as any);
      } else if (op.type === 'transition') {
        if (op.action === 'complete') await api.complete(op.taskId, e.client_op_id);
        else if (op.action === 'abandon') await api.abandon(op.taskId, op.payload.reason as string, e.client_op_id);
        else if (op.action === 'defer') await api.defer(op.taskId, op.payload.deferred_until as string, e.client_op_id);
        else if (op.action === 'reopen') await api.reopen(op.taskId, e.client_op_id);
        else if (op.action === 'skip') await api.skip(op.taskId, e.client_op_id);
        else return false;
      } else if (op.type === 'patch') {
        await api.updateTask(op.taskId, op.payload as any);
      } else if (op.type === 'reminder-ack') {
        await api.ackReminder(op.taskId, op.remindAt, e.client_op_id);
      } else {
        return false;
      }
      if (!isCurrent()) return false;
      await removeOutbox(e.id!, scope);
      if (!isCurrent()) return false;
    } catch (err) {
      if (!isCurrent()) return false;
      if (err instanceof ApiError) {
        if (err.status === 401) return false;
        if (err.status >= 400 && err.status < 500) continue;
      }
      return false;
    }
  }
  void client;
  markSynced();
  return true;
}

let syncing: { scope: string | null; generation: number; promise: Promise<void> } | null = null;

export function syncNow(client: QueryClient): Promise<void> {
  const scope = currentOfflineScope();
  const generation = captureAuth().generation;
  const isCurrent = () => currentOfflineScope() === scope && captureAuth().generation === generation;
  if (syncing?.scope === scope && syncing.generation === generation) return syncing.promise;

  let promise!: Promise<void>;
  promise = (async () => {
    try {
      if (!scope || !isCurrent()) return;
      if (!(await replayOutbox(client)) || !isCurrent()) return;
      const since = await getLastSeq(scope);
      if (!isCurrent()) return;
      const delta = await api.getChanges(since);
      if (!isCurrent()) return;
      applyDelta(client, delta);
      if (delta.seq && !(await persistCacheAndSeq(client, scope, delta.seq))) {
        if (!isCurrent()) return;
        schedulePersist(client);
        return;
      }
      if (!isCurrent()) return;
      markSynced();
      schedulePersist(client);
      void client.invalidateQueries({ queryKey: ['activity'] });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
    }
  })().finally(() => {
    if (syncing?.promise === promise) syncing = null;
  });
  syncing = { scope, generation, promise };
  return promise;
}

export function startSync(client: QueryClient): () => void {
  const onChanged = () => {
    void syncNow(client);
  };
  const stopEvents = openEventStream(onChanged);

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
    stopEvents();
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onOnline);
    unsub();
  };
}
