import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, ApiError, AuthChangedError } from '../lib/api';
import { captureOfflineIdentity, enqueueOfflineOp, isCurrentOfflineIdentity, type OfflineIdentitySnapshot } from '../lib/offline';
import { newClientOpId } from '../lib/parse';
import type { Task, Category } from '../lib/types';
import { useUser } from '../lib/user';
import { addDaysInZone, dateKeyInZone, DEFAULT_TIMEZONE, todayInZone } from '../lib/timezone';

const TASK_VIEWS = ['today', 'all', 'done', 'open'] as const;
type TaskView = typeof TASK_VIEWS[number];
type TaskCache = Partial<Record<TaskView, Task[] | undefined>>;
interface TransitionContext {
  identity: OfflineIdentitySnapshot | null;
  prev: TaskCache;
}

function ensureTransitionIdentity(identity: OfflineIdentitySnapshot | null): asserts identity is OfflineIdentitySnapshot {
  if (!identity || !isCurrentOfflineIdentity(identity)) throw new AuthChangedError();
}

export function catColor(cat: Category | undefined): string {
  return cat?.color ?? '#7E8896';
}

export function defaultDeferDate(now: Date, timezone: string): string {
  return addDaysInZone(todayInZone(now, timezone), 1);
}

export function daysOpen(task: Task, todayStr?: string, timezone: string = DEFAULT_TIMEZONE): number {
  const today = todayStr ?? todayInZone(new Date(), timezone);
  const created = dateKeyInZone(task.created_at ?? '', timezone);
  if (!created) return 0;
  const a = Date.parse(`${today}T00:00:00.000Z`);
  const b = Date.parse(`${created}T00:00:00.000Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((a - b) / 864e5));
}

interface CompleteVariables {
  id: number;
  identity: OfflineIdentitySnapshot | null;
}

export function completeTaskMutation(qc: QueryClient) {
  return {
    mutationFn: async ({ id, identity }: CompleteVariables) => {
      ensureTransitionIdentity(identity);
      const opId = newClientOpId();
      try {
        const result = await api.complete(id, opId);
        ensureTransitionIdentity(identity);
        return result;
      } catch (err) {
        ensureTransitionIdentity(identity);
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) throw err;
        await enqueueOfflineOp({ type: 'transition', action: 'complete', taskId: id, payload: {} }, opId);
        ensureTransitionIdentity(identity);
        return { offline: true };
      }
    },
    onMutate: async ({ id, identity }: CompleteVariables): Promise<TransitionContext> => {
      if (!identity || !isCurrentOfflineIdentity(identity)) return { identity, prev: {} };
      await qc.cancelQueries({ queryKey: ['tasks'] });
      if (!isCurrentOfflineIdentity(identity)) return { identity, prev: {} };
      const prev: TaskCache = {};
      for (const view of TASK_VIEWS) prev[view] = qc.getQueryData<Task[]>(['tasks', view]);
      for (const view of ['today', 'all', 'open'] as const) {
        qc.setQueryData<Task[]>(['tasks', view], (old) => (old ?? []).filter((task) => task.id !== id));
      }
      return { identity, prev };
    },
    onError: (_error: unknown, _variables: CompleteVariables, context?: TransitionContext) => {
      if (!context?.identity || !isCurrentOfflineIdentity(context.identity)) return;
      for (const view of TASK_VIEWS) qc.setQueryData(['tasks', view], context.prev[view]);
    },
    onSettled: (_data: unknown, _error: unknown, _variables: CompleteVariables, context?: TransitionContext) => {
      if (!context?.identity || !isCurrentOfflineIdentity(context.identity)) return;
      return qc.invalidateQueries({ queryKey: ['tasks'] });
    },
  };
}

export function useCompleteTask() {
  const qc = useQueryClient();
  const mutation = useMutation(completeTaskMutation(qc));
  return {
    ...mutation,
    mutate: (id: number, options?: Parameters<typeof mutation.mutate>[1]) =>
      mutation.mutate({ id, identity: captureOfflineIdentity() }, options),
    mutateAsync: (id: number, options?: Parameters<typeof mutation.mutateAsync>[1]) =>
      mutation.mutateAsync({ id, identity: captureOfflineIdentity() }, options),
  };
}

interface DeferVariables {
  id: number;
  until: string;
  timezone: string;
  identity: OfflineIdentitySnapshot | null;
}

export function deferTaskMutation(qc: QueryClient) {
  return {
    mutationFn: async ({ id, until, timezone, identity }: DeferVariables) => {
      ensureTransitionIdentity(identity);
      const opId = newClientOpId();
      const deferredUntil = until || defaultDeferDate(new Date(), timezone);
      try {
        const result = await api.defer(id, deferredUntil, opId);
        ensureTransitionIdentity(identity);
        return result;
      } catch (err) {
        ensureTransitionIdentity(identity);
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) throw err;
        await enqueueOfflineOp({ type: 'transition', action: 'defer', taskId: id, payload: { deferred_until: deferredUntil } }, opId);
        ensureTransitionIdentity(identity);
        return { offline: true };
      }
    },
    onMutate: async ({ id, until, identity }: DeferVariables): Promise<TransitionContext> => {
      if (!identity || !isCurrentOfflineIdentity(identity)) return { identity, prev: {} };
      await qc.cancelQueries({ queryKey: ['tasks'] });
      if (!isCurrentOfflineIdentity(identity)) return { identity, prev: {} };
      const prev: TaskCache = {};
      for (const view of TASK_VIEWS) prev[view] = qc.getQueryData<Task[]>(['tasks', view]);
      for (const view of TASK_VIEWS) {
        qc.setQueryData<Task[]>(['tasks', view], (old) =>
          (old ?? []).map((task) => (task.id === id ? { ...task, status: 'deferred', deferred_until: until } : task)),
        );
      }
      return { identity, prev };
    },
    onError: (_error: unknown, _variables: DeferVariables, context?: TransitionContext) => {
      if (!context?.identity || !isCurrentOfflineIdentity(context.identity)) return;
      for (const view of TASK_VIEWS) qc.setQueryData(['tasks', view], context.prev[view]);
    },
    onSettled: (_data: unknown, _error: unknown, _variables: DeferVariables, context?: TransitionContext) => {
      if (!context?.identity || !isCurrentOfflineIdentity(context.identity)) return;
      return qc.invalidateQueries({ queryKey: ['tasks'] });
    },
  };
}

export function useDeferTask() {
  const qc = useQueryClient();
  const { timezone } = useUser();
  const mutation = useMutation(deferTaskMutation(qc));
  return {
    ...mutation,
    mutate: ({ id, until }: { id: number; until: string }, options?: Parameters<typeof mutation.mutate>[1]) =>
      mutation.mutate({ id, until, timezone, identity: captureOfflineIdentity() }, options),
    mutateAsync: ({ id, until }: { id: number; until: string }, options?: Parameters<typeof mutation.mutateAsync>[1]) =>
      mutation.mutateAsync({ id, until, timezone, identity: captureOfflineIdentity() }, options),
  };
}

export function TaskRow({ task, cat, onOpen, onComplete, onDefer }: {
  task: Task;
  cat?: Category;
  onOpen: () => void;
  onComplete: () => void;
  onDefer: (until: string) => void;
}) {
  const { timezone } = useUser();
  const now = new Date();
  const today = todayInZone(now, timezone);
  const tomorrow = defaultDeferDate(now, timezone);
  const overdue = !!task.due_at && task.due_at < today && (task.status === 'open' || task.status === 'deferred');
  const soon = !!task.due_at && task.due_at === today;
  const age = daysOpen(task, today, timezone);
  const dueTxt = task.due_at
    ? overdue
      ? `${task.due_at}${task.due_time ? ' ' + task.due_time : ''} · overdue`
      : soon
        ? 'today'
        : task.due_at
    : 'no date';
  const notesFirstLine = task.notes ? task.notes.split('\n')[0].trim() : '';
  return (
    <div className="row" onClick={onOpen} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}>
      <button
        className="tick"
        aria-label={`Complete ${task.title}`}
        onClick={(e) => { e.stopPropagation(); onComplete(); }}
      >
        <span className="tick-circle">✓</span>
      </button>
      <div className="body">
        <div className="t-line">
          {task.priority === 'flag' && <span className="t-flag" aria-label="flagged">⚑</span>}
          <span className="t-title">{task.title}</span>
          {task.due_time && !overdue && <span className="t-time mono">{task.due_time}</span>}
          {task.reminder_enabled && <span className="remind-dot" aria-label="reminder">● remind</span>}
        </div>
        <div className="t-sub">
          {cat && (
            <span className="t-cat">
              <span className="cat-dot" style={{ background: catColor(cat) }} />
              <span className="cat-name">{cat.name}</span>
            </span>
          )}
          <span className={overdue ? 'overdue' : soon ? 'soon' : ''}>{dueTxt}</span>
          <span className="t-age">{age}d open</span>
          {task.deferred_until && <span>deferred → {task.deferred_until}</span>}
          {task.recurrence !== 'none' && <span className="badge rec">{task.recurrence}</span>}
          {task.status === 'deferred' && <span className="badge def">deferred</span>}
          {task.status === 'skipped' && <span className="badge sk">skipped</span>}
        </div>
        {notesFirstLine && <div className="t-note-preview">{notesFirstLine}</div>}
      </div>
      <span className="t-age mono" title="Days since capture">{age}d</span>
      <button
        className="defer-btn"
        aria-label={`Defer ${task.title} to tomorrow`}
        onClick={(e) => { e.stopPropagation(); onDefer(tomorrow); }}
        title="Defer to tomorrow"
      >
        →
      </button>
    </div>
  );
}
