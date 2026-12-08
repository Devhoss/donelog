import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { captureOfflineIdentity, enqueueOfflineOp, isCurrentOfflineIdentity } from '../lib/offline';
import { newClientOpId, parseCapture } from '../lib/parse';
import type { Category, CreateTaskInput, Recurrence, Task } from '../lib/types';
import { useUser } from '../lib/user';
import { fmtClock } from '../lib/timefmt';
import { addDaysInZone, todayInZone, utcToWallTime } from '../lib/timezone';
import { IconBell, IconFlag, IconPlus } from './icons';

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

// Rotating hints: the bar teaches the grammar without a help screen.
function dayPhrase(iso: string, today: string): string {
  if (iso === today) return 'today';
  if (iso === addDaysInZone(today, 1)) return 'tomorrow';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1];
  return `${Number(m[3])} ${month}`;
}

const PLACEHOLDERS = [
  'Log something done…',
  'Call mum Friday remind',
  'Pay car insurance #Money',
  'Renew passport photos #Home',
  'Read 20 pages #Learning',
  'Dentist #Health ! 15:00',
];

const CADENCE_ORDER: Recurrence[] = ['daily', 'weekly', 'monthly', 'yearly'];

function nextCadence(r: Recurrence): Recurrence {
  const i = CADENCE_ORDER.indexOf(r);
  return CADENCE_ORDER[(i + 1) % CADENCE_ORDER.length];
}

function currentTimeInZone(timezone: string): string {
  return utcToWallTime(new Date(), timezone)?.slice(11, 16) ?? '00:00';
}

export function Capture({
  categories,
  initialText = '',
  onSaved,
}: {
  categories: Category[];
  initialText?: string;
  onSaved?: (info: { recurrence: Recurrence; implied: boolean }) => void;
}) {
  const { timezone } = useUser();
  const [text, setText] = useState(initialText);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  const [phIndex, setPhIndex] = useState(0);
  const [flagOn, setFlagOn] = useState(false);
  const [bellOn, setBellOn] = useState(false);
  const [recurOn, setRecurOn] = useState<Recurrence | null>(null);
  const [timeOn, setTimeOn] = useState(() => parseCapture(initialText, categories, undefined, timezone).due_time || currentTimeInZone(timezone));
  const timeEdited = useRef(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const hlRef = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();

  const parsed = useMemo(() => parseCapture(text, categories, undefined, timezone), [text, categories, timezone]);

  // The draft itself is coloured: the textarea's glyphs are transparent and
  // this mirror layer paints the same text with each command token's hue.
  const highlighted = useMemo(() => {
    const out: ReactNode[] = [];
    let last = 0;
    for (const t of parsed.tokens) {
      if (t.start > last) out.push(<span key={`t${last}`}>{text.slice(last, t.start)}</span>);
      const raw = text.slice(t.start, t.end);
      // A parsed date can swallow the clock ("tomorrow 15:00"); the clock keeps
      // its own hue so the draft matches the pills underneath.
      const clock = t.kind === 'date' ? /^(.*?)(\s*\d{1,2}:\d{2}(?:\s*[ap]m)?)$/i.exec(raw) : null;
      if (clock && clock[1].trim()) {
        out.push(<mark key={`m${t.start}`} className="k-date">{clock[1]}</mark>);
        out.push(<mark key={`m${t.start}-clock`} className="k-time">{clock[2]}</mark>);
        last = t.end;
        continue;
      }
      const tokenColor =
        t.kind === 'category' && t.value
          ? categories.find((c) => c.name.toLowerCase() === t.value!.toLowerCase())?.color
          : undefined;
      out.push(
        <mark key={`m${t.start}`} className={KIND_CLASS[t.kind] ?? ''} style={tokenColor ? { color: tokenColor } : undefined}>
          {raw}
        </mark>,
      );
      last = t.end;
    }
    if (last < text.length) out.push(<span key="end">{text.slice(last)}</span>);
    return out;
  }, [text, parsed.tokens, categories]);

  useEffect(() => {
    if (parsed.due_time) {
      setTimeOn(parsed.due_time);
      timeEdited.current = false;
    }
  }, [parsed.due_time]);

  // Rotate the hint only while the bar is idle, so it never moves under a draft.
  useEffect(() => {
    if (text || focused) return;
    const id = window.setInterval(() => setPhIndex((i) => (i + 1) % PLACEHOLDERS.length), 4200);
    return () => window.clearInterval(id);
  }, [text, focused]);

  const reset = () => {
    setText('');
    if (taRef.current) taRef.current.style.height = 'auto';
    setFlagOn(false);
    setBellOn(false);
    setRecurOn(null);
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
      recurrence: recurOn ?? undefined,
    });
    if (flagOn && input.priority !== 'flag') input.priority = 'flag';
    try {
      const outcome = await createCapturedTask(input, clientOpId, qc);
      if (outcome.kind === 'stale') return;
      if (outcome.kind === 'saved') {
        if (effRec !== 'none') onSaved?.({ recurrence: effRec, implied: recUnpicked });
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

  const effRec: Recurrence = recurOn ?? parsed.recurrence;
  const recUnpicked = parsed.recurrence_implied && recurOn === null;
  const effDueTime = timeOn;
  const effFlag = parsed.priority === 'flag' || flagOn;
  const effRemind = parsed.reminder_enabled || bellOn;
  const catName = parsed.category_name;
  const parsedCat = catName ? categories.find((c) => c.name.toLowerCase() === catName.toLowerCase()) : undefined;
  const today = todayInZone(new Date(), timezone);

  return (
    <div className="capture">
      <div className="capbar">
        <span className="plus" aria-hidden="true"><IconPlus /></span>
        <div className="capin-wrap">
          <div className="capin-hl" aria-hidden="true" ref={hlRef}>{highlighted}</div>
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
            onScroll={(e) => {
              if (hlRef.current) hlRef.current.scrollTop = (e.target as HTMLTextAreaElement).scrollTop;
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void submit();
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                reset();
                (e.target as HTMLTextAreaElement).blur();
              }
            }}
            placeholder={PLACEHOLDERS[phIndex]}
            aria-label="Quick add"
            autoComplete="off"
            spellCheck={false}
            rows={1}
            style={{ resize: 'none', maxHeight: 84, lineHeight: 1.4 }}
          />
        </div>
        {text.trim() ? (
          <>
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
          </>
        ) : (
          <span className="kbd">N</span>
        )}
      </div>

      {(focused || !!text.trim()) && (
        <div className="captips">
          {text.trim() && parsed.title ? (
            <>
              {parsed.category_name && (
                <span
                  className="tk t-tag"
                  style={parsedCat ? {
                    color: parsedCat.color,
                    borderColor: `color-mix(in srgb, ${parsedCat.color} 40%, transparent)`,
                    background: `color-mix(in srgb, ${parsedCat.color} 10%, transparent)`,
                  } : undefined}
                >
                  #{parsed.category_name}
                </span>
              )}
              {parsed.due_at && <span className="tk t-date">{dayPhrase(parsed.due_at, today)}</span>}
              {effDueTime && <span className="tk t-time">{fmtClock(effDueTime)}</span>}
              {effRec !== 'none' && (
                <button
                  type="button"
                  className={`tk t-repeat${recUnpicked ? ' pick' : ''}`}
                  title="Repeat — click to change the cadence"
                  aria-label={`Repeat: ${recUnpicked ? 'not chosen yet, defaults to weekly' : effRec}. Click to change.`}
                  onClick={() => setRecurOn(recUnpicked ? effRec : nextCadence(effRec))}
                >
                  {recUnpicked ? 'repeat · pick' : effRec}
                </button>
              )}
              {effFlag && <span className="tk t-bang">flag</span>}
              {effRemind && <span className="tk t-remind">remind</span>}
            </>
          ) : (
            <>
              <span className="tk t-tag">#tag</span>
              <span className="tk t-date">date</span>
              <span className="tk t-time">time</span>
              <span className="tk t-repeat">repeat</span>
              <span className="tk t-bang">!</span>
              <span className="tk t-remind">remind</span>
            </>
          )}
          <span className="tiphint">↵ log · esc close</span>
        </div>
      )}

      {error && <span className="cap-msg bad" role="status">{error}</span>}
    </div>
  );
}
