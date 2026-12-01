import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { Category, Task } from '../lib/types';
import { useUser } from '../lib/user';
import { monthKeyInZone, todayInZone } from '../lib/timezone';
import { IconCheck, IconSearch, IconX } from '../components/icons';
import { TaskDrawer } from '../components/TaskDrawer';

type Filter = 'all' | 'done' | 'abandoned' | 'skipped';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function monthLabel(key: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : key;
}

function dayLabel(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1].slice(0, 3)}`;
}

function timeLabel(iso: string | undefined, timezone: string): string {
  if (!iso) return '';
  const parts = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: timezone, hour12: false }).format(new Date(iso));
  return parts;
}

function stampOf(t: Task): string | undefined {
  return t.completed_at ?? t.abandoned_at ?? (t.status === 'skipped' ? t.updated_at : undefined);
}

export function Ledger({ onOpenTask, onRecorded }: { onOpenTask?: (id: number) => void; onRecorded?: (task: Task) => void } = {}) {
  const { timezone } = useUser();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [month, setMonth] = useState<string | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);

  const all = useQuery({ queryKey: ['tasks', 'all'], queryFn: () => api.listTasks('all').then((r) => r.tasks) });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories().then((r) => r.categories) });

  useEffect(() => {
    const onFocus = (e: Event) => {
      const d = (e as CustomEvent<{ month?: string }>).detail;
      if (d?.month) setMonth(d.month);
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

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return closed.filter((t) => {
      if (filter !== 'all' && t.status !== filter) return false;
      const stamp = stampOf(t);
      if (month && (!stamp || monthKeyInZone(stamp, timezone) !== month)) return false;
      if (!needle) return true;
      return (
        t.title.toLowerCase().includes(needle) ||
        (catMap.get(t.category_id ?? -1)?.name ?? '').toLowerCase().includes(needle) ||
        (t.notes ?? '').toLowerCase().includes(needle) ||
        (t.abandoned_reason ?? '').toLowerCase().includes(needle)
      );
    });
  }, [closed, filter, month, q, timezone, catMap]);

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
    <div>
      <div className="chiprow" aria-label="Record filter">
        {([['all', 'Everything'], ['done', 'Recorded'], ['abandoned', 'Abandoned'], ['skipped', 'Skipped']] as [Filter, string][]).map(([k, label]) => (
          <button key={k} className="chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>
            {label}
          </button>
        ))}
        {month && (
          <button className="chip" aria-pressed onClick={() => setMonth(null)}>
            {monthLabel(month)} <span className="x">×</span>
          </button>
        )}
        <span className="spacer" />
        <span className="mono" style={{ fontSize: 10.5, color: 'var(--faint)' }}>
          {filtered.length} {filtered.length === 1 ? 'row' : 'rows'}
        </span>
      </div>

      <label
        className="searchbox"
        style={{ display: 'flex', alignItems: 'center', gap: 9, border: '1px solid var(--line)', borderRadius: 12, background: 'var(--bg2)', padding: '8px 11px', marginTop: 8 }}
      >
        <IconSearch width={15} height={15} />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search titles, categories, reasons, notes…"
          aria-label="Search the record"
          style={{ flex: 1, border: 0, background: 'none', color: 'var(--text)', fontSize: 14, outline: 'none' }}
        />
        {q && (
          <button className="icon-btn" aria-label="Clear search" onClick={() => setQ('')} style={{ width: 26, height: 26 }}>
            <IconX width={13} height={13} />
          </button>
        )}
      </label>

      {all.isLoading && <p style={{ color: 'var(--faint)', padding: '22px 2px' }}>Loading the record…</p>}

      {!all.isLoading && filtered.length === 0 && (
        <div className="empty">
          <div className="stamp"><IconCheck /></div>
          <h3>No rows yet</h3>
          <p>Recording a task writes a permanent, timestamped line here. Nothing is ever deleted.</p>
        </div>
      )}

      {grouped.map((g) => (
        <section key={g.key}>
          <div className="monthhead">
            <b>{g.key === 'undated' ? 'No date' : monthLabel(g.key)}</b>
            <span>{g.items.length} {g.items.length === 1 ? 'row' : 'rows'}</span>
            <span className="rule" />
          </div>
          {g.items.map((t) => {
            const stamp = stampOf(t);
            const cat: Category | undefined = catMap.get(t.category_id ?? -1);
            const day = stamp ? stamp.slice(0, 10) : '';
            return (
              <button
                key={t.id}
                className={`lrow${t.status === 'abandoned' ? ' ab' : ''}`}
                onClick={() => (onOpenTask ? onOpenTask(t.id) : setOpenId(t.id))}
              >
                <span className={`ltick ${t.status === 'abandoned' ? 'ab' : t.status === 'skipped' ? 'sk' : ''}`} aria-hidden="true">
                  {t.status === 'done' ? <IconCheck /> : <IconX />}
                </span>
                <span className="tb">
                  <span className="tt">{t.title}</span>
                  <span className="tm">
                    {cat && (
                      <>
                        <span className="cdot" style={{ width: 6, height: 6, borderRadius: '50%', background: cat.color }} />
                        {cat.name}
                        <span style={{ opacity: 0.5 }}>·</span>
                      </>
                    )}
                    {t.status}
                    {t.due_at && <><span style={{ opacity: 0.5 }}>·</span>due {dayLabel(t.due_at)}</>}
                    {t.recurrence !== 'none' && <><span style={{ opacity: 0.5 }}>·</span>{t.recurrence}</>}
                    {day === todayKey && <span style={{ color: 'var(--accent)' }}>· today</span>}
                  </span>
                  {t.status === 'abandoned' && t.abandoned_reason && <span className="reason">“{t.abandoned_reason}”</span>}
                </span>
                <span className="when">{stamp ? timeLabel(stamp, timezone) : ''}</span>
              </button>
            );
          })}
        </section>
      ))}

      {months.length > 0 && (
        <div className="hleg" style={{ justifyContent: 'flex-start', marginTop: 18 }}>
          months: {months.slice(0, 6).map(([k, n]) => (
            <button key={k} className="chip" style={{ marginLeft: 6 }} onClick={() => setMonth(month === k ? null : k)} aria-pressed={month === k}>
              {k} <span className="n">{n}</span>
            </button>
          ))}
        </div>
      )}

      {!onOpenTask && openTask && (
        <TaskDrawer
          task={openTask}
          categories={categories.data ?? []}
          onClose={() => setOpenId(null)}
          onChanged={() => {
            void all.refetch();
          }}
        />
      )}
    </div>
  );
}
