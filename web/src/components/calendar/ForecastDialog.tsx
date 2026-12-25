import type { CalendarItem } from '../../lib/calendar';
import type { Category } from '../../lib/types';
import { fmtClock } from '../../lib/timefmt';
import { Dialog } from './Dialog';
import { fmtDayLong, fmtDayShortYear } from './format';
import { IconX } from '../icons';

/**
 * Foreground panel for a projected recurrence: explains the assumption behind
 * the date and opens the current actionable occurrence. A projection can never
 * be completed, deferred, abandoned or skipped from here.
 */
export function ForecastDetail({
  item,
  today,
  categories,
}: {
  item: CalendarItem;
  today: string;
  categories: Category[];
}) {
  const task = item.task;
  const series = item.series;
  const recurrence = series?.recurrence ?? task.recurrence;
  const anchor = series?.recurrence_anchor ?? task.recurrence_anchor ?? 'fixed';
  const endDate = series?.recurrence_end_date ?? task.recurrence_end_date;
  const stopped = series?.series_stopped_at ?? task.series_stopped_at;
  const cat = item.category_id !== undefined ? categories.find((c) => c.id === item.category_id) : undefined;
  const provisional = !!item.provisional || anchor === 'completion';

  let assumption: string;
  if (anchor === 'completion') {
    if (task.status === 'deferred' && task.deferred_until) {
      assumption = `This assumes you complete the current occurrence on its deferred date (${fmtDayLong(task.deferred_until)}). Each later date assumes on-time completion.`;
    } else if (!task.due_at) {
      assumption = 'There is no due date to assume a completion from, so no reliable future date exists.';
    } else if (task.due_at < today) {
      assumption = `The current occurrence is overdue, so this assumes you complete it today (${fmtDayLong(today)}). Each later date assumes on-time completion.`;
    } else {
      assumption = `This assumes you complete the current occurrence on its due date (${fmtDayLong(task.due_at)}). Each later date assumes on-time completion.`;
    }
  } else {
    assumption = 'This forecast continues the fixed recurrence schedule from the latest saved occurrence.';
  }

  return (
    <div className="cal-detail">
      <p className="cal-eyebrow"><span aria-hidden="true">↻</span> Forecast · Projected</p>
      <h2 id="cal-forecast-title">{item.title}</h2>
      <p className="cal-detail-when">
        Estimated date: <strong>{fmtDayLong(item.date)}</strong>
        {item.time ? `, ${fmtClock(item.time)}` : ', no specific time'}
      </p>
      <p className="cal-detail-line">
        {cat && <span className="cal-legend-cat"><i style={{ background: cat.color }} aria-hidden="true" />{cat.name} · </span>}
        {recurrence} series · {anchor === 'completion' ? 'completion date' : 'fixed schedule'}
        {endDate ? ` · until ${fmtDayShortYear(endDate)}` : ' · no end date'}
        {stopped ? ' · series stopped' : ''}
      </p>
      <div className="cal-forecast-note" role="note">
        <strong>This is a forecast, not a saved task.</strong> Nothing is created or changed until an occurrence is saved.
        It is not in Today, Ledger, Review or exports, and it triggers no reminders.
      </div>
      <p className="cal-detail-assume">{assumption}</p>
      {provisional && <p className="cal-detail-line">Provisional date — based on assumed completion dates.</p>}
      <p className="cal-detail-src">
        Source recurring task: <strong>{task.title}</strong> (T{task.id}) — the current actionable occurrence
        {task.due_at ? `, due ${fmtDayShortYear(task.due_at)}` : ''}.
      </p>
    </div>
  );
}

export function ForecastDialog({
  item,
  today,
  categories,
  onClose,
  onOpenOccurrence,
}: {
  item: CalendarItem;
  today: string;
  categories: Category[];
  onClose: () => void;
  onOpenOccurrence: (taskId: number) => void;
}) {
  return (
    <Dialog label="Forecast details" labelledBy="cal-forecast-title" onClose={onClose} className="cal-modal">
      <div className="cal-dialog-head">
        <span className="cal-dialog-sp" />
        <button type="button" className="cal-x" aria-label="Close forecast" onClick={onClose}>
          <IconX />
        </button>
      </div>
      <div className="cal-dialog-body">
        <ForecastDetail item={item} today={today} categories={categories} />
      </div>
      <div className="cal-dialog-foot">
        <button type="button" className="btn" onClick={onClose}>Close</button>
        <button type="button" className="btn primary" data-autofocus onClick={() => onOpenOccurrence(item.task.id)}>
          Open current occurrence
        </button>
      </div>
    </Dialog>
  );
}
