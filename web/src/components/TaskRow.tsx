import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';
import { enqueueOutbox } from '../lib/db';
import { newClientOpId } from '../lib/parse';
import type { Task, Category } from '../lib/types';

export function catColor(cat: Category | undefined): string {
  return cat?.color ?? '#7E8896';
}

function tomorrow(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function daysOpen(task: Task, todayStr?: string): number {
  const today = todayStr ?? new Date().toISOString().slice(0, 10);
  const created = (task.created_at ?? '').slice(0, 10);
  if (!created) return 0;
  const a = new Date(today + 'T12:00:00').getTime();
  const b = new Date(created + 'T12:00:00').getTime();
  return Math.max(0, Math.round((a - b) / 864e5));
}

export function useCompleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      const opId = newClientOpId();
      try {
        return await api.complete(id, opId);
      } catch (err) {
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) throw err;
        await enqueueOutbox({ type: 'transition', action: 'complete', taskId: id, payload: {} }, opId);
        return { offline: true } as any;
      }
    },
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ['tasks'] });
      const prev: Record<string, any> = {};
      for (const v of ['today', 'all', 'done', 'open']) {
        prev[v] = qc.getQueryData(['tasks', v]);
      }
      for (const v of ['today', 'all', 'open']) {
        qc.setQueryData(['tasks', v], (old: any) => ((old as any[]) ?? []).filter((t: any) => t.id !== id));
      }
      return { prev };
    },
    onError: (_e, _id, ctx) => {
      if (ctx?.prev) {
        for (const v of ['today', 'all', 'done', 'open']) qc.setQueryData(['tasks', v], ctx.prev[v]);
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['tasks'] }),
  });
}

export function useDeferTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, until }: { id: number; until: string }) => {
      const opId = newClientOpId();
      try {
        return await api.defer(id, until || tomorrow(), opId);
      } catch (err) {
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) throw err;
        await enqueueOutbox({ type: 'transition', action: 'defer', taskId: id, payload: { deferred_until: until || tomorrow() } }, opId);
        return { offline: true } as any;
      }
    },
    onMutate: async ({ id, until }) => {
      await qc.cancelQueries({ queryKey: ['tasks'] });
      const prev: Record<string, any> = {};
      for (const v of ['today', 'all', 'done', 'open']) prev[v] = qc.getQueryData(['tasks', v]);
      for (const v of ['today', 'all', 'done', 'open']) {
        qc.setQueryData(['tasks', v], (old: any) =>
          ((old as any[]) ?? []).map((t: any) => (t.id === id ? { ...t, status: 'deferred', deferred_until: until } : t)),
        );
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) for (const v of ['today', 'all', 'done', 'open']) qc.setQueryData(['tasks', v], ctx.prev[v]);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['tasks'] }),
  });
}

export function TaskRow({ task, cat, onOpen, onComplete, onDefer }: {
  task: Task;
  cat?: Category;
  onOpen: () => void;
  onComplete: () => void;
  onDefer: (until: string) => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const overdue = !!task.due_at && task.due_at < today && (task.status === 'open' || task.status === 'deferred');
  const soon = !!task.due_at && task.due_at === today;
  const age = daysOpen(task, today);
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
        onClick={(e) => { e.stopPropagation(); onDefer(tomorrow()); }}
        title="Defer to tomorrow"
      >
        →
      </button>
    </div>
  );
}
