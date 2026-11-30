import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { TaskRow, useCompleteTask, useDeferTask } from '../components/TaskRow';
import { TaskDrawer } from '../components/TaskDrawer';
import type { Task, Category } from '../lib/types';
import type { SavedView } from '../lib/savedViews';

export type TodayTab = 'today' | 'overdue' | 'next7' | 'all' | 'recurring' | 'nodate' | 'deferred';
export type SortKey = 'due' | 'priority' | 'newest' | 'oldest' | 'category' | 'title' | 'manual';

const TABS: [TodayTab, string][] = [
  ['today', 'Today'],
  ['overdue', 'Overdue'],
  ['next7', 'Next 7'],
  ['all', 'All open'],
  ['recurring', 'Recurring'],
  ['nodate', 'No date'],
  ['deferred', 'Deferred'],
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

export function applySavedViewToToday(
  view: SavedView,
  setTab: (t: TodayTab) => void,
  setCatFilter: (c: number | null) => void,
  setSort: (s: SortKey) => void,
  setFlaggedOnly: (b: boolean) => void,
): void {
  const validTabs = TABS.map(([k]) => k);
  setTab((validTabs.includes(view.tab as TodayTab) ? view.tab as TodayTab : 'today'));
  setCatFilter(view.cat ?? null);
  const validSorts: SortKey[] = ['due', 'priority', 'newest', 'oldest', 'category', 'title', 'manual'];
  setSort((validSorts.includes(view.sort as SortKey) ? view.sort as SortKey : 'due'));
  setFlaggedOnly(!!view.flaggedOnly);
}

export function Today({
  viewRequest,
  onSaveView,
}: {
  viewRequest: { view: SavedView; nonce: number } | null;
  onSaveView: (view: SavedView) => void;
}) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<TodayTab>('today');
  const [sort, setSort] = useState<SortKey>('due');
  const [catFilter, setCatFilter] = useState<number | null>(null);
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveError, setSaveError] = useState('');
  const [ptrText, setPtrText] = useState('');
  const pullStart = useRef<number | null>(null);

  const all = useQuery({ queryKey: ['tasks', 'all'], queryFn: () => api.listTasks('all').then((r) => r.tasks) });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories().then((r) => r.categories) });

  const complete = useCompleteTask();
  const defer = useDeferTask();

  useEffect(() => {
    void all.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!viewRequest) return;
    applySavedViewToToday(viewRequest.view, setTab, setCatFilter, setSort, setFlaggedOnly);
  }, [viewRequest]);

  const tasks = useMemo(() => {
    const today = todayStr();
    const allTasks = (all.data ?? []).filter((t) => t.status === 'open' || t.status === 'deferred');
    let filtered = allTasks;
    if (tab === 'today') filtered = allTasks.filter((t) => !!t.due_at && t.due_at <= today);
    if (tab === 'overdue') filtered = allTasks.filter((t) => !!t.due_at && t.due_at < today);
    if (tab === 'next7') filtered = allTasks.filter((t) => !!t.due_at && t.due_at >= today && t.due_at <= addDays(today, 7));
    if (tab === 'recurring') filtered = allTasks.filter((t) => t.recurrence !== 'none');
    if (tab === 'nodate') filtered = allTasks.filter((t) => !t.due_at);
    if (tab === 'deferred') filtered = allTasks.filter((t) => t.status === 'deferred');
    if (flaggedOnly) filtered = filtered.filter((t) => t.priority === 'flag');
    if (catFilter) filtered = filtered.filter((t) => t.category_id === catFilter);
    const sorted = [...filtered];
    const catName = (t: Task) => {
      const n = (categories.data ?? []).find((c) => c.id === t.category_id)?.name ?? '';
      return n;
    };
    if (sort === 'due')
      sorted.sort((a, b) => {
        const fa = a.priority === 'flag' ? 0 : 1;
        const fb = b.priority === 'flag' ? 0 : 1;
        if (fa !== fb) return fa - fb;
        return (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999') || (a.due_time ?? '99:99').localeCompare(b.due_time ?? '99:99');
      });
    if (sort === 'priority')
      sorted.sort((a, b) => (a.priority === 'flag' ? 0 : 1) - (b.priority === 'flag' ? 0 : 1) || (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999') || b.seq - a.seq);
    if (sort === 'newest') sorted.sort((a, b) => b.seq - a.seq);
    if (sort === 'oldest') sorted.sort((a, b) => a.seq - b.seq);
    if (sort === 'category') sorted.sort((a, b) => catName(a).localeCompare(catName(b)) || (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999'));
    if (sort === 'title') sorted.sort((a, b) => a.title.localeCompare(b.title));
    if (sort === 'manual') sorted.sort((a, b) => a.seq - b.seq);
    return sorted;
  }, [all.data, tab, sort, catFilter, flaggedOnly, categories.data]);

  const grouped = useMemo(() => {
    const today = todayStr();
    if (sort === 'priority') {
      const flag = tasks.filter((t) => t.priority === 'flag');
      const rest = tasks.filter((t) => t.priority !== 'flag');
      const groups: { key: string; name: string; items: Task[]; over?: boolean }[] = [];
      if (flag.length) groups.push({ key: 'flag', name: 'Flagged', items: flag, over: true });
      if (rest.length) groups.push({ key: 'rest', name: 'Everything else', items: rest });
      return groups;
    }
    if (sort !== 'due') return tasks.length ? [{ key: 'flat', name: '', items: tasks }] : [];
    const over = tasks.filter((t) => !!t.due_at && t.due_at < today);
    const due = tasks.filter((t) => t.due_at === today);
    const later = tasks.filter((t) => !!t.due_at && t.due_at > today);
    const none = tasks.filter((t) => !t.due_at);
    const groups: { key: string; name: string; items: Task[]; over?: boolean }[] = [];
    if (over.length) groups.push({ key: 'over', name: 'Overdue', items: over, over: true });
    if (due.length) groups.push({ key: 'today', name: 'Today', items: due });
    if (later.length) groups.push({ key: 'later', name: 'Coming up', items: later });
    if (none.length) groups.push({ key: 'none', name: 'No date', items: none });
    return groups;
  }, [tasks, sort]);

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

  const handleTab = (t: TodayTab) => {
    setTab(t);
    setFlaggedOnly(false);
  };

  const doSaveView = () => {
    const name = saveName.trim();
    if (!name) {
      setSaveError('Give the view a name.');
      return;
    }
    onSaveView({ name, tab, cat: catFilter, sort, flaggedOnly });
    setSaveOpen(false);
    setSaveName('');
    setSaveError('');
  };

  return (
    <div onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
      <div className="ptr">{ptrText}</div>

      <div className="toolbar">
        <div className="seg" role="tablist" aria-label="Scopes">
          {TABS.map(([k, label]) => (
            <button key={k} aria-selected={tab === k} onClick={() => handleTab(k)}>{label}</button>
          ))}
        </div>
        <div className="spacer" />
        <button className="btn ghost sm" onClick={() => setSaveOpen(true)}>Save view</button>
        <select className="sel" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
          <option value="due">Sort: due date</option>
          <option value="priority">Sort: priority</option>
          <option value="newest">Sort: newest</option>
          <option value="oldest">Sort: oldest</option>
          <option value="category">Sort: category</option>
          <option value="title">Sort: A–Z</option>
          <option value="manual">Sort: manual</option>
        </select>
      </div>

      <div className="toolbar" style={{ marginTop: 0 }}>
        <div className="chips">
          <button className="chip" aria-pressed={catFilter === null} onClick={() => setCatFilter(null)}>All</button>
          {(categories.data ?? []).filter((c) => !c.archived).map((c) => (
            <button key={c.id} className="chip" aria-pressed={catFilter === c.id} onClick={() => setCatFilter(catFilter === c.id ? null : c.id)}>
              <span className="cat-dot" style={{ background: c.color }} />{c.name}
            </button>
          ))}
        </div>
        <div className="spacer" />
        <span className="mono today-count">{tasks.length} open</span>
      </div>

      {flaggedOnly && (
        <div className="bulk">
          <span className="mono">Flagged view applied</span>
          <div className="spacer" />
          <button className="btn ghost sm" onClick={() => setFlaggedOnly(false)}>Clear</button>
        </div>
      )}

      {all.isLoading && <p aria-busy="true">Loading your ledger…</p>}
      {all.isError && (
        <div className="empty">
          Could not load tasks. <button className="btn" onClick={() => void all.refetch()}>Retry</button>
        </div>
      )}
      {!all.isLoading && !all.isError && tasks.length === 0 && (
        <div className="empty">
          <b>Nothing here yet.</b>
          <p>Capture your first task above — type it in plain words and DoneLog keeps the proof, not the clutter.</p>
        </div>
      )}

      {grouped.map((g) => (
        <div className="group" key={g.key}>
          {g.name && (
            <div className={`group-h${g.over ? ' over' : ''}`}>
              <span>{g.name} · {g.items.length}</span>
              <span className="rule" />
            </div>
          )}
          <div className="list">
            {g.items.map((t) => (
              <TaskRow
                key={t.id}
                task={t}
                cat={t.category_id ? catMap.get(t.category_id) : undefined}
                onOpen={() => setOpenId(t.id)}
                onComplete={() => complete.mutate(t.id)}
                onDefer={(until) => defer.mutate({ id: t.id, until })}
              />
            ))}
          </div>
        </div>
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

      {saveOpen && (
        <div className="drawer-scrim" onClick={() => setSaveOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Save view">
            <div className="m-h">
              <h3>Save this view</h3>
              <p>Recalls the current scope, category filter and sort. Saved in this browser.</p>
            </div>
            <div className="m-b">
              <div className="field">
                <label htmlFor="view-name">Name</label>
                <input
                  id="view-name"
                  value={saveName}
                  onChange={(e) => setSaveName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') doSaveView(); }}
                  placeholder="Money · this week"
                  autoFocus
                />
              </div>
              {saveError && <p className="err on">{saveError}</p>}
            </div>
            <div className="m-f">
              <button className="btn ghost" onClick={() => setSaveOpen(false)}>Cancel</button>
              <button className="btn primary" onClick={doSaveView}>Save view</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
