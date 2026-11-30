import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { enqueueOutbox } from '../lib/db';
import { newClientOpId, parseCapture } from '../lib/parse';
import type { Category } from '../lib/types';

export function Capture({ categories }: { categories: Category[] }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();

  const parsed = useMemo(() => parseCapture(text, categories), [text, categories]);

  const submit = async () => {
    const title = parsed.title;
    if (!title || busy) return;
    setBusy(true);
    setError('');
    const clientOpId = newClientOpId();
    const input = parsed.toInput(clientOpId);
    try {
      const res = await api.createTask(input);
      const t = res.task;
      for (const view of ['today', 'all', 'open'] as const) {
        qc.setQueryData(['tasks', view], (old: any) => {
          const arr = (old as any[]) ?? [];
          return arr.some((x: any) => x.id === t.id) ? arr : [...arr, t];
        });
      }
      setText('');
    } catch (err: any) {
      if (err?.status === 401) {
        setError('Session expired — log in again.');
      } else if (err?.status === 400) {
        setError(err?.body || 'Could not create that task.');
      } else {
        await enqueueOutbox({ type: 'create-task', input: input as any }, clientOpId);
        setText('');
        setError('Offline — queued, will sync.');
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
      out.push(<mark key={`m${t.start}`} className={`k-${t.kind}`}>{text.slice(t.start, t.end)}</mark>);
      last = t.end;
    }
    if (last < text.length) out.push(<span key="end">{text.slice(last)}</span>);
    return out;
  }, [text, parsed.tokens]);

  return (
    <div className="capture">
      <div className="backdrop" aria-hidden="true">{backdrop}</div>
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void submit();
        }}
        placeholder="Pay rent #money tomorrow 3pm !flag monthly remind"
        aria-label="Capture a task"
        autoComplete="off"
      />
      <button className="go" onClick={() => void submit()} disabled={busy || !parsed.title} aria-label="Add task">↓</button>
      <div className="meta">
        {error ? <span style={{ color: 'var(--danger)' }}>{error}</span> : parsed.title ? (
          <span>
            {parsed.due_at ? <b>{parsed.due_at}{parsed.due_time ? ' ' + parsed.due_time : ''}</b> : 'no date'}
            {parsed.category_name ? ` · ${parsed.category_name}` : ''}
            {parsed.recurrence !== 'none' ? ` · ${parsed.recurrence}` : ''}
            {parsed.priority === 'flag' ? ' · ⚑' : ''}
            {parsed.reminder_enabled ? ` · remind${parsed.remind_at ? ' ' + parsed.remind_at.slice(0, 16).replace('T', ' ') : ''}` : ''}
          </span>
        ) : '  '}
      </div>
    </div>
  );
}
