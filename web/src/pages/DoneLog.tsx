import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { catColor, daysOpen } from '../components/TaskRow';
import { TaskDrawer } from '../components/TaskDrawer';
import type { Task } from '../lib/types';

type LogKind = 'done' | 'abandoned' | 'all';

function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[m - 1]} ${y}`;
}

export function DoneLog() {
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<number | null>(null);
  const [kind, setKind] = useState<LogKind>('done');
  const [monthFilter, setMonthFilter] = useState<string | null>(() => {
    try { return sessionStorage.getItem('donelog:logMonth'); } catch { return null; }
  });
  const [catFilter, setCatFilter] = useState<number | null>(null);

  useEffect(() => {
    const onFocus = (e: Event) => {
      const month = (e as CustomEvent<{ month: string }>).detail?.month;
      if (month) setMonthFilter(month);
    };
    window.addEventListener('donelog:focus-month', onFocus);
    return () => window.removeEventListener('donelog:focus-month', onFocus);
  }, []);

  const all = useQuery({ queryKey: ['tasks', 'all'], queryFn: () => api.listTasks('all').then((r) => r.tasks) });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories().then((r) => r.categories) });

  const catMap = useMemo(() => new Map((categories.data ?? []).map((c) => [c.id, c])), [categories.data]);

  const months = useMemo(() => {
    const set = new Set<string>();
    for (const t of all.data ?? []) {
      const m = (t.completed_at ?? t.abandoned_at ?? '').slice(0, 7);
      if (m) set.add(m);
    }
    return [...set].sort().reverse();
  }, [all.data]);

  const visible = useMemo(() => {
    let list = (all.data ?? []).filter((t) => t.status === 'done' || t.status === 'abandoned' || t.status === 'skipped');
    if (kind !== 'all') list = list.filter((t) => t.status === kind);
    if (catFilter) list = list.filter((t) => t.category_id === catFilter);
    if (monthFilter) {
      list = list.filter((t) => (t.completed_at ?? t.abandoned_at ?? '').slice(0, 7) === monthFilter);
    }
    return [...list].sort((a, b) =>
      (b.completed_at ?? b.abandoned_at ?? '').localeCompare(a.completed_at ?? a.abandoned_at ?? ''),
    );
  }, [all.data, kind, monthFilter, catFilter]);

  const openTask = openId ? (all.data ?? []).find((t) => t.id === openId) ?? null : null;

  return (
    <div>
      <div className="toolbar" style={{ marginTop: 0 }}>
        <div className="seg" role="tablist" aria-label="Log kind">
          <button role="tab" data-kind="done" aria-selected={kind === 'done'} onClick={() => setKind('done')}>Completed</button>
          <button role="tab" data-kind="abandoned" aria-selected={kind === 'abandoned'} onClick={() => setKind('abandoned')}>Abandoned</button>
          <button role="tab" data-kind="all" aria-selected={kind === 'all'} onClick={() => setKind('all')}>Everything</button>
        </div>
        <select
          className="sel"
          aria-label="Filter by month"
          value={monthFilter ?? 'all'}
          onChange={(e) => {
            const v = e.target.value === 'all' ? null : e.target.value;
            setMonthFilter(v);
            try {
              if (v) sessionStorage.setItem('donelog:logMonth', v);
              else sessionStorage.removeItem('donelog:logMonth');
            } catch { /* ignore */ }
          }}
        >
          <option value="all">All months</option>
          {months.map((m) => (
            <option key={m} value={m}>{monthLabel(m)}</option>
          ))}
        </select>
        <div className="chips">
          <button className="chip" aria-pressed={catFilter === null} onClick={() => setCatFilter(null)}>All</button>
          {(categories.data ?? []).filter((c) => !c.archived).map((c) => (
            <button key={c.id} className="chip" aria-pressed={catFilter === c.id} onClick={() => setCatFilter(catFilter === c.id ? null : c.id)}>
              <span className="cat-dot" style={{ background: c.color }} />{c.name}
            </button>
          ))}
        </div>
        <div className="spacer" />
        <span className="mono today-count">{visible.length} records</span>
      </div>

      {monthFilter && (
        <div className="bulk">
          <span className="mono">Showing {monthLabel(monthFilter)}</span>
          <div className="spacer" />
          <button
            className="btn ghost sm"
            onClick={() => { setMonthFilter(null); try { sessionStorage.removeItem('donelog:logMonth'); } catch { /* ignore */ } }}
          >
            Clear
          </button>
        </div>
      )}

      {all.isLoading && <p>Loading…</p>}
      {all.isError && (
        <div className="empty">
          Could not load. <button className="btn" onClick={() => void all.refetch()}>Retry</button>
        </div>
      )}
      {!all.isLoading && !all.isError && visible.length === 0 && (
        <div className="empty">
          <b>Nothing logged yet.</b>
          Complete or abandon something and it lands here.
        </div>
      )}

      {visible.length > 0 && (
        <div className="group">
          <div className="list">
            {visible.map((t) => {
              const cat = t.category_id ? catMap.get(t.category_id) : undefined;
              const at = t.completed_at ?? t.abandoned_at ?? '';
              const abandoned = t.status === 'abandoned';
              return (
                <div
                  className={`row${abandoned ? ' abandoned' : ''}`}
                  key={t.id}
                  onClick={() => setOpenId(t.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter') setOpenId(t.id); }}
                >
                  <span className={`log-tick ${abandoned ? 'ab' : ''}`} aria-hidden="true">
                    {abandoned ? '✕' : '✓'}
                  </span>
                  <div className="body">
                    <div className="t-line">
                      <span className="t-title">{t.title}</span>
                      <span className={`badge ${abandoned ? 'ab' : t.status === 'skipped' ? 'sk' : 'def'}`}>
                        {t.status}
                      </span>
                    </div>
                    <div className="t-sub">
                      {cat && (
                        <span className="t-cat">
                          <span className="cat-dot" style={{ background: catColor(cat) }} />
                          <span className="cat-name">{cat.name}</span>
                        </span>
                      )}
                      <span>{at ? at.slice(0, 10) : '—'}</span>
                      <span className="t-age">{daysOpen(t)}d open</span>
                      {t.recurrence !== 'none' && <span className="badge rec">{t.recurrence}</span>}
                    </div>
                    {abandoned && t.abandoned_reason && <div className="reason">“{t.abandoned_reason}”</div>}
                    {t.notes && <div className="t-note-preview">{t.notes.split('\n')[0]}</div>}
                  </div>
                  <span className="t-age mono" title="Closed at">{at ? at.slice(11, 16) : ''}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {openTask && (
        <TaskDrawer
          task={openTask}
          categories={categories.data ?? []}
          onClose={() => setOpenId(null)}
          onChanged={(updated: Task) => {
            for (const v of ['today', 'all', 'done', 'open']) {
              qc.setQueryData(['tasks', v], (old: any) =>
                ((old as any[]) ?? []).map((t: any) => (t.id === updated.id ? updated : t)),
              );
            }
            qc.invalidateQueries({ queryKey: ['tasks'] });
          }}
        />
      )}
    </div>
  );
}
