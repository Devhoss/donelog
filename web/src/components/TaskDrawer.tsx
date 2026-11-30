import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { Activity, Category, Task } from '../lib/types';

function toLocalInput(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fmtDate(base: Date, days: number): string {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function nextMonday(base: Date): string {
  const d = new Date(base);
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() + (7 - dow));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function TaskDrawer({ task, categories, onClose, onChanged }: {
  task: Task;
  categories: Category[];
  onClose: () => void;
  onChanged: (t: Task) => void;
}) {
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 719px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 719px)');
    const fn = () => setIsMobile(mq.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);
  const qc = useQueryClient();
  const [title, setTitle] = useState(task.title);
  const [categoryId, setCategoryId] = useState<string>(task.category_id ? String(task.category_id) : '');
  const [dueAt, setDueAt] = useState(task.due_at ?? '');
  const [dueTime, setDueTime] = useState(task.due_time ?? '');
  const [recurrence, setRecurrence] = useState(task.recurrence);
  const [anchor, setAnchor] = useState(task.recurrence_anchor ?? 'fixed');
  const [seriesEnd, setSeriesEnd] = useState(task.recurrence_end_date ?? '');
  const [flagged, setFlagged] = useState(task.priority === 'flag');
  const [remindOn, setRemindOn] = useState(task.reminder_enabled);
  const [remindAt, setRemindAt] = useState(toLocalInput(task.remind_at));
  const [notes, setNotes] = useState(task.notes ?? '');
  const [showDefer, setShowDefer] = useState(false);
  const [customDefer, setCustomDefer] = useState('');
  const [showAbandon, setShowAbandon] = useState(false);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setTitle(task.title);
    setCategoryId(task.category_id ? String(task.category_id) : '');
    setDueAt(task.due_at ?? '');
    setDueTime(task.due_time ?? '');
    setRecurrence(task.recurrence);
    setAnchor(task.recurrence_anchor ?? 'fixed');
    setSeriesEnd(task.recurrence_end_date ?? '');
    setFlagged(task.priority === 'flag');
    setRemindOn(task.reminder_enabled);
    setRemindAt(toLocalInput(task.remind_at));
    setNotes(task.notes ?? '');
  }, [task.id, task.updated_at]);

  const activity = useQuery<Activity[]>({
    queryKey: ['activity'],
    queryFn: async () => {
      const d = await api.getChanges(0);
      return d.activity;
    },
  });
  const mine = (activity.data ?? []).filter((a) => a.task_id === task.id);

  const save = async (patch: Record<string, unknown>) => {
    setBusy(true);
    setMsg('');
    try {
      const { task: updated } = await api.updateTask(task.id, patch as any);
      onChanged(updated);
      qc.invalidateQueries({ queryKey: ['tasks'] });
    } catch (e: any) {
      setMsg(e?.status === 400 ? (e.body || 'Invalid value.') : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  const transition = async (fn: () => Promise<{ task: Task }>) => {
    setBusy(true);
    setMsg('');
    try {
      const { task: updated } = await fn();
      onChanged(updated);
      qc.invalidateQueries({ queryKey: ['tasks'] });
    } catch (e: any) {
      if (e?.status === 404) setMsg('Not available on this server yet.');
      else setMsg(e?.status === 400 ? (e.body || 'Invalid.') : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  const now = new Date();
  const body = (
    <div>
      <div className="field">
        <label htmlFor="f-title">Title</label>
        <input id="f-title" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => { if (title.trim() && title !== task.title) void save({ title: title.trim() }); }} />
      </div>
      <div className="grid2">
        <div className="field">
          <label htmlFor="f-cat">Category</label>
          <select id="f-cat" value={categoryId} onChange={(e) => { setCategoryId(e.target.value); void save({ category_id: e.target.value ? Number(e.target.value) : null }); }}>
            <option value="">— none —</option>
            {categories.filter((c) => !c.archived).map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-rec">Recurrence</label>
          <select id="f-rec" value={recurrence} onChange={(e) => { setRecurrence(e.target.value as any); void save({ recurrence: e.target.value }); }}>
            <option value="none">none</option><option value="daily">daily</option><option value="weekly">weekly</option>
            <option value="monthly">monthly</option><option value="yearly">yearly</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-due">Due date</label>
          <input id="f-due" type="date" value={dueAt} onChange={(e) => { setDueAt(e.target.value); void save({ due_at: e.target.value }); }} />
        </div>
        <div className="field">
          <label htmlFor="f-time">Due time · optional</label>
          <input id="f-time" type="time" value={dueTime} onChange={(e) => { setDueTime(e.target.value); void save({ due_time: e.target.value }); }} />
        </div>
        <div className="field">
          <label htmlFor="f-anchor">Anchor</label>
          <select id="f-anchor" value={anchor} onChange={(e) => { setAnchor(e.target.value as any); void save({ recurrence_anchor: e.target.value }); }}>
            <option value="fixed">fixed</option><option value="completion">completion</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-send">Series end</label>
          <input id="f-send" type="date" value={seriesEnd} onChange={(e) => { setSeriesEnd(e.target.value); void save({ recurrence_end_date: e.target.value }); }} />
        </div>
      </div>
      <div className="field">
        <label>Priority</label>
        <button className="toggle" aria-pressed={flagged} onClick={() => { const v = !flagged; setFlagged(v); void save({ priority: v ? 'flag' : 'none' }); }}>{flagged ? '⚑ Flagged' : '☆ Not flagged'}</button>
      </div>
      <div className="field">
        <label>Remind</label>
        <button className="toggle" aria-pressed={remindOn} onClick={() => { const v = !remindOn; setRemindOn(v); void save({ reminder_enabled: v }); }}>{remindOn ? 'On' : 'Off'}</button>
        {remindOn && (
          <input style={{ marginTop: 8 }} type="datetime-local" value={remindAt} onChange={(e) => { setRemindAt(e.target.value); void save({ remind_at: e.target.value ? new Date(e.target.value).toISOString() : '' }); }} />
        )}
      </div>
      <div className="field">
        <label htmlFor="f-notes">Notes</label>
        <textarea id="f-notes" value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => { if (notes !== task.notes) void save({ notes }); }} />
      </div>
      {msg && <p style={{ color: 'var(--danger)', fontSize: 13 }}>{msg}</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        {(task.status === 'open' || task.status === 'deferred') && (
          <>
            <button className="btn primary" disabled={busy} onClick={() => void transition(() => api.complete(task.id))}>✓ Complete</button>
            <button className="btn" disabled={busy} onClick={() => setShowDefer((s) => !s)}>↦ Defer…</button>
            <button className="btn" disabled={busy} onClick={() => void transition(() => api.skip(task.id))}>Skip occurrence</button>
            {task.series_stopped_at ? (
              <button className="btn" disabled={busy} onClick={() => void transition(() => api.resumeSeries(task.id))}>Resume series</button>
            ) : (
              <button className="btn" disabled={busy} onClick={() => void transition(() => api.stopSeries(task.id))}>Stop series</button>
            )}
            <button className="btn danger" disabled={busy} onClick={() => setShowAbandon((s) => !s)}>Abandon…</button>
          </>
        )}
        {(task.status === 'done' || task.status === 'abandoned' || task.status === 'deferred' || task.status === 'skipped') && (
          <button className="btn" disabled={busy} onClick={() => void transition(() => api.reopen(task.id))}>Reopen</button>
        )}
      </div>
      {showDefer && (
        <div className="defer-pop" role="menu">
          <button onClick={() => { setShowDefer(false); void transition(() => api.defer(task.id, fmtDate(now, 1))); }}>Tomorrow<span className="d">{fmtDate(now, 1)}</span></button>
          <button onClick={() => { setShowDefer(false); void transition(() => api.defer(task.id, fmtDate(now, 3))); }}>In 3 days<span className="d">{fmtDate(now, 3)}</span></button>
          <button onClick={() => { setShowDefer(false); void transition(() => api.defer(task.id, fmtDate(now, 7))); }}>Next week<span className="d">{fmtDate(now, 7)}</span></button>
          <button onClick={() => { setShowDefer(false); void transition(() => api.defer(task.id, nextMonday(now))); }}>Next Monday<span className="d">{nextMonday(now)}</span></button>
          <div style={{ display: 'flex', gap: 8, padding: 6 }}>
            <input type="date" value={customDefer} onChange={(e) => setCustomDefer(e.target.value)} style={{ flex: 1, background: 'var(--bg)', border: '1px solid var(--line)', color: 'var(--text)', borderRadius: 8, padding: 8 }} />
            <button className="btn" disabled={!customDefer || busy} onClick={() => { setShowDefer(false); void transition(() => api.defer(task.id, customDefer)); }}>Defer</button>
          </div>
        </div>
      )}
      {showAbandon && (
        <div className="defer-pop">
          <div className={`field ${!reason.trim() ? 'bad' : ''}`}>
            <label htmlFor="f-reason">Reason — required</label>
            <input id="f-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why are you abandoning this?" />
          </div>
          <button className="btn danger" disabled={!reason.trim() || busy} onClick={() => { setShowAbandon(false); void transition(() => api.abandon(task.id, reason.trim())); }}>
            Abandon task
          </button>
        </div>
      )}
      <h3 style={{ margin: '20px 0 6px', fontSize: 14 }}>Activity</h3>
      {mine.length ? mine.map((a) => (
        <div className="act-row" key={a.id}>
          <span><span className="e">{a.event}</span>{a.note ? ` — ${a.note}` : ''}</span>
          <span className="e mono">{a.created_at.slice(0, 16).replace('T', ' ')}</span>
        </div>
      )) : <p style={{ color: 'var(--faint)', fontSize: 13 }}>No activity yet.</p>}
    </div>
  );

  return (
    <>
      <div className="drawer-scrim" onClick={onClose} />
      <aside className={isMobile ? 'sheet' : 'drawer'} aria-label="Task detail"><button className="btn" onClick={onClose}>{isMobile ? 'Close' : '← Back'}</button>{body}</aside>
    </>
  );
}
