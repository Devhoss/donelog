import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { catColor, daysOpen, shortDate } from './TaskRow';
import { TaskDrawer } from './TaskDrawer';
import type { Task } from '../lib/types';
import { useUser } from '../lib/user';
import { todayInZone } from '../lib/timezone';

export function SearchPalette({
  open,
  initialQuery,
  onClose,
}: {
  open: boolean;
  initialQuery: string;
  onClose: () => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [chip, setChip] = useState<number | 'flagged' | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const { timezone } = useUser();
  const today = todayInZone(new Date(), timezone);

  useEffect(() => {
    if (open) {
      setQuery(initialQuery);
      setChip(null);
      setOpenId(null);
    }
  }, [open, initialQuery]);

  const all = useQuery({
    queryKey: ['tasks', 'all'],
    queryFn: () => api.listTasks('all').then((r) => r.tasks),
    enabled: open,
  });
  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.listCategories().then((r) => r.categories),
    enabled: open,
  });

  const catMap = useMemo(
    () => new Map((categories.data ?? []).map((c) => [c.id, c])),
    [categories.data],
  );

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    let tasks = all.data ?? [];
    if (chip === 'flagged') tasks = tasks.filter((t) => t.priority === 'flag');
    else if (typeof chip === 'number') tasks = tasks.filter((t) => t.category_id === chip);
    if (!q) return tasks;
    return tasks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        (catMap.get(t.category_id ?? -1)?.name ?? '').toLowerCase().includes(q) ||
        (t.notes ?? '').toLowerCase().includes(q) ||
        (t.abandoned_reason ?? '').toLowerCase().includes(q),
    );
  }, [all.data, query, catMap, chip]);

  const openRows = results.filter((t) => t.status === 'open' || t.status === 'deferred');
  const ledgerRows = results.filter((t) => t.status !== 'open' && t.status !== 'deferred');

  const openTask = openId ? (all.data ?? []).find((t) => t.id === openId) ?? null : null;

  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => {
      document.getElementById('search-palette-input')?.focus();
    }, 60);
    return () => window.clearTimeout(id);
  }, [open]);

  if (!open) return null;

  const row = (t: Task) => {
    const cat = t.category_id ? catMap.get(t.category_id) : undefined;
    const right = t.due_at
      ? shortDate(t.due_at)
      : t.status === 'done' && t.completed_at
        ? shortDate(t.completed_at.slice(0, 10))
        : 'someday';
    return (
      <button
        key={t.id}
        className="srow"
        onClick={() => setOpenId(t.id)}
        aria-label={`Open ${t.title}`}
      >
        <i className="sdot" style={{ background: cat ? catColor(cat) : 'var(--faint)' }} aria-hidden="true" />
        <span className="stit">
          <span className="stitle">{t.title}</span>
          <span className="smeta">
            {cat ? `${cat.name} · ` : ''}
            {daysOpen(t, today, timezone)}d open
          </span>
        </span>
        <span className="sdate">{right}</span>
      </button>
    );
  };

  return (
    <div className="search-overlay" onClick={onClose}>
      <div
        className="search-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Search the whole ledger"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="search-head">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
          <input
            id="search-palette-input"
            type="text"
            role="searchbox"
            name="donelog-ledger-search"
            autoComplete="off"
            data-lpignore="true"
            data-1p-ignore="true"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
            }}
            placeholder="Search the whole ledger…"
            aria-label="Search the whole ledger"
          />
          <button className="sclose" onClick={onClose} aria-label="Close search">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        <div className="search-body">
          <div className="schips">
            <button
              className={`chip${chip === 'flagged' ? ' on' : ''}`}
              onClick={() => setChip(chip === 'flagged' ? null : 'flagged')}
            >
              flagged
            </button>
            {(categories.data ?? []).filter((c) => !c.archived).map((c) => (
              <button
                key={c.id}
                className={`chip${chip === c.id ? ' on' : ''}`}
                onClick={() => setChip(chip === c.id ? null : c.id)}
              >
                #{c.name}
              </button>
            ))}
          </div>

          {all.isLoading && <p className="empty">Loading ledger…</p>}
          {all.isError && (
            <div className="empty">
              Could not load. <button className="btn" onClick={() => void all.refetch()}>Retry</button>
            </div>
          )}
          {!all.isLoading && !all.isError && results.length === 0 && (
            <div className="empty">No matches in the ledger.</div>
          )}

          {openRows.length > 0 && (
            <>
              <h5 className="sgroup">Open</h5>
              {openRows.map(row)}
            </>
          )}
          {ledgerRows.length > 0 && (
            <>
              <h5 className="sgroup">In the ledger</h5>
              {ledgerRows.map(row)}
            </>
          )}
        </div>

        {openTask && (
          <TaskDrawer
            task={openTask}
            categories={categories.data ?? []}
            onClose={() => setOpenId(null)}
            onChanged={() => void all.refetch()}
          />
        )}
      </div>
    </div>
  );
}
