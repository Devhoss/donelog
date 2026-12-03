import { useTimeFormat } from '../lib/timefmt';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { ATTACHMENT_ACCEPT, attachmentsApi, buildMapsUrl, formatBytes, validateAttachmentFile, type Attachment } from '../lib/attachments';
import { runOfflineIdentityAction } from '../lib/offline';
import type { Activity, Category, Task } from '../lib/types';
import { useUser } from '../lib/user';
import { addDaysInZone, dateKeyInZone, todayInZone, utcToWallTime, wallTimeToUtc } from '../lib/timezone';

function toZonedInput(iso: string | undefined, timezone: string): string {
  return iso ? utcToWallTime(iso, timezone) ?? '' : '';
}

export function deferDates(base: Date, timezone: string) {
  const today = todayInZone(base, timezone);
  const weekday = new Date(`${today}T00:00:00.000Z`).getUTCDay();
  return {
    tomorrow: addDaysInZone(today, 1),
    inThreeDays: addDaysInZone(today, 3),
    nextWeek: addDaysInZone(today, 7),
    nextMonday: addDaysInZone(today, 7 - ((weekday + 6) % 7)),
  };
}

function fmtDay(iso: string): string {
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}`;
}

function ageDays(created: string, timezone: string): number {
  const capture = dateKeyInZone(created, timezone);
  const today = todayInZone(new Date(), timezone);
  if (!capture) return 0;
  const elapsed = Date.parse(`${today}T00:00:00.000Z`) - Date.parse(`${capture}T00:00:00.000Z`);
  return Number.isFinite(elapsed) ? Math.max(0, Math.round(elapsed / 86400000)) : 0;
}

const EVENT_CLASS: Record<string, string> = {
  completed: 'var(--ok)',
  abandoned: 'var(--danger)',
  deferred: 'var(--info)',
  created: 'var(--faint)',
  reopened: 'var(--warn)',
  flagged: 'var(--danger)',
  skipped: 'var(--warn)',
  series_stopped: 'var(--faint)',
  edited: 'var(--accent)',
};

export function TaskDrawer({ task, categories, onClose, onChanged }: {
  task: Task;
  categories: Category[];
  onClose: () => void;
  onChanged: (t: Task) => void;
}) {
  const timeFormat = useTimeFormat();
  const clockLang = timeFormat === '12h' ? 'en-US' : 'en-GB';
  const { timezone } = useUser();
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
  const [remindAt, setRemindAt] = useState(() => toZonedInput(task.remind_at, timezone));
  const [remindOffset, setRemindOffset] = useState(task.reminder_offset_days ?? 0);
  const [notes, setNotes] = useState(task.notes ?? '');
  const [location, setLocation] = useState(task.location ?? '');
  const [attMsg, setAttMsg] = useState('');
  const [attBusy, setAttBusy] = useState(false);
  const [showDefer, setShowDefer] = useState(false);
  const [customDefer, setCustomDefer] = useState('');
  const [showAbandon, setShowAbandon] = useState(false);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // Swipe the mobile sheet down to dismiss it, the way every other app does.
  // Only armed when the detail body is scrolled to the top, so it never
  // fights a normal scroll.
  const [dragY, setDragY] = useState(0);
  const dragStart = useRef<number | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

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
    setRemindOffset(task.reminder_offset_days ?? 0);
    setNotes(task.notes ?? '');
    setLocation(task.location ?? '');
  }, [task.id, task.updated_at]);

  useEffect(() => {
    setRemindAt(toZonedInput(task.remind_at, timezone));
  }, [task.id, task.updated_at, task.remind_at, timezone]);

  const activity = useQuery<Activity[]>({
    queryKey: ['activity'],
    queryFn: async () => {
      const d = await api.getChanges(0);
      return d.activity;
    },
  });
  const mine = (activity.data ?? []).filter((a) => a.task_id === task.id);

  const attachments = useQuery({
    queryKey: ['attachments', task.id],
    queryFn: () => attachmentsApi.list(task.id),
  });

  const uploadAttachment = async (file: File) => {
    setAttMsg('');
    const err = validateAttachmentFile(file);
    if (err) {
      setAttMsg(err);
      return;
    }
    setAttBusy(true);
    const result = await runOfflineIdentityAction(() => attachmentsApi.upload(file, task.id));
    if (result.kind === 'success') {
      void qc.invalidateQueries({ queryKey: ['attachments', task.id] });
    } else if (result.kind === 'error') {
      const e = result.error as { status?: number; body?: string } | null;
      setAttMsg(e?.status === 404 ? 'Attachments not available on this server yet.' : e?.status === 400 ? (e.body || 'Invalid file.') : 'Upload failed.');
    }
    setAttBusy(false);
  };

  const removeAttachment = async (id: number) => {
    setAttMsg('');
    setAttBusy(true);
    const result = await runOfflineIdentityAction(() => attachmentsApi.remove(id));
    if (result.kind === 'success') {
      void qc.invalidateQueries({ queryKey: ['attachments', task.id] });
    } else if (result.kind === 'error') {
      const e = result.error as { status?: number } | null;
      setAttMsg(e?.status === 404 ? 'Attachments not available on this server yet.' : 'Could not remove attachment.');
    }
    setAttBusy(false);
  };

  const downloadAttachment = async (att: Attachment) => {
    setAttMsg('');
    setAttBusy(true);
    try {
      const result = await runOfflineIdentityAction(() => attachmentsApi.download(att));
      if (result.kind === 'error') {
        const e = result.error as { status?: number } | null;
        setAttMsg(e?.status === 404 ? 'Attachment not available.' : 'Download failed.');
      }
    } finally {
      setAttBusy(false);
    }
  };

  const save = async (patch: Record<string, unknown>) => {
    setBusy(true);
    setMsg('');
    const result = await runOfflineIdentityAction(() => api.updateTask(task.id, patch as any));
    if (result.kind === 'success') {
      onChanged(result.value.task);
      qc.invalidateQueries({ queryKey: ['tasks'] });
    } else if (result.kind === 'error') {
      const e = result.error as { status?: number; body?: string } | null;
      setMsg(e?.status === 400 ? (e.body || 'Invalid value.') : 'Could not save.');
    }
    setBusy(false);
  };

  const transition = async (fn: () => Promise<{ task: Task }>) => {
    setBusy(true);
    setMsg('');
    const result = await runOfflineIdentityAction(fn);
    if (result.kind === 'success') {
      onChanged(result.value.task);
      qc.invalidateQueries({ queryKey: ['tasks'] });
    } else if (result.kind === 'error') {
      const e = result.error as { status?: number; body?: string } | null;
      if (e?.status === 404) setMsg('Not available on this server yet.');
      else setMsg(e?.status === 400 ? (e.body || 'Invalid.') : 'Action failed.');
    }
    setBusy(false);
  };

  const onSheetTouchStart = (e: React.TouchEvent) => {
    if (!isMobile) return;
    if ((bodyRef.current?.scrollTop ?? 0) <= 0) dragStart.current = e.touches[0].clientY;
  };
  const onSheetTouchMove = (e: React.TouchEvent) => {
    if (dragStart.current === null) return;
    const dy = e.touches[0].clientY - dragStart.current;
    // The gesture may have started at the top and then scrolled: only drag
    // while the body is still pinned to its first line.
    if (dy > 0 && (bodyRef.current?.scrollTop ?? 0) > 0) {
      setDragY(0);
      return;
    }
    setDragY(dy > 0 ? dy : 0);
  };
  const onSheetTouchEnd = () => {
    if (dragStart.current === null) return;
    dragStart.current = null;
    if (dragY > 90) {
      setDragY(0);
      onClose();
    } else {
      setDragY(0);
    }
  };

  const now = new Date();
  const defer = deferDates(now, timezone);
  const cat = task.category_id ? categories.find((c) => c.id === task.category_id) : undefined;
  const catColor = cat?.color ?? 'var(--faint)';
  const closed = task.status === 'done' || task.status === 'abandoned' || task.status === 'skipped';
  const body = (
    <div>
      <input
        aria-label="Title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => { if (title.trim() && title !== task.title) void save({ title: title.trim() }); }}
        style={{ width: '100%', fontSize: 20, letterSpacing: '-.02em', background: 'none', border: 0, borderBottom: '1px solid transparent', padding: '0 0 8px', color: 'var(--text)' }}
      />
      <div style={{ display: 'flex', gap: 7, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
        {cat && (
          <span className="pill" style={{ color: catColor, borderColor: `${catColor}44` }}>
            <span className="cat-dot" style={{ background: catColor, width: 6, height: 6 }} />
            <span style={{ color: 'var(--text)' }}>{cat.name}</span>
          </span>
        )}
        <span className="pill mono">{ageDays(task.created_at, timezone)}d since capture</span>
        {task.recurrence !== 'none' && <span className="pill" style={{ color: 'var(--ok)', borderColor: 'var(--ok)' }}>{task.recurrence} series</span>}
        {task.series_stopped_at && <span className="pill mono" style={{ color: 'var(--warn)' }}>series stopped</span>}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 12 }}>
        <button
          aria-pressed={flagged}
          onClick={() => { const v = !flagged; setFlagged(v); void save({ priority: v ? 'flag' : 'none' }); }}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 7, padding: '5px 10px', borderRadius: 999,
            border: '1px solid var(--line)', background: flagged ? 'var(--danger)' : 'var(--surface-2)',
            color: flagged ? '#fff' : 'var(--dim)', fontSize: 12.5, cursor: 'pointer',
          }}
        >
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><path d="M5 21V4h13l-2.5 4L18 12H5" /></svg>
          Flag urgent
        </button>
        <button
          aria-pressed={remindOn}
          onClick={() => { const v = !remindOn; setRemindOn(v); void save({ reminder_enabled: v }); }}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 7, padding: '5px 10px', borderRadius: 999,
            border: '1px solid var(--line)', background: remindOn ? 'var(--ok)' : 'var(--surface-2)',
            color: remindOn ? '#04120A' : 'var(--dim)', fontSize: 12.5, cursor: 'pointer',
          }}
        >
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><path d="M6 9a6 6 0 1 1 12 0c0 4 1.5 5.5 1.5 5.5h-15S6 13 6 9" /><path d="M10 18a2 2 0 0 0 4 0" /></svg>
          Remind me
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, margin: '16px 0' }}>
        <div className="field">
          <label htmlFor="f-cat">Category</label>
          <select id="f-cat" value={categoryId} onChange={(e) => { setCategoryId(e.target.value); void save({ category_id: e.target.value ? Number(e.target.value) : null }); }}>
            <option value="">— none —</option>
            {categories.filter((c) => !c.archived).map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-due">Due date</label>
          <input id="f-due" type="date" value={dueAt} onChange={(e) => { setDueAt(e.target.value); void save({ due_at: e.target.value }); }} />
        </div>
        <div className="field">
          <label htmlFor="f-time">Due time · optional</label>
          <input id="f-time" type="time" lang={clockLang} value={dueTime} onChange={(e) => { setDueTime(e.target.value); void save({ due_time: e.target.value }); }} />
        </div>
        <div className="field">
          <label htmlFor="f-rec">Recurrence</label>
          <select id="f-rec" value={recurrence} onChange={(e) => { setRecurrence(e.target.value as any); void save({ recurrence: e.target.value }); }}>
            <option value="none">none</option><option value="daily">daily</option><option value="weekly">weekly</option>
            <option value="monthly">monthly</option><option value="yearly">yearly</option>
          </select>
        </div>
      </div>
      {recurrence !== 'none' && (
        <div style={{ marginBottom: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="field">
              <label htmlFor="f-anchor">Next instance anchored to</label>
              <select id="f-anchor" value={anchor} onChange={(e) => { setAnchor(e.target.value as any); void save({ recurrence_anchor: e.target.value }); }}>
                <option value="fixed">Fixed date · e.g. the 7th</option><option value="completion">From completion</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="f-send">Series ends · optional</label>
              <input id="f-send" type="date" value={seriesEnd} onChange={(e) => { setSeriesEnd(e.target.value); void save({ recurrence_end_date: e.target.value }); }} />
            </div>
          </div>
          <p style={{ margin: '8px 0 0', fontSize: 12, lineHeight: 1.55, color: 'var(--faint)' }}>Completing an overdue instance spawns the next due instance only — never a burst of backdated ones.</p>
        </div>
      )}
      {remindOn && (
        <div style={{ marginBottom: 12 }}>
          <div className="field">
            <label htmlFor="f-offset">Remind me</label>
            <select id="f-offset" value={remindOffset} onChange={(e) => { const v = Number(e.target.value); setRemindOffset(v); void save({ reminder_offset_days: v }); }}>
              <option value={0}>Same day (at due time, else 09:00)</option>
              <option value={1}>1 day before</option>
              <option value={2}>2 days before</option>
              <option value={3}>3 days before</option>
              <option value={7}>1 week before</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="f-remindat">remind_at · {timezone}</label>
            <input id="f-remindat" type="datetime-local" lang={clockLang} value={remindAt} onChange={(e) => { setRemindAt(e.target.value); void save({ remind_at: e.target.value ? wallTimeToUtc(e.target.value, timezone) ?? '' : '' }); }} />
          </div>
          <p style={{ margin: '8px 0 0', fontSize: 12, lineHeight: 1.55, color: 'var(--faint)' }}>Defaults to the due time when one is set, otherwise 09:00 local. Delivered by the <b>Telegram bot</b> in MVP; Web Push is a v2 swap behind the same scheduler.</p>
        </div>
      )}
      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor="f-location">Location</label>
        <input
          id="f-location"
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          onBlur={() => { const v = location.trim(); if (v !== (task.location ?? '')) void save({ location: v }); }}
          placeholder="Location (address or place name)"
        />
        {buildMapsUrl(location) && (
          <div style={{ marginTop: 8 }}>
            <a
              href={buildMapsUrl(location) ?? undefined}
              target="_blank"
              rel="noreferrer"
              className="pill"
              style={{ color: 'var(--info)', borderColor: 'var(--info)', textDecoration: 'none' }}
            >
              Open in maps
            </a>
          </div>
        )}
      </div>
      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor="f-notes">NOTES · DETAILS THAT WOULD OTHERWISE LIVE IN MEMOS</label>
        <textarea id="f-notes" value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => { if (notes !== task.notes) void save({ notes }); }} placeholder="Address, client, amount, reference…" />
      </div>
      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor="f-attachment">Attachments</label>
        {(attachments.data ?? []).length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
            {(attachments.data ?? []).map((a) => (
              <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', border: '1px solid var(--line-soft)', borderRadius: 9, background: 'var(--ink-1)', padding: '7px 10px' }}>
                <span style={{ fontSize: 13, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '52%' }}>{a.name}</span>
                <span className="mono" style={{ fontSize: 11, color: 'var(--faint)' }}>{formatBytes(a.size)}</span>
                <span style={{ flex: 1 }} />
                <button
                  type="button"
                  className="pill mono"
                  disabled={attBusy}
                  onClick={() => void downloadAttachment(a)}
                  style={{ color: 'var(--dim)', textDecoration: 'none', fontSize: 11, opacity: attBusy ? 0.45 : 1 }}
                >
                  Download
                </button>
                <button
                  className="btn sm ghost"
                  disabled={attBusy}
                  onClick={() => void removeAttachment(a.id)}
                  aria-label={`Remove ${a.name}`}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
        {attachments.isLoading && <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--faint)' }}>Loading attachments…</p>}
        {attachments.isError && !(attachments.error as any)?.status && <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--faint)' }}>Could not load attachments.</p>}
        {attachments.isError && (attachments.error as any)?.status === 404 && <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--faint)' }}>Attachments not available on this server yet.</p>}
        {!attachments.isLoading && !attachments.isError && (attachments.data ?? []).length === 0 && (
          <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--faint)' }}>No attachments yet.</p>
        )}
        <input
          id="f-attachment"
          type="file"
          accept={ATTACHMENT_ACCEPT}
          disabled={attBusy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void uploadAttachment(file);
          }}
        />
        {attMsg && <p style={{ color: 'var(--danger)', fontSize: 12, margin: '8px 0 0' }}>{attMsg}</p>}
      </div>
      {msg && <p style={{ color: 'var(--danger)', fontSize: 13 }}>{msg}</p>}
      {task.abandoned_reason && (
        <div style={{ border: '1px solid var(--line-soft)', borderRadius: 12, background: 'var(--surface-2)', padding: 12, margin: '0 0 6px' }}>
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--faint)', lineHeight: 1.5 }}><b style={{ color: 'var(--dim)' }}>Abandon reason.</b> {task.abandoned_reason}</p>
        </div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '6px 0 20px' }}>
        {closed ? (
          <button className="btn" disabled={busy} onClick={() => void transition(() => api.reopen(task.id))}>Reopen</button>
        ) : (
          <>
            <button className="btn primary" disabled={busy} onClick={() => void transition(() => api.complete(task.id))}>Complete &amp; log</button>
            <button className="btn" disabled={busy} onClick={() => setShowDefer((s) => !s)}>Defer until…</button>
            <button className="btn danger" disabled={busy} onClick={() => setShowAbandon((s) => !s)}>Abandon…</button>
          </>
        )}
        {task.recurrence !== 'none' && !closed && (
          <button className="btn" disabled={busy} onClick={() => void transition(() => api.skip(task.id))}>Skip this occurrence</button>
        )}
        {task.recurrence !== 'none' && (
          task.series_stopped_at ? (
            <button className="btn" disabled={busy} onClick={() => void transition(() => api.resumeSeries(task.id))}>Resume series</button>
          ) : (
            <button className="btn ghost" disabled={busy} onClick={() => void transition(() => api.stopSeries(task.id))}>Stop series</button>
          )
        )}
      </div>
      {showDefer && (
        <div className="defer-pop" role="menu">
          <button onClick={() => { setShowDefer(false); void transition(() => api.defer(task.id, defer.tomorrow)); }}>Tomorrow<span className="d">{defer.tomorrow}</span></button>
          <button onClick={() => { setShowDefer(false); void transition(() => api.defer(task.id, defer.inThreeDays)); }}>In 3 days<span className="d">{defer.inThreeDays}</span></button>
          <button onClick={() => { setShowDefer(false); void transition(() => api.defer(task.id, defer.nextWeek)); }}>Next week<span className="d">{defer.nextWeek}</span></button>
          <button onClick={() => { setShowDefer(false); void transition(() => api.defer(task.id, defer.nextMonday)); }}>Next Monday<span className="d">{defer.nextMonday}</span></button>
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
      <div className="mono" style={{ margin: '22px 0 12px', fontSize: 9.5, letterSpacing: '.18em', textTransform: 'uppercase', color: 'var(--faint)' }}>Activity log · append-only</div>
      <div style={{ borderLeft: '1px solid var(--line)', marginLeft: 5, paddingLeft: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {mine.length ? [...mine].reverse().map((a) => (
          <div key={a.id} style={{ position: 'relative' }}>
            <span style={{ position: 'absolute', left: -21, top: 5, width: 9, height: 9, borderRadius: '50%', background: EVENT_CLASS[String(a.event)] ?? 'var(--raise)', border: '2px solid var(--surface)' }} />
            <b style={{ fontSize: 13.5, fontWeight: 500, textTransform: 'capitalize' }}>{String(a.event).replace(/_/g, ' ')}</b>
            <span className="mono" style={{ fontSize: 11, color: 'var(--faint)', display: 'block', marginTop: 1 }}>{utcToWallTime(a.created_at, timezone)?.replace('T', ' ') ?? ''}</span>
            {a.note && <div style={{ fontSize: 12.5, color: 'var(--dim)', marginTop: 4, fontStyle: 'italic' }}>{a.note}</div>}
          </div>
        )) : <p style={{ color: 'var(--faint)', fontSize: 13 }}>No activity yet.</p>}
      </div>
      {task.recurrence !== 'none' && (
        <div className="mono" style={{ margin: '22px 0 12px', fontSize: 9.5, letterSpacing: '.18em', textTransform: 'uppercase', color: 'var(--faint)' }}>Series</div>
      )}
    </div>
  );

  return (
    <>
      <aside
        className="panel on"
        aria-label="Task detail"
        role="dialog"
        aria-modal="true"
        onTouchStart={onSheetTouchStart}
        onTouchMove={onSheetTouchMove}
        onTouchEnd={onSheetTouchEnd}
        onTouchCancel={onSheetTouchEnd}
        style={{
          padding: 0,
          transform: dragY ? `translateY(${dragY}px)` : undefined,
          transition: dragY ? 'none' : 'transform .22s ease',
        }}
      >
        <div className="grip" onTouchStart={onSheetTouchStart} onTouchMove={onSheetTouchMove} onTouchEnd={onSheetTouchEnd}>
          <div className="bar" />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '16px 18px', borderBottom: '1px solid var(--line-soft)' }}>
          <span className="mono" style={{ fontSize: 10.5, letterSpacing: '.18em', textTransform: 'uppercase', color: 'var(--faint)' }}>
            T{task.id} · {task.status}
          </span>
          <span style={{ flex: 1 }} />
          <button
            aria-label="Close detail"
            onClick={onClose}
            style={{ width: 29, height: 29, borderRadius: 8, display: 'grid', placeItems: 'center', color: 'var(--faint)', background: 'none', border: 0, cursor: 'pointer' }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div ref={bodyRef} className="sheet-body" style={{ padding: 18 }}>{body}</div>
      </aside>
    </>
  );
}