import type { CalendarItem } from '../../lib/calendar';
import type { Category } from '../../lib/types';
import { EventCard } from './EventCard';
import { STATUS_GLYPH, categoryColor, dayNumber, fmtDayLong, isoParts, monthGridDates, weekdayShort } from './format';

export function MonthView({
  cursor,
  weekStart,
  items,
  today,
  selected,
  categories,
  onOpenItem,
  onOpenDay,
}: {
  cursor: string;
  weekStart: number;
  items: CalendarItem[];
  today: string;
  selected: string;
  categories: Map<number, Category>;
  onOpenItem: (item: CalendarItem) => void;
  onOpenDay: (date: string) => void;
}) {
  const days = monthGridDates(cursor, weekStart);
  const monthIndex = isoParts(cursor).month;
  const head = days.slice(0, 7);

  return (
    <div className="cal-month">
      <div className="cal-month-head" aria-hidden="true">
        {head.map((d) => (
          <span key={d}>{weekdayShort(d)}</span>
        ))}
      </div>
      <div className="cal-month-grid">
        {days.map((d) => {
          const dayItems = items.filter((i) => i.date === d);
          const out = isoParts(d).month !== monthIndex;
          const cls = ['cal-cell', out ? 'is-out' : '', d === today ? 'is-today' : '', d === selected ? 'is-sel' : ''].filter(Boolean).join(' ');
          const words = `${dayItems.length} item${dayItems.length === 1 ? '' : 's'}`;
          return (
            <div key={d} className={cls} onClick={() => onOpenDay(d)}>
              <button
                type="button"
                className="cal-cellnum"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenDay(d);
                }}
                aria-label={`Open ${fmtDayLong(d)} — ${words}`}
              >
                {dayNumber(d)}
              </button>

              <div className="cal-cell-events">
                {dayItems.slice(0, 3).map((i) => (
                  <EventCard key={i.key} item={i} categories={categories} onOpen={onOpenItem} variant="month" />
                ))}
                {dayItems.length > 3 && (
                  <button
                    type="button"
                    className="cal-cell-more"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenDay(d);
                    }}
                    aria-label={`${dayItems.length - 3} more on ${fmtDayLong(d)} — open day view`}
                  >
                    +{dayItems.length - 3} more
                  </button>
                )}
              </div>

              {dayItems.length > 0 && (
                <button
                  type="button"
                  className="cal-cell-dots"
                  tabIndex={-1}
                  aria-hidden="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenDay(d);
                  }}
                >
                  <span className="cal-dots">
                    {dayItems.slice(0, 2).map((i) => (
                      <span key={i.key} style={{ color: categoryColor(categories, i.category_id) }}>
                        {STATUS_GLYPH[i.status] ?? '•'}
                      </span>
                    ))}
                    {dayItems.length > 2 ? `+${dayItems.length - 2}` : ''}
                  </span>
                  <small>{dayItems.length}</small>
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
