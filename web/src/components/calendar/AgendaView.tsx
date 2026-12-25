import type { CalendarItem } from '../../lib/calendar';
import type { Category } from '../../lib/types';
import { EventCard } from './EventCard';
import { fmtAgendaDay, fmtDayLong } from './format';

export function AgendaView({
  from,
  to,
  items,
  today,
  categories,
  onOpenItem,
  onOpenDay,
  onEarlier,
  onLater,
  emptyText = 'No matching tasks in this range. Change the filters or search, or browse earlier or later.',
}: {
  from: string;
  to: string;
  items: CalendarItem[];
  today: string;
  categories: Map<number, Category>;
  onOpenItem: (item: CalendarItem) => void;
  onOpenDay: (date: string) => void;
  onEarlier?: () => void;
  onLater?: () => void;
  emptyText?: string;
}) {
  const grouped = new Map<string, CalendarItem[]>();
  for (const item of items) {
    if (item.date < from || item.date > to) continue;
    const list = grouped.get(item.date);
    if (list) list.push(item);
    else grouped.set(item.date, [item]);
  }
  const dates = [...grouped.keys()].sort();

  return (
    <div className="cal-agenda">
      {onEarlier && (
        <div className="cal-agenda-more">
          <button type="button" className="btn sm" onClick={onEarlier}>Show earlier</button>
        </div>
      )}
      {dates.length === 0 && (
        <p className="cal-note" role="status">{emptyText}</p>
      )}
      {dates.map((d) => {
        const list = grouped.get(d)!;
        return (
          <section key={d} className="cal-agday" aria-label={fmtDayLong(d)}>
            <div className="cal-agdate">
              <button
                type="button"
                className={`cal-num${d === today ? ' is-today' : ''}`}
                onClick={() => onOpenDay(d)}
                aria-label={`Open ${fmtDayLong(d)} in day view`}
              >
                {fmtAgendaDay(d)}
              </button>
            </div>
            <div className="cal-agevents">
              {list.map((i) => (
                <EventCard key={i.key} item={i} categories={categories} onOpen={onOpenItem} />
              ))}
            </div>
          </section>
        );
      })}
      {onLater && (
        <div className="cal-agenda-more">
          <button type="button" className="btn sm" onClick={onLater}>Show later</button>
        </div>
      )}
    </div>
  );
}
