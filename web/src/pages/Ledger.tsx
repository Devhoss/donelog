import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { takePendingMonth } from '../lib/ledger-focus';
import type { Category, Task } from '../lib/types';
import { useUser } from '../lib/user';
import { monthKeyInZone, todayInZone } from '../lib/timezone';
import { IconCheck, IconX } from '../components/icons';
import { TaskDrawer } from '../components/TaskDrawer';

type Filter = 'all' | 'done' | 'abandoned' | 'skipped';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function monthLabel(key: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : key;
}

function monthShort(key: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  return m ? `${MONTHS[Number(m[2]) - 1].slice(0, 3)} ${m[1]}` : key;
}

function dayLabel(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1].slice(0, 3)}`;
}

function timeLabel(iso: string | undefined, timezone: string): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: timezone, hour12: false }).format(new Date(iso));
}

function stampOf(t: Task): string | undefined {
  return t.completed_at ?? t.abandoned_at ?? (t.status === 'skipped' ? t.updated_at : undefined);
}

export function Ledger({ onOpenTask, onRecorded }: { onOpenTask?: (id: number) => void; onRecorded?: (task: Task) => void } = {}) {
  const { timezone } = useUser();
  const [filter, setFilter] = useState<Filter>('all');
  const [month, setMonth] = useState<string | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);

  const all = useQuery({ queryKey: ['tasks', 'all'], queryFn: () => api.listTasks('all').then((r) => r.tasks) });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories().then((r) => r.categories) });

  useEffect(() => {
    const carried = takePendingMonth();
    if (carried) {
      setMonth(carried);
      setFilter('all');
    }
    const onFocus = (e: Event) => {
      const d = (e as CustomEvent<{ month?: string }>).detail;
      if (d?.month) {
        setMonth(d.month);
        setFilter('all');
      }
    };
    window.addEventListener('donelog:focus-month', onFocus);
    return () => window.removeEventListener('donelog:focus-month', onFocus);
  }, []);

  const catMap = useMemo(() => new Map((categories.data ?? []).map((c) => [c.id, c])), [categories.data]);

  const closed = useMemo(
    () => (all.data ?? []).filter((t) => t.status === 'done' || t.status === 'abandoned' || t.status === 'skipped'),
    [all.data],
  );

  const months = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of closed) {
      const stamp = stampOf(t);
      const key = stamp ? monthKeyInZone(stamp, timezone) : null;
      if (key) m.set(key, (m.get(key) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [closed, timezone]);

  const kindCount = (k: Filter) => (k === 'all' ? closed.length : closed.filter((t) => t.status === k).length);

  const filtered = useMemo(() => {
    return closed.filter((t) => {
      if (filter !== 'all' && t.status !== filter) return false;
      const stamp = stampOf(t);
      if (month && (!stamp || monthKeyInZone(stamp, timezone) !== month)) return false;
      return true;
    });
  }, [closed, filter, month, timezone]);

  const grouped = useMemo(() => {
    const m = new Map<string, Task[]>();
    for (const t of filtered) {
      const stamp = stampOf(t);
      const key = stamp ? monthKeyInZone(stamp, timezone) ?? 'undated' : 'undated';
      m.set(key, [...(m.get(key) ?? []), t]);
    }
    return [...m.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([key, items]) => ({
        key,
        items: items.sort((a, b) => (stampOf(b) ?? '').localeCompare(stampOf(a) ?? '')),
      }));
  }, [filtered, timezone]);

  const openTask = openId ? (all.data ?? []).find((t) => t.id === openId) ?? null : null;
  const todayKey = todayInZone(new Date(), timezone);

  return (
    <div className="ledger">
      <header className="pagehead">
        <span className="kick">The permanent record</span>
        <h1>The Ledger</h1>
        <p className="lede">Nothing is deleted. Every check-off writes a line.</p>
        <div className="chiprow" aria-label="Record filter">
          {([
            ['done', 'Recorded'],
            ['abandoned', 'Abandoned'],
            ['all', 'Everything'],
          ] as [Filter, string][]).map(([k, label]) => (
            <button key={k} className="chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>
              {label} <span className="n">{kindCount(k)}</span>
            </button>
          ))}
          {filter === 'skipped' && (
            <button className="chip" aria-pressed onClick={() => setFilter('all')}>
              Skipped <span className="n">{kindCount('skipped')}</span> <span className="x">×</span>
            </button>
          )}
        </div>
        {months.length > 0 && (
          <div className="chiprow months">
            <button className="chip" aria-pressed={!month} onClick={() => setMonth(null)}>
              All months
            </button>
            {months.slice(0, 5).map(([k, n]) => (
              <button key={k} className="chip" aria-pressed={month === k} onClick={() => setMonth(month === k ? null : k)}>
                {monthShort(k)} <span className="n">{n}</span>
              </button>
            ))}
          </div>
        )}
      </header>

      {all.isLoading && <p style={{ color: 'var(--faint)', padding: '22px 2px' }}>Loading the record…</p>}

      {!all.isLoading && filtered.length === 0 && (
        <div className="empty">
          <div className="stamp"><IconCheck /></div>
          <h3>No lines yet</h3>
          <p>Recording a task writes a permanent, timestamped line here. Nothing is ever deleted.</p>
        </div>
      )}

      {grouped.map((g) => (
        <section key={g.key}>
          <div className="month-h">
            <b>{g.key === 'undated' ? 'No date' : monthLabel(g.key)}</b>
            <span>{g.items.length} {g.items.length === 1 ? 'line' : 'lines'}</span>
            <span className="rule" />
          </div>
          {g.items.map((t) => {
            const stamp = stampOf(t);
            const cat: Category | undefined = catMap.get(t.category_id ?? -1);
            const dayKey = stamp ? stamp.slice(0, 10) : '';
            const dateLabel = dayKey ? `${Number(dayKey.slice(8, 10))} ${MONTHS[Number(dayKey.slice(5, 7)) - 1].slice(0, 3)}` : '';
            return (
              <button
                key={t.id}
                className="lrow"
                onClick={() => (onOpenTask ? onOpenTask(t.id) : setOpenId(t.id))}
              >
                <span className={`ltick ${t.status === 'abandoned' ? 'ab' : t.status === 'skipped' ? 'sk' : ''}`} aria-hidden="true">
                  {t.status === 'done' ? <IconCheck /> : <IconX />}
                </span>
                <span className="tb">
                  <span className={`tt${t.status === 'done' ? '' : ' abandoned'}`}>{t.title}</span>
                  <span className="tm">
                    {cat && (
                      <>
                        <span className="cdot" style={{ background: cat.color }} />
                        <span className="cat">{cat.name}</span>
                        <span>·</span>
                      </>
                    )}
                    {stamp && <span>{timeLabel(stamp, timezone)}</span>}
                    {t.recurrence !== 'none' && <span>· {t.recurrence}</span>}
                    {dayKey === todayKey && <span style={{ color: 'var(--accent)' }}>· today</span>}
                  </span>
                  {t.status === 'abandoned' && t.abandoned_reason && <span className="reason">“{t.abandoned_reason}”</span>}
                </span>
                <span className="when">{dateLabel}</span>
              </button>
            );
          })}
        </section>
      ))}

      {!onOpenTask && openTask && (
        <TaskDrawer
          task={openTask}
          categories={categories.data ?? []}
          onClose={() => setOpenId(null)}
          onChanged={() => {
            void all.refetch();
            if (onRecorded) onRecorded(openTask);
          }}
        />
      )}
    </div>
  );
}
