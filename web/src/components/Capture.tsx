import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { captureOfflineIdentity, enqueueOfflineOp, isCurrentOfflineIdentity } from '../lib/offline';
import { newClientOpId, parseCapture } from '../lib/parse';
import type { Category, CreateTaskInput, Task } from '../lib/types';
import { useUser } from '../lib/user';
import { utcToWallTime } from '../lib/timezone';
import { IconBell, IconClock, IconFlag, IconPlus } from './icons';

export type CaptureOutcome =
  | { kind: 'saved' }
  | { kind: 'offline' }
  | { kind: 'stale' }
  | { kind: 'error'; error: unknown };

export async function createCapturedTask(
  input: CreateTaskInput,
  clientOpId: string,
  client: QueryClient,
): Promise<CaptureOutcome> {
  const identity = captureOfflineIdentity();
  if (!identity) return { kind: 'stale' };

  try {
    const { task } = await api.createTask(input);
    if (!isCurrentOfflineIdentity(identity)) return { kind: 'stale' };
    for (const view of ['today', 'all', 'open'] as const) {
      client.setQueryData<Task[]>(['tasks', view], (old) => {
        const arr = old ?? [];
        return arr.some((item) => item.id === task.id) ? arr : [...arr, task];
      });
    }
    return { kind: 'saved' };
  } catch (error) {
    if (!isCurrentOfflineIdentity(identity)) return { kind: 'stale' };
    const status = (error as { status?: number } | null)?.status;
    if (status === 401 || status === 400) return { kind: 'error', error };
    try {
      await enqueueOfflineOp({ type: 'create-task', input: { ...input } }, clientOpId);
    } catch (enqueueError) {
      return isCurrentOfflineIdentity(identity)
        ? { kind: 'error', error: enqueueError }
        : { kind: 'stale' };
    }
    return isCurrentOfflineIdentity(identity) ? { kind: 'offline' } : { kind: 'stale' };
  }
}

const KIND_CLASS: Record<string, string> = {
  date: 'k-date',
  category: 'k-cat',
  recurrence: 'k-rec',
  flag: 'k-bang',
  remind: 'k-rem',
};

function currentTimeInZone(timezone: string): string {
  return utcToWallTime(new Date(), timezone)?.slice(11, 16) ?? '00:00';
}

export function Capture({ categories, initialText = '' }: { categories: Category[]; initialText?: string }) {
  const { timezone } = useUser();
  const [text, setText] = useState(initialText);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [flagOn, setFlagOn] = useState(false);
  const [bellOn, setBellOn] = useState(false);
  const [timeOn, setTimeOn] = useState(() => parseCapture(initialText, categories, undefined, timezone).due_time || currentTimeInZone(timezone));
  const timeEdited = useRef(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const qc = useQueryClient();

  const parsed = useMemo(() => parseCapture(text, categories, undefined, timezone), [text, categories, timezone]);

  useEffect(() => {
    if (parsed.due_time) {
      setTimeOn(parsed.due_time);
      timeEdited.current = false;
    }
  }, [parsed.due_time]);

  const reset = () => {
    setText('');
    if (taRef.current) taRef.current.style.height = 'auto';
    setFlagOn(false);
    setBellOn(false);
    setTimeOn(currentTimeInZone(timezone));
    timeEdited.current = false;
  };

  const submit = async () => {
    const title = parsed.title;
    if (!title || busy) return;
    setBusy(true);
    setError('');
    const clientOpId = newClientOpId();
    const input = parsed.toInput(clientOpId, {
      dueTime: timeOn || undefined,
      reminderEnabled: parsed.reminder_enabled || bellOn,
      reminderTime: timeEdited.current ? timeOn : undefined,
    });
    if (flagOn && input.priority !== 'flag') input.priority = 'flag';
    try {
      const outcome = await createCapturedTask(input, clientOpId, qc);
      if (outcome.kind === 'stale') return;
      if (outcome.kind === 'saved') {
        reset();
      } else if (outcome.kind === 'offline') {
        reset();
        setError('Offline — queued, will sync.');
      } else {
        const err = outcome.error as { status?: number; body?: string } | null;
        if (err?.status === 401) setError('Session expired — log in again.');
        else if (err?.status === 400) setError(err?.body || 'Could not create that task.');
        else setError('Could not save that task on this device.');
      }
    } finally {
      setBusy(false);
    }
  };

  const preview = useMemo(() => {
    let last = 0;
    const out: React.ReactNode[] = [];
    for (const t of parsed.tokens) {
      if (t.start > last) out.push(<span key={`t${last}`}>{text.slice(last, t.start)}</span>);
      const tokenColor = t.kind === 'category' && t.value
        ? categories.find((c) => c.name.toLowerCase() === t.value!.toLowerCase())?.color
        : undefined;
      out.push(
        <mark key={`m${t.start}`} className={KIND_CLASS[t.kind] ?? ''} style={tokenColor ? { color: tokenColor } : undefined}>
          {text.slice(t.start, t.end)}
        </mark>,
      );
      last = t.end;
    }
    if (last < text.length) out.push(<span key="end">{text.slice(last)}</span>);
    return out;
  }, [text, parsed.tokens, categories]);

  const effDueTime = timeOn;
  const effFlag = parsed.priority === 'flag' || flagOn;
  const effRemind = parsed.reminder_enabled || bellOn;
  const catName = parsed.category_name;
  const parsedCat = catName ? categories.find((c) => c.name.toLowerCase() === catName.toLowerCase()) : undefined;

  return (
    <div className="capture">
      <div className="capbar">
        <span className="plus" aria-hidden="true"><IconPlus /></span>
        <textarea
          ref={taRef}
          id="capture-input"
          className="capin"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onInput={(e) => {
            const el = e.target as HTMLTextAreaElement;
            el.style.height = 'auto';
            el.style.height = Math.min(el.scrollHeight, 84) + 'px';
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void submit();
            }
          }}
          placeholder="New task…"
          aria-label="Quick add"
          autoComplete="off"
          spellCheck={false}
          rows={1}
          style={{ resize: 'none', maxHeight: 84, lineHeight: 1.4 }}
        />
        <label className="cap-time" title="Due time (optional)">
          <input
            type="time"
            value={timeOn}
            onChange={(e) => {
              setTimeOn(e.target.value);
              timeEdited.current = true;
            }}
            aria-label="Due time"
            style={{ width: '100%', border: 0, background: 'none', color: 'inherit', font: 'inherit', outline: 'none' }}
          />
        </label>
        <button
          type="button"
          className="icon-btn"
          aria-pressed={effFlag}
          aria-label="Flag as urgent"
          title="Flag as urgent (!)"
          style={effFlag ? { color: 'var(--danger)' } : undefined}
          onClick={() => setFlagOn((v) => !v)}
        >
          <IconFlag />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-pressed={effRemind}
          aria-label="Remind me"
          title="Remind me (remind)"
          style={effRemind ? { color: 'var(--accent)' } : undefined}
          onClick={() => setBellOn((v) => !v)}
        >
          <IconBell />
        </button>
        <button
          type="button"
          className="btn primary sm"
          onClick={() => void submit()}
          disabled={busy || !parsed.title}
        >
          Log it
        </button>
      </div>

      {text.trim() && preview.length > 0 ? (
        <div className="cap-examples" aria-hidden="true">{preview}</div>
      ) : (
        <div className="cap-examples">
          try <b className="k-cat">#Money</b> · <b className="k-date">tomorrow / Friday / Nov 10</b> · <b className="k-rec">monthly</b> · <b className="k-bang">!</b> · <b className="k-rem">remind</b>
        </div>
      )}

      <div className="cap-pills">
        {error ? (
          <span className="cap-msg bad" role="status">{error}</span>
        ) : parsed.title ? (
          <>
            {parsed.due_at && <span className="pill due">{parsed.due_at}</span>}
            {effDueTime && <span className="pill time"><IconClock width={10} height={10} />{effDueTime}</span>}
            {parsed.category_name && (
              <span
                className="pill"
                style={parsedCat ? {
                  color: parsedCat.color,
                  borderColor: `color-mix(in srgb, ${parsedCat.color} 38%, transparent)`,
                  background: `color-mix(in srgb, ${parsedCat.color} 10%, transparent)`,
                } : undefined}
              >
                <span className="cdot" style={{ width: 6, height: 6, borderRadius: '50%', background: parsedCat?.color ?? 'currentColor' }} />
                {parsed.category_name}
              </span>
            )}
            {parsed.recurrence !== 'none' && <span className="pill rec">{parsed.recurrence}</span>}
            {effFlag && <span className="pill flag"><IconFlag width={10} height={10} />flag</span>}
            {effRemind && <span className="pill remind"><IconBell width={10} height={10} />remind</span>}
          </>
        ) : null}
      </div>
    </div>
  );
}
