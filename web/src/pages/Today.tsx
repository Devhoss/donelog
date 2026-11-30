import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { TaskRow, useCompleteTask, useDeferTask } from '../components/TaskRow';
import { TaskDrawer } from '../components/TaskDrawer';
import type { Task } from '../lib/types';

type Tab = 'today' | 'overdue' | 'next7' | 'all' | 'flagged' | 'recurring' | 'nodate' | 'deferred';
type SortKey = 'due' | 'priority' | 'newest';

const TABS: [Tab, string][] = [
  ['today', 'Today'], ['overdue', 'Overdue'], ['next7', 'Next 7'], ['all', 'All'],
  ['flagged', 'Flagged'], ['recurring', 'Recurring'], ['nodate', 'No date'], ['deferred', 'Deferred'],
];

function todayStr(): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const d = new Date();
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function addDays(s: string, days: number): string {
  const d = new Date(s + 'T12:00:00');
  d.setDate(d.getDate() + days);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function Today() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('today');
  const [sort, setSort] = useState<SortKey>('due');
  const [catFilter, setCatFilter] = useState<number | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [ptrText, setPtrText] = useState('');
  const pullStart = useRef<number | null>(null);
  const listRoot = useRef<HTMLDivElement>(null);

  const all = useQuery({ queryKey: ['tasks', 'all'], queryFn: () => api.listTasks('all').then((r) => r.tasks) });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories().then((r) => r.categories) });

  const complete = useCompleteTask();
  const defer = useDeferTask();

  useEffect(() => {
    void all.refetch();
  }, []);

  const tasks = useMemo(() => {
    const today = todayStr();
    const allTasks = (all.data ?? []).filter((t) => t.status === 'open' || t.status === 'deferred');
    let filtered = allTasks;
    if (tab === 'today') filtered = allTasks.filter((t) => !!t.due_at && t.due_at <= today);
    if (tab === 'overdue') filtered = allTasks.filter((t) => !!t.due_at && t.due_at < today);
    if (tab === 'next7') filtered = allTasks.filter((t) => !!t.due_at && t.due_at >= today && t.due_at <= addDays(today, 7));
    if (tab === 'flagged') filtered = allTasks.filter((t) => t.priority === 'flag');
    if (tab === 'recurring') filtered = allTasks.filter((t) => t.recurrence !== 'none');
    if (tab === 'nodate') filtered = allTasks.filter((t) => !t.due_at);
    if (tab === 'deferred') filtered = allTasks.filter((t) => t.status === 'deferred');
    if (catFilter) filtered = filtered.filter((t) => t.category_id === catFilter);
    const sorted = [...filtered];
    if (sort === 'due') sorted.sort((a, b) => {
      const fa = a.priority === 'flag' ? 0 : 1, fb = b.priority === 'flag' ? 0 : 1;
      if (fa !== fb) return fa - fb;
      return (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999');
    });
    if (sort === 'priority') sorted.sort((a, b) => (a.priority === 'flag' ? 0 : 1) - (b.priority === 'flag' ? 0 : 1) || (b.seq - a.seq));
    if (sort === 'newest') sorted.sort((a, b) => b.seq - a.seq);
    return sorted;
  }, [all.data, tab, sort, catFilter]);

  const catMap = useMemo(() => new Map((categories.data ?? []).map((c) => [c.id, c])), [categories.data]);
  const openTask = openId ? (all.data ?? []).find((t) => t.id === openId) ?? null : null;

  const onTouchStart = (e: React.TouchEvent) => {
    if ((window.scrollY || document.documentElement.scrollTop) <= 0) pullStart.current = e.touches[0].clientY;
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (pullStart.current === null) return;
    const dy = e.touches[0].clientY - pullStart.current;
    setPtrText(dy > 72 ? 'Release to refresh' : dy > 8 ? 'Pull to refresh' : '');
  };
  const onTouchEnd = () => {
    if (ptrText === 'Release to refresh') void all.refetch();
    pullStart.current = null;
    setPtrText('');
  };

  return (
    <div ref={listRoot} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
      <div className="ptr">{ptrText}</div>
      <div className="chips">
        <button className="chip" aria-pressed={catFilter === null} onClick={() => setCatFilter(null)}>All</button>
        {(categories.data ?? []).filter((c) => !c.archived).map((c) => (
          <button key={c.id} className="chip" aria-pressed={catFilter === c.id} onClick={() => setCatFilter(catFilter === c.id ? null : c.id)}>
            <span className="cat-dot" style={{ background: c.color }} />{c.name}
          </button>
        ))}
      </div>
      <div className="sub-tabs">
        {TABS.map(([k, label]) => (
          <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>
      <div className="toolbar">
        <label htmlFor="sort">Sort</label>
        <select id="sort" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
          <option value="due">Due</option><option value="priority">Priority</option><option value="newest">Newest</option>
        </select>
        <span className="sync-meta">{tasks.length} open</span>
      </div>
      {all.isLoading && <p>Loading…</p>}
      {all.isError && <div className="empty">Could not load tasks. <button className="btn" onClick={() => void all.refetch()}>Retry</button></div>}
      {!all.isLoading && !all.isError && tasks.length === 0 && <div className="empty">Nothing here. Capture something above.</div>}
      {tasks.map((t) => (
        <TaskRow
          key={t.id}
          task={t}
          cat={t.category_id ? catMap.get(t.category_id) : undefined}
          onOpen={() => setOpenId(t.id)}
          onComplete={() => complete.mutate(t.id)}
          onDefer={(until) => defer.mutate({ id: t.id, until })}
        />
      ))}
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
          }}
        />
      )}
    </div>
  );
}
