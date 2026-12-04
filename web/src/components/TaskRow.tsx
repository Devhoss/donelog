import { fmtClock, useTimeFormat } from '../lib/timefmt';
import { useRef, useState } from 'react';
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, ApiError, AuthChangedError } from '../lib/api';
import { captureOfflineIdentity, enqueueOfflineOp, isCurrentOfflineIdentity, type OfflineIdentitySnapshot } from '../lib/offline';
import { newClientOpId } from '../lib/parse';
import type { Task, Category } from '../lib/types';
import { useUser } from '../lib/user';
import { addDaysInZone, dateKeyInZone, DEFAULT_TIMEZONE, todayInZone } from '../lib/timezone';
import { IconBell, IconFlag, IconMore, IconRepeat } from './icons';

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

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Nov 25" for a YYYY-MM-DD key. */
export function shortDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return `${SHORT_MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** "Fri" for a YYYY-MM-DD key. */
export function shortDow(iso: string): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return '';
  return SHORT_DAYS[d.getUTCDay()];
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

// Swipe thresholds from the redesign: 96px right records, 70px left defers.
const RECORD_AT = 96;
const DEFER_AT = 70;
const SWIPE_MAX = 132;

export function TaskRow({ task, cat, onOpen, onComplete, onDefer, onMore }: {
  task: Task;
  cat?: Category;
  onOpen: () => void;
  onComplete: () => void;
  onDefer: (until: string) => void;
  onMore?: (event: { x: number; y: number }) => void;
}) {
  useTimeFormat();
  const { timezone } = useUser();
  const now = new Date();
  const today = todayInZone(now, timezone);
  const tomorrow = defaultDeferDate(now, timezone);
  const overdue = !!task.due_at && task.due_at < today && (task.status === 'open' || task.status === 'deferred');
  const soon = !!task.due_at && task.due_at === today;
  const dueTxt = task.due_at
    ? overdue
      ? `${shortDate(task.due_at)} owed`
      : soon
        ? 'today'
        : `${shortDow(task.due_at)} ${shortDate(task.due_at)}`
    : 'someday';
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  const axis = useRef<'none' | 'x' | 'y'>('none');

  const end = (commit: boolean) => {
    if (commit) {
      if (dx >= RECORD_AT) onComplete();
      else if (dx <= -DEFER_AT) onDefer(tomorrow);
    }
    start.current = null;
    axis.current = 'none';
    setDx(0);
  };

  return (
    <div className="row" style={{ ['--cc' as string]: catColor(cat) }}>
      <div className="row-swipe" aria-hidden="true">
        <span className="rec">record</span>
        <span className="def">defer</span>
      </div>
      <div
        className="row-card"
        role="button"
        tabIndex={0}
        data-status={task.status}
        style={{ transform: dx ? `translateX(${dx}px)` : undefined, transition: start.current ? 'none' : undefined }}
        onClick={onOpen}
        onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse') return;
          start.current = { x: e.clientX, y: e.clientY };
          axis.current = 'none';
        }}
        onPointerMove={(e) => {
          if (!start.current) return;
          const ddx = e.clientX - start.current.x;
          const ddy = e.clientY - start.current.y;
          if (axis.current === 'none') {
            if (Math.abs(ddx) < 6 && Math.abs(ddy) < 6) return;
            axis.current = Math.abs(ddx) > Math.abs(ddy) ? 'x' : 'y';
          }
          if (axis.current !== 'x') return;
          const damped = Math.sign(ddx) * Math.min(Math.abs(ddx) * 0.9, SWIPE_MAX);
          setDx(damped);
        }}
        onPointerUp={() => end(true)}
        onPointerCancel={() => end(false)}
        onPointerLeave={() => { if (start.current) end(false); }}
      >
        <button
          className="tick"
          aria-label={`Complete ${task.title}`}
          aria-pressed={false}
          onClick={(e) => { e.stopPropagation(); onComplete(); }}
        >
          <span className="ring">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7" />
            </svg>
          </span>
        </button>
        <div className="row-body">
          <div className="row-title">
            {task.priority === 'flag' && <span className="flag-ic" aria-label="flagged"><IconFlag /></span>}
            <span className="txt">{task.title}</span>
          </div>
          <div className="row-meta">
            {cat && (
              <>
                <span className="cdot" style={{ background: catColor(cat) }} />
                <span>{cat.name}</span>
                <span className="sep">·</span>
              </>
            )}
            <span className={overdue ? 'over' : soon ? 'soon' : ''}>{dueTxt}</span>
            {task.due_time && <><span className="sep">·</span><span className="time">{fmtClock(task.due_time)}</span></>}
            {task.status === 'deferred' && (
              <span className="defb">
                <i className="cdot" style={{ background: 'currentColor', margin: 0 }} />
                deferred{task.deferred_until ? <span className="d"> → {shortDate(task.deferred_until)}</span> : null}
              </span>
            )}
            {task.status === 'skipped' && <span className="defb">skipped</span>}
            {task.recurrence !== 'none' && <span className="rec2"><IconRepeat width={11} height={11} /> {task.recurrence}</span>}
            {task.reminder_enabled && <span className="bell" aria-label="reminder"><IconBell width={11} height={11} /></span>}
          </div>
        </div>
        <div className="row-acts">
          <button
            className="rec"
            aria-label={`Record ${task.title}`}
            onClick={(e) => { e.stopPropagation(); onComplete(); }}
          >record</button>
          <button
            aria-label={`Defer ${task.title} to tomorrow`}
            title="Defer to tomorrow"
            onClick={(e) => { e.stopPropagation(); onDefer(tomorrow); }}
          >defer →</button>
        </div>
        <button
          className="row-more"
          aria-label={`More actions for ${task.title}`}
          onClick={(e) => {
            e.stopPropagation();
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            onMore?.({ x: r.right, y: r.bottom });
          }}
        >
          <IconMore />
        </button>
      </div>
    </div>
  );
}
