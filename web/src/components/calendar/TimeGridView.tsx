import type { CalendarItem } from '../../lib/calendar';
import type { Category } from '../../lib/types';
import { fmtClock, useTimeFormat } from '../../lib/timefmt';
import { EventCard } from './EventCard';
import { dayNumber, fmtDayLong, layoutTimedDay, minutesToHHMM, parseHM, weekdayShort } from './format';

const HOUR_HEIGHT = 56;
const SLOT_MINUTES = 30;

export function TimeGridView({
  days,
  items,
  today,
  nowMinutes,
  categories,
  onOpenItem,
  onDayClick,
  onEmptySlot,
}: {
  days: string[];
  items: CalendarItem[];
  today: string;
  nowMinutes: number;
  categories: Map<number, Category>;
  onOpenItem: (item: CalendarItem) => void;
  onDayClick: (date: string) => void;
  onEmptySlot: (date: string, minutes: number | null) => void;
}) {
  useTimeFormat();
  const singleDay = days.length === 1;
  const maxLanes = singleDay ? null : 2;
  const hours = Array.from({ length: 24 }, (_, i) => i * 60);
  const nowLabel = minutesToHHMM(nowMinutes);

  return (
    <div className={`cal-tl${singleDay ? ' is-day' : ' is-week'}`} style={{ ['--n' as string]: days.length }}>
      <div className="cal-tl-head">
        <div className="cal-cols cal-head-row">
          <span className="cal-corner" aria-hidden="true" />
          {days.map((d) => (
            <div key={d} className={`cal-dayhead${d === today ? ' is-today' : ''}`}>
              <button type="button" onClick={() => onDayClick(d)} aria-label={`Open day view for ${fmtDayLong(d)}`}>
                <span className="cal-dow">{weekdayShort(d)}</span>
                <span className="cal-dnum">{dayNumber(d)}</span>
              </button>
            </div>
          ))}
        </div>
        <div className="cal-cols cal-allrow">
          <span className="cal-alllabel">Date-only</span>
          {days.map((d) => {
            const allDay = items.filter((i) => i.date === d && !i.time);
            return (
              <div key={d} className="cal-all" aria-label={`Date-only tasks on ${fmtDayLong(d)}`}>
                {allDay.map((i) => (
                  <EventCard key={i.key} item={i} categories={categories} onOpen={onOpenItem} />
                ))}
                {singleDay && allDay.length === 0 && <span className="cal-muted">No date-only tasks</span>}
              </div>
            );
          })}
        </div>
      </div>

      <div className="cal-cols cal-tl-body">
        <div className="cal-hours" aria-hidden="true">
          {hours.map((m) => (
            <div key={m} className="cal-hr">{fmtClock(minutesToHHMM(m))}</div>
          ))}
        </div>
        {days.map((d) => {
          const timed = items.filter((i) => i.date === d && i.time);
          const layout = layoutTimedDay(timed, maxLanes);
          const isToday = d === today;
          return (
            <div
              key={d}
              className="cal-col"
              data-date={d}
              onClick={(e) => {
                const target = e.target as HTMLElement;
                if (target.closest('button')) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const y = e.clientY - rect.top;
                const slot = Math.floor(y / (HOUR_HEIGHT / (60 / SLOT_MINUTES)));
                const minutes = Math.max(0, Math.min(24 * 60 - SLOT_MINUTES, slot * SLOT_MINUTES));
                onEmptySlot(d, minutes);
              }}
            >
              {layout.placed.map((p) => (
                <EventCard
                  key={p.item.key}
                  item={p.item}
                  categories={categories}
                  onOpen={onOpenItem}
                  style={{
                    top: `${(parseHM(p.item.time!) * HOUR_HEIGHT) / 60}px`,
                    left: `calc(${(p.lane / p.lanes) * 100}% + 1px)`,
                    width: `calc(${100 / p.lanes}% - 3px)`,
                  }}
                />
              ))}
              {layout.overflow.length > 0 && layout.overflowTop !== undefined && (
                <button
                  type="button"
                  className="cal-more-btn"
                  style={{ top: `${(layout.overflowTop * HOUR_HEIGHT) / 60 + 22}px` }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDayClick(d);
                  }}
                  aria-label={`${layout.overflow.length} more task${layout.overflow.length === 1 ? '' : 's'} on ${fmtDayLong(d)} — open day view`}
                >
                  +{layout.overflow.length}
                </button>
              )}
              {isToday && (
                <div
                  className="cal-now"
                  style={{ top: `${(nowMinutes * HOUR_HEIGHT) / 60}px` }}
                  role="img"
                  aria-label={`Current time ${fmtClock(nowLabel)}`}
                >
                  <span aria-hidden="true">{fmtClock(nowLabel)}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
