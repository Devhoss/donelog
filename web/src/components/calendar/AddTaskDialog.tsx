import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Category, CreateTaskInput, Recurrence, RecurrenceAnchor } from '../../lib/types';
import { newClientOpId } from '../../lib/parse';
import { wallTimeToUtc } from '../../lib/timezone';
import { useTimeFormat } from '../../lib/timefmt';
import { createCapturedTask } from '../Capture';
import { Dialog } from './Dialog';
import { IconX } from '../icons';

export interface AddTaskDraft {
  date: string;
  time?: string;
}

export function AddTaskDialog({
  initialDate,
  initialTime,
  categories,
  defaultCategoryId,
  timezone,
  onClose,
  onCreated,
}: {
  initialDate: string;
  initialTime?: string;
  categories: Category[];
  defaultCategoryId?: number | null;
  timezone: string;
  onClose: () => void;
  onCreated: (result: { kind: 'saved' | 'offline'; date: string | null; title: string }) => void;
}) {
  const qc = useQueryClient();
  const timeFormat = useTimeFormat();
  const clockLang = timeFormat === '12h' ? 'en-US' : 'en-GB';
  const visibleCategories = categories.filter((c) => !c.archived);
  const defaultCat = defaultCategoryId != null && visibleCategories.some((c) => c.id === defaultCategoryId) ? String(defaultCategoryId) : '';

  const [title, setTitle] = useState('');
  const [date, setDate] = useState(initialDate);
  const [time, setTime] = useState(initialTime ?? '');
  const [categoryId, setCategoryId] = useState(defaultCat);
  const [flagged, setFlagged] = useState(false);
  const [recurrence, setRecurrence] = useState<Recurrence>('none');
  const [anchor, setAnchor] = useState<RecurrenceAnchor>('fixed');
  const [endDate, setEndDate] = useState('');
  const [remind, setRemind] = useState(false);
  const [remindAt, setRemindAt] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);

  const repeats = recurrence !== 'none';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Give the task a title.');
      titleRef.current?.focus();
      return;
    }
    if (repeats && endDate && date && endDate < date) {
      setError('The series end date cannot be before the first date.');
      return;
    }
    setBusy(true);
    setError('');
    const clientOpId = newClientOpId();
    const input: CreateTaskInput = {
      client_op_id: clientOpId,
      title: cleanTitle,
      ...(date ? { due_at: date } : {}),
      ...(time ? { due_time: time } : {}),
      ...(categoryId ? { category_id: Number(categoryId) } : {}),
      ...(flagged ? { priority: 'flag' as const } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      ...(repeats ? { recurrence, recurrence_anchor: anchor } : {}),
      ...(repeats && endDate ? { recurrence_end_date: endDate } : {}),
      ...(remind ? { reminder_enabled: true } : {}),
      ...(remind && remindAt ? { remind_at: wallTimeToUtc(remindAt, timezone) } : {}),
    };
    try {
      const outcome = await createCapturedTask(input, clientOpId, qc);
      if (outcome.kind === 'stale') {
        setBusy(false);
        return;
      }
      if (outcome.kind === 'saved' || outcome.kind === 'offline') {
        await qc.invalidateQueries({ queryKey: ['calendar'] });
        onCreated({ kind: outcome.kind, date: date || null, title: cleanTitle });
        return;
      }
      const err = outcome.error as { status?: number; body?: string } | null;
      if (err?.status === 401) setError('Session expired — log in again.');
      else if (err?.status === 400 && err.body) setError(err.body);
      else setError('Could not save that task.');
      setBusy(false);
    } catch {
      setError('Could not save that task.');
      setBusy(false);
    }
  };

  return (
    <Dialog label="Add task" labelledBy="cal-add-title" onClose={onClose} className="cal-modal">
      <form onSubmit={(e) => void submit(e)} noValidate>
        <div className="cal-dialog-head">
          <h2 id="cal-add-title">Add task</h2>
          <button type="button" className="cal-x" aria-label="Close add task" onClick={onClose}>
            <IconX />
          </button>
        </div>
        <div className="cal-dialog-body">
          <div className="field">
            <label htmlFor="cal-add-title-input">Title</label>
            <input
              id="cal-add-title-input"
              ref={titleRef}
              data-autofocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="What needs doing?"
              autoComplete="off"
            />
          </div>

          <div className="cal-form-grid">
            <div className="field">
              <label htmlFor="cal-add-date">Date</label>
              <input id="cal-add-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="cal-add-time">Time · optional</label>
              <input id="cal-add-time" type="time" lang={clockLang} value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="cal-add-cat">Category</label>
              <select id="cal-add-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">— none —</option>
                {visibleCategories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="cal-add-rec">Repeat</label>
              <select id="cal-add-rec" value={recurrence} onChange={(e) => setRecurrence(e.target.value as Recurrence)}>
                <option value="none">Never</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
              </select>
            </div>
          </div>

          {repeats && (
            <div className="cal-form-grid">
              <div className="field">
                <label htmlFor="cal-add-anchor">Repeat from</label>
                <select id="cal-add-anchor" value={anchor} onChange={(e) => setAnchor(e.target.value as RecurrenceAnchor)}>
                  <option value="fixed">Fixed schedule</option>
                  <option value="completion">Completion date</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="cal-add-end">End date · optional</label>
                <input id="cal-add-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              </div>
            </div>
          )}

          <div className="cal-add-flags">
            <label className="cal-check">
              <input type="checkbox" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} />
              Flag urgent
            </label>
            <label className="cal-check">
              <input type="checkbox" checked={remind} onChange={(e) => setRemind(e.target.checked)} />
              Remind me
            </label>
          </div>

          {remind && (
            <div className="field">
              <label htmlFor="cal-add-remind">Remind at · optional ({timezone})</label>
              <input
                id="cal-add-remind"
                type="datetime-local"
                lang={clockLang}
                value={remindAt}
                onChange={(e) => setRemindAt(e.target.value)}
              />
              <p className="cal-hint">Left empty, the reminder fires at the due time, or 09:00 local when no time is set.</p>
            </div>
          )}

          <div className="field">
            <label htmlFor="cal-add-notes">Notes</label>
            <textarea id="cal-add-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Details that would otherwise live in memos…" />
          </div>

          {error && <p className="err" role="alert">{error}</p>}
        </div>
        <div className="cal-dialog-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Adding…' : 'Add task'}</button>
        </div>
      </form>
    </Dialog>
  );
}
