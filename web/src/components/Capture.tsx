import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { captureOfflineIdentity, enqueueOfflineOp, isCurrentOfflineIdentity } from '../lib/offline';
import { newClientOpId, parseCapture } from '../lib/parse';
import type { Category, CreateTaskInput, Task } from '../lib/types';
import { useUser } from '../lib/user';
import { utcToWallTime } from '../lib/timezone';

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
  category: 'k-category',
  recurrence: 'k-recurrence',
  flag: 'k-flag',
  remind: 'k-remind',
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
  const bdRef = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();

  const parsed = useMemo(() => parseCapture(text, categories, undefined, timezone), [text, categories, timezone]);

  useEffect(() => {
    if (parsed.due_time) {
      setTimeOn(parsed.due_time);
      timeEdited.current = false;
    }
  }, [parsed.due_time]);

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
        setText('');
        if (taRef.current) taRef.current.style.height = 'auto';
        setFlagOn(false);
        setBellOn(false);
        setTimeOn(currentTimeInZone(timezone));
        timeEdited.current = false;
      } else if (outcome.kind === 'offline') {
        setText('');
        if (taRef.current) taRef.current.style.height = 'auto';
        setFlagOn(false);
        setBellOn(false);
        setTimeOn(currentTimeInZone(timezone));
        timeEdited.current = false;
        setError('Offline — queued, will sync.');
      } else {
        const err = outcome.error as { status?: number; body?: string } | null;
        if (err?.status === 401) {
          setError('Session expired — log in again.');
        } else if (err?.status === 400) {
          setError(err?.body || 'Could not create that task.');
        } else {
          setError('Could not save that task on this device.');
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const backdrop = useMemo(() => {
    let last = 0;
    const out: any[] = [];
    for (const t of parsed.tokens) {
      if (t.start > last) out.push(<span key={`t${last}`}>{text.slice(last, t.start)}</span>);
      const catColor = t.kind === 'category' && t.value ? categories.find((c) => c.name.toLowerCase() === t.value!.toLowerCase())?.color : undefined;
      out.push(<mark key={`m${t.start}`} className={KIND_CLASS[t.kind] ?? ''} style={catColor ? { color: catColor } : undefined}>{text.slice(t.start, t.end)}</mark>);
      last = t.end;
    }
    if (last < text.length) out.push(<span key="end">{text.slice(last)}</span>);
    if (out.length === 0) out.push(<span key="empty">{'\u00a0'}</span>);
    return out;
  }, [text, parsed.tokens, categories]);

  const effDueTime = timeOn;
  const effFlag = parsed.priority === 'flag' || flagOn;
  const effRemind = parsed.reminder_enabled || bellOn;
  const catName = parsed.category_name;
  const parsedCat = catName ? categories.find((c) => c.name.toLowerCase() === catName.toLowerCase()) : undefined;
  const flagIcon = (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M5 21V4h13l-2.5 4L18 12H5" /></svg>);
  const bellIcon = (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true"><path d="M6 9a6 6 0 1 1 12 0c0 4 1.5 5.5 1.5 5.5h-15S6 13 6 9" /><path d="M10 18a2 2 0 0 0 4 0" /></svg>);
  const clockIcon = (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>);

  return (
    <div className="capture">
      <div className="cap-row">
        <div className="plus" aria-hidden="true">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
        </div>
        <div className="cap-field">
          <div
            className="cap-hl"
            ref={bdRef}
            aria-hidden="true"
          >
            {backdrop}
          </div>
          <textarea
            ref={taRef}
            id="capture-input"
            className="cap-ta"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onInput={(e) => {
              const el = e.target as HTMLTextAreaElement;
              el.style.height = 'auto';
              el.style.height = Math.min(el.scrollHeight, 84) + 'px';
            }}
            onScroll={(e) => {
              if (bdRef.current) bdRef.current.scrollTop = (e.target as HTMLTextAreaElement).scrollTop;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void submit();
              }
            }}
            placeholder="Dentist #Health Nov 10 15:00 ! remind"
            aria-label="Quick add"
            autoComplete="off"
            spellCheck={false}
            rows={1}
          />
        </div>
        <button className="btn primary" onClick={() => void submit()} disabled={busy || !parsed.title}>
          Log it
        </button>
      </div>
      <div className="cap-toggles">
        <button
          type="button"
          className="tog flag"
          aria-pressed={effFlag}
          title="Flag as urgent (!)"
          onClick={() => setFlagOn((v) => !v)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><path d="M5 21V4h13l-2.5 4L18 12H5" /></svg>Flag
        </button>
        <button
          type="button"
          className="tog bell"
          aria-pressed={effRemind}
          title="Remind me (remind)"
          onClick={() => setBellOn((v) => !v)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><path d="M6 9a6 6 0 1 1 12 0c0 4 1.5 5.5 1.5 5.5h-15S6 13 6 9" /><path d="M10 18a2 2 0 0 0 4 0" /></svg>Remind
        </button>
        <label className={`tog${effDueTime ? ' time-on' : ''}`} title="Due time (optional)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>
          <input
            type="time"
            value={timeOn}
            onChange={(e) => {
              setTimeOn(e.target.value);
              timeEdited.current = true;
            }}
            aria-label="Due time"
          />
        </label>
        <span className="cap-hint mono">try: <b className="k-cat">#Money</b> · <b className="k-date">tomorrow / Friday / Nov 10 / in 3 days</b> · <b className="k-rec">monthly</b> · <b className="k-bang">!</b> · <b style={{ color: 'var(--ok)' }}>remind</b></span>
      </div>
      <div className="cap-meta">
        {error ? (
          <span className="cap-error">{error}</span>
        ) : parsed.title ? (
          <>
            {parsed.due_at && <span className="pill due">{parsed.due_at}</span>}
            {effDueTime && <span className="pill time">{clockIcon}{effDueTime}</span>}
            {parsed.category_name && (
              <span className="pill" style={parsedCat ? { color: parsedCat.color, borderColor: `color-mix(in srgb, ${parsedCat.color} 38%, transparent)`, background: `color-mix(in srgb, ${parsedCat.color} 10%, transparent)` } : undefined}>
                <span className="cat-dot" style={{ background: parsedCat?.color ?? 'currentColor' }} />{parsed.category_name}
              </span>
            )}
            {parsed.recurrence !== 'none' && <span className="pill rec">{parsed.recurrence}</span>}
            {effFlag && <span className="pill flag">{flagIcon}flag</span>}
            {effRemind && <span className="pill remind">{bellIcon}remind{parsed.remind_at ? ' → Telegram' : ''}</span>}
          </>
        ) : (
          <span className="cap-meta-empty">…</span>
        )}
      </div>
    </div>
  );
}
