import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { TaskDrawer } from '../components/TaskDrawer';
import type { Task } from '../lib/types';

export function DoneLog() {
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<number | null>(null);
  const [monthFilter, setMonthFilter] = useState<string | null>(() => {
    try { return sessionStorage.getItem('donelog:logMonth'); } catch { return null; }
  });
  useEffect(() => {
    const onFocus = (e: Event) => {
      const month = (e as CustomEvent<{ month: string }>).detail?.month;
      if (month) setMonthFilter(month);
    };
    window.addEventListener('donelog:focus-month', onFocus);
    return () => window.removeEventListener('donelog:focus-month', onFocus);
  }, []);
  const done = useQuery({ queryKey: ['tasks', 'done'], queryFn: () => api.listTasks('done').then((r) => r.tasks) });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories().then((r) => r.categories) });
  const activity = useQuery({ queryKey: ['activity'], queryFn: async () => (await api.getChanges(0)).activity });

  const catMap = useMemo(() => new Map((categories.data ?? []).map((c) => [c.id, c])), [categories.data]);
  const visible = useMemo(
    () => (done.data ?? []).filter((t) => !monthFilter || (t.completed_at ?? '').slice(0, 7) === monthFilter),
    [done.data, monthFilter],
  );
  const openTask = openId ? (done.data ?? []).find((t) => t.id === openId) ?? null : null;

  return (
    <div>
      {monthFilter && (
        <p>Showing {monthFilter} <button className="btn ghost sm" onClick={() => { setMonthFilter(null); sessionStorage.removeItem('donelog:logMonth'); }}>Clear</button></p>
      )}
      {done.isLoading && <p>Loading…</p>}
      {done.isError && <div className="empty">Could not load. <button className="btn" onClick={() => void done.refetch()}>Retry</button></div>}
      {!done.isLoading && !done.isError && visible.length === 0 && <div className="empty">Nothing done yet. Complete something and it lands here.</div>}
      {visible.map((t) => {
        const cat = t.category_id ? catMap.get(t.category_id) : undefined;
        const acts = (activity.data ?? []).filter((a) => a.task_id === t.id);
        return (
          <div className="row" key={t.id} onClick={() => setOpenId(t.id)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setOpenId(t.id); }}>
            <span style={{ color: 'var(--ok)' }}>✓</span>
            <div className="body">
              <div className="title">{t.title}</div>
              <div className="meta2">
                {cat && (<><span className="cat-dot" style={{ background: cat.color }} /><span className="cat-name">{cat.name}</span></>)}
                {t.completed_at && <span>done {t.completed_at.slice(0, 10)}</span>}
                <span className="mono">{acts.length} records</span>
              </div>
            </div>
          </div>
        );
      })}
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
            qc.invalidateQueries({ queryKey: ['tasks', 'done'] });
          }}
        />
      )}
    </div>
  );
}
