import type { CSSProperties } from 'react';
import type { CalendarItem } from '../../lib/calendar';
import type { Category } from '../../lib/types';
import { useTimeFormat } from '../../lib/timefmt';
import { fmtClock } from '../../lib/timefmt';
import { STATUS_GLYPH, STATUS_LABEL, categoryColor, eventAriaLabel } from './format';

export function EventCard({
  item,
  categories,
  onOpen,
  style,
  variant = 'card',
}: {
  item: CalendarItem;
  categories: Map<number, Category>;
  onOpen: (item: CalendarItem) => void;
  style?: CSSProperties;
  variant?: 'card' | 'month';
}) {
  useTimeFormat(); // repaint when the 12h/24h preference changes
  const label = eventAriaLabel(item, categories);
  const status = STATUS_LABEL[item.status] ?? item.status;
  const time = item.time ? `${fmtClock(item.time)} ` : '';
  const cls = [
    'cal-ev',
    `st-${item.status}`,
    item.kind === 'history' ? 'is-hist' : '',
    item.kind === 'projection' ? 'is-proj' : '',
    variant === 'month' ? 'cal-ev-month' : '',
  ].filter(Boolean).join(' ');

  return (
    <button
      type="button"
      className={cls}
      style={{ ['--cc' as string]: categoryColor(categories, item.category_id), ...style }}
      aria-label={label}
      title={label}
      data-key={item.key}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(item);
      }}
    >
      <b>
        <span className="cal-glyph" aria-hidden="true">{STATUS_GLYPH[item.status] ?? '•'}</span> {item.title}
      </b>
      <small>
        {time}
        {item.kind === 'history' ? 'History: ' : ''}
        {status}
        {item.kind !== 'projection' && item.task.recurrence !== 'none' ? ' ↻' : ''}
      </small>
    </button>
  );
}
