import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { catColor, daysOpen, useCompleteTask } from './TaskRow';
import { TaskDrawer } from './TaskDrawer';
import type { Task } from '../lib/types';
import type { Category } from '../lib/types';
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
  const [openId, setOpenId] = useState<number | null>(null);
  const { timezone } = useUser();
  const today = todayInZone(new Date(), timezone);

  useEffect(() => {
    if (open) {
      setQuery(initialQuery);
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
  const complete = useCompleteTask();

  const catMap = useMemo(
    () => new Map((categories.data ?? []).map((c) => [c.id, c])),
    [categories.data],
  );

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const tasks = all.data ?? [];
    if (!q) return tasks;
    return tasks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        (catMap.get(t.category_id ?? -1)?.name ?? '').toLowerCase().includes(q) ||
        (t.notes ?? '').toLowerCase().includes(q) ||
        (t.abandoned_reason ?? '').toLowerCase().includes(q),
    );
  }, [all.data, query, catMap]);

  const openTask = openId ? (all.data ?? []).find((t) => t.id === openId) ?? null : null;

  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => {
      document.getElementById('search-palette-input')?.focus();
    }, 60);
    return () => window.clearTimeout(id);
  }, [open]);

  if (!open) return null;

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
          <button className="btn ghost sm" onClick={onClose}>Esc</button>
        </div>
        <div className="search-results">
          {all.isLoading && <p className="empty">Loading ledger…</p>}
          {all.isError && (
            <div className="empty">
              Could not load. <button className="btn" onClick={() => void all.refetch()}>Retry</button>
            </div>
          )}
          {!all.isLoading && !all.isError && results.length === 0 && (
            <div className="empty">No matches in the ledger.</div>
          )}
          {results.map((t) => {
            const cat = t.category_id ? catMap.get(t.category_id) : undefined;
            const closed = t.status === 'done' || t.status === 'abandoned' || t.status === 'skipped';
            return (
              <div
                className="row search-row"
                key={t.id}
                onClick={() => setOpenId(t.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter') setOpenId(t.id); }}
              >
                {!closed ? (
                  <button
                    className="tick"
                    aria-label={`Complete ${t.title}`}
                    onClick={(e) => { e.stopPropagation(); complete.mutate(t.id); }}
                  >
                    <span className="tick-circle">✓</span>
                  </button>
                ) : (
                  <span className={`tick-circle static ${t.status === 'abandoned' ? 'ab' : ''}`} aria-hidden="true">
                    {t.status === 'done' ? '✓' : '✕'}
                  </span>
                )}
                <div className="body">
                  <div className="t-line">
                    {t.priority === 'flag' && <span className="t-flag" aria-label="flagged">⚑</span>}
                    <span className="t-title">{t.title}</span>
                    <span className={`badge ${t.status === 'abandoned' ? 'ab' : t.status === 'done' ? 'def' : 'sk'}`}>{t.status}</span>
                  </div>
                  <div className="t-sub">
                    {cat && (
                      <span className="t-cat">
                        <span className="cat-dot" style={{ background: catColor(cat) }} />
                        <span className="cat-name">{cat.name}</span>
                      </span>
                    )}
                    {t.due_at && <span>{t.due_at}</span>}
                    <span className="t-age">{daysOpen(t, today, timezone)}d open</span>
                    {t.recurrence !== 'none' && <span className="badge rec">{t.recurrence}</span>}
                  </div>
                  {t.status === 'abandoned' && t.abandoned_reason && (
                    <div className="reason">“{t.abandoned_reason}”</div>
                  )}
                  {t.notes && <div className="t-note-preview">{t.notes.split('\n')[0]}</div>}
                </div>
              </div>
            );
          })}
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
