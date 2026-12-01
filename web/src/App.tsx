import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, captureAuth, clearCurrentCredentials, hasNativeServerUrl, isAuthCurrent, setUnauthorizedHandler, setWebAccountId } from './lib/api';
import { isNative } from './lib/native';
import { outboxCount } from './lib/db';
import { lastSynced, startSync, syncNow } from './lib/sync';
import { Login } from './components/Login';
import { normalizeMe } from './lib/auth';
import { fmtUserDate, fmtUserTime, todayInZone } from './lib/timezone';
import { useUser } from './lib/user';
import { Capture } from './components/Capture';
import { SearchPalette } from './components/SearchPalette';
import { ExportModal, Toasts, useToasts } from './components/ExportModal';
import { Today, VIEW_LABELS, type ViewKey } from './pages/Today';
import { Ledger } from './pages/Ledger';
import { TaskDrawer } from './components/TaskDrawer';
import { cancelLocalReminders, initLocalNotifications, syncLocalReminders, takePendingOpenTask } from './lib/reminders';
import { settingsApi } from './lib/settings-api';
import { attachmentsApi } from './lib/attachments';
import { activateOfflineIdentity, captureOfflineIdentity, currentOfflineScope, deleteOfflineIdentity, invalidateOfflineIdentity, isCurrentOfflineIdentity, subscribeToOfflineIdentityChanges } from './lib/offline';
import { restoreCache } from './lib/query';
import { undoRecorded } from './lib/undo';
import { useTheme } from './lib/settings';
import { addDaysInZone } from './lib/timezone';
import type { Category, Task } from './lib/types';
import {
  IconBell, IconChevronDown, IconClock, IconExport, IconKeyboard, IconLedger, IconMenu,
  IconReview, IconSearch, IconSettings, IconTag, IconToday, IconX,
} from './components/icons';

const Review = lazy(() => import('./pages/Review').then((m) => ({ default: m.Review })));
const SettingsPage = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));

type View = 'today' | 'ledger' | 'review' | 'settings';

const PULL_TRIGGER = 56;
const PULL_MAX = 84;

const TITLES: Record<View, [string, string, string]> = {
  today: ['Today', 'the daily driver', 'Everything due, everything coming, in one calm column.'],
  ledger: ['Ledger', 'the permanent record', 'Every task you finished, deferred or let go — with the reason.'],
  review: ['Review', 'a changelog of a life', 'Recorded work, month by month. Nothing is scored.'],
  settings: ['Settings', 'make it yours', 'Appearance, reminders, categories and the account that owns them.'],
};

const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function App() {
  const qc = useQueryClient();
  const { user, timezone, setUser, clearUser } = useUser();
  const { state: appearance } = useTheme();
  const [authed, setAuthed] = useState<boolean | null>(null);
  const shareParams = useMemo(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      const parts = [q.get('title'), q.get('text'), q.get('url')].filter(Boolean);
      return {
        initialText: parts.length ? parts.join(' ') : '',
        action: q.get('action'),
        wantView: q.get('view'),
      };
    } catch {
      return { initialText: '', action: null as string | null, wantView: null as string | null };
    }
  }, []);

  const [view, setView] = useState<View>('today');
  const [queued, setQueued] = useState(0);
  const [syncedAt, setSyncedAt] = useState<string | null>(lastSynced.at);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [searchOpen, setSearchOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(true);
  const [viewsOpen, setViewsOpen] = useState(true);
  const [tagsOpen, setTagsOpen] = useState(true);
  const [activeView, setActiveView] = useState<ViewKey | null>(null);
  const [activeCat, setActiveCat] = useState<number | null>(null);
  const [openTaskId, setOpenTaskId] = useState<number | null>(null);
  const [focusTask, setFocusTask] = useState<{ id: number; nonce: number } | null>(null);
  const [undo, setUndo] = useState<{ id: number; title: string } | null>(null);
  const { toasts, push } = useToasts();

  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const pullStart = useRef<number | null>(null);
  const undoTimer = useRef<number | null>(null);

  const invalidateCurrentIdentity = useCallback(() => {
    void cancelLocalReminders(captureOfflineIdentity()).catch(() => {});
    invalidateOfflineIdentity(qc);
    clearUser();
    setAuthed(false);
  }, [qc, clearUser]);

  useEffect(() => {
    setUnauthorizedHandler(invalidateCurrentIdentity);
    const unsubscribe = subscribeToOfflineIdentityChanges(invalidateCurrentIdentity);
    return () => {
      setUnauthorizedHandler(null);
      unsubscribe();
    };
  }, [invalidateCurrentIdentity]);

  useEffect(() => {
    if (isNative() && !hasNativeServerUrl()) {
      setAuthed(false);
      return;
    }
    const auth = captureAuth();
    api.authState()
      .then(async (st: any) => {
        if (!isAuthCurrent(auth)) return;
        if (st?._offline) {
          setAuthed(currentOfflineScope() !== null);
          return;
        }
        if (st?.authed) {
          const u = normalizeMe(st);
          if (!u) {
            invalidateCurrentIdentity();
            return;
          }
          const accountId = u.id;
          if (accountId === undefined || !Number.isSafeInteger(accountId) || accountId <= 0) {
            invalidateCurrentIdentity();
            return;
          }
          if (!isNative()) setWebAccountId(accountId);
          const boundAuth = captureAuth();
          let changed: boolean;
          try {
            changed = await activateOfflineIdentity(u, qc);
          } catch {
            if (isAuthCurrent(boundAuth)) invalidateCurrentIdentity();
            return;
          }
          if (!isAuthCurrent(boundAuth)) return;
          if (changed) await restoreCache(qc);
          if (!isAuthCurrent(boundAuth)) return;
          setUser(u);
          setAuthed(true);
        } else {
          clearCurrentCredentials(auth);
          invalidateCurrentIdentity();
        }
      })
      .catch(async () => {
        if (!isAuthCurrent(auth)) return;
        try {
          await api.listCategories();
          if (isAuthCurrent(auth)) setAuthed(currentOfflineScope() !== null);
        } catch (e2: any) {
          if (!isAuthCurrent(auth)) return;
          if (e2?.status === 401) invalidateCurrentIdentity();
          else setAuthed(currentOfflineScope() !== null);
        }
      });
  }, [setUser, qc, invalidateCurrentIdentity]);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  useEffect(() => {
    if (!authed) return;
    const stop = startSync(qc);
    const tick = async () => {
      const identity = captureOfflineIdentity();
      try {
        const count = await outboxCount(currentOfflineScope());
        if (isCurrentOfflineIdentity(identity)) setQueued(count);
      } catch {
        /* ignore */
      }
      if (isCurrentOfflineIdentity(identity)) setSyncedAt(lastSynced.at);
    };
    const id = setInterval(() => void tick(), 2000);
    const fn = () => void tick();
    lastSynced.listeners.add(fn);
    void tick();
    return () => {
      clearInterval(id);
      lastSynced.listeners.delete(fn);
      stop();
    };
  }, [authed, qc]);

  useEffect(() => {
    if (authed === true && shareParams.action === 'add') {
      window.setTimeout(() => document.getElementById('capture-input')?.focus(), 80);
    }
  }, [authed, shareParams.action]);

  // Reminder notifications: schedule them on the phone itself and open the
  // tapped task when one is pressed.
  useEffect(() => {
    initLocalNotifications();
    const open = (id: number, scope?: string) => {
      const identity = captureOfflineIdentity();
      if (!Number.isSafeInteger(id) || id <= 0 || !identity || !isCurrentOfflineIdentity(identity)) return;
      if (scope && scope !== identity.scope) return;
      setView('today');
      setOpenTaskId(id);
      setFocusTask({ id, nonce: Date.now() });
    };
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<{ id?: unknown; scope?: unknown }>).detail;
      open(Number(detail?.id), typeof detail?.scope === 'string' ? detail.scope : undefined);
    };
    window.addEventListener('donelog:open-task', onOpen);
    if (authed === true) {
      const cold = takePendingOpenTask();
      if (cold) open(cold.id, cold.scope);
    }
    return () => window.removeEventListener('donelog:open-task', onOpen);
  }, [authed]);

  const tasks = useQuery({ queryKey: ['tasks', 'all'], queryFn: () => api.listTasks('all').then((r) => r.tasks), enabled: authed === true });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories().then((r) => r.categories), enabled: authed === true });
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => settingsApi.get(), enabled: authed === true });
  const review = useQuery({ queryKey: ['review', 'month'], queryFn: () => api.getReview('month'), enabled: authed === true });

  useEffect(() => {
    if (!isNative() || !tasks.data) return;
    if (settings.data?.phone_reminders === false) {
      void cancelLocalReminders(captureOfflineIdentity()).catch(() => {});
      return;
    }
    const identity = captureOfflineIdentity();
    const id = window.setTimeout(() => {
      if (identity && isCurrentOfflineIdentity(identity)) void syncLocalReminders(tasks.data).catch(() => {});
    }, 1200);
    return () => window.clearTimeout(id);
  }, [tasks.data, settings.data?.phone_reminders]);

  const counts = useMemo(() => {
    const today = todayInZone(new Date(), timezone);
    const list = tasks.data ?? [];
    const open = list.filter((t) => t.status === 'open' || t.status === 'deferred');
    const todayCount = open.filter((t) => !!t.due_at && t.due_at <= today).length;
    const doneToday = list.filter((t) => t.status === 'done' && (t.completed_at ?? '').slice(0, 10) === today).length;
    const doneCount = list.filter((t) => t.status === 'done').length;
    const catCounts = new Map<number, number>();
    for (const t of open) {
      if (t.category_id) catCounts.set(t.category_id, (catCounts.get(t.category_id) ?? 0) + 1);
    }
    return { open: open.length, today: todayCount, doneToday, done: doneCount, catCounts, rate: review.data?.completion_rate };
  }, [tasks.data, review.data, timezone]);

  const focusCapture = useCallback(() => {
    if (view !== 'today') setView('today');
    window.setTimeout(() => document.getElementById('capture-input')?.focus(), 60);
  }, [view]);

  const navigate = useCallback((v: View) => {
    setView(v);
    setMenuOpen(false);
    setSearchOpen(false);
    scrollerRef.current?.scrollTo({ top: 0 });
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['tasks'] }),
      qc.invalidateQueries({ queryKey: ['categories'] }),
      qc.invalidateQueries({ queryKey: ['review'] }),
      qc.invalidateQueries({ queryKey: ['settings'] }),
    ]);
    void syncNow(qc);
  }, [qc]);

  const onPullStart = (e: React.TouchEvent) => {
    if ((e.target as HTMLElement | null)?.closest('.sheet, .drawer, .modal, .panel, .searchov, .scrim')) return;
    if (refreshing) return;
    const el = scrollerRef.current;
    if (!el || el.scrollTop > 0) {
      pullStart.current = null;
      return;
    }
    pullStart.current = e.touches[0].clientY;
  };

  const onPullMove = (e: React.TouchEvent) => {
    if (pullStart.current === null) return;
    const el = scrollerRef.current;
    if (el && el.scrollTop > 0) {
      pullStart.current = null;
      setPull(0);
      return;
    }
    const dy = e.touches[0].clientY - pullStart.current;
    setPull(dy <= 0 ? 0 : Math.min(dy * 0.6, PULL_MAX));
  };

  const onPullEnd = () => {
    const started = pullStart.current !== null;
    pullStart.current = null;
    if (!started) return;
    if (pull >= PULL_TRIGGER && !refreshing) {
      setRefreshing(true);
      setPull(PULL_TRIGGER);
      void refreshAll().finally(() => {
        setRefreshing(false);
        setPull(0);
      });
    } else {
      setPull(0);
    }
  };

  const showUndo = useCallback((task: Task) => {
    setUndo({ id: task.id, title: task.title });
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
    undoTimer.current = window.setTimeout(() => setUndo(null), 5000);
  }, []);

  const doUndo = useCallback(async () => {
    if (!undo) return;
    const { id } = undo;
    setUndo(null);
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
    try {
      await undoRecorded(id, qc);
    } catch {
      push('danger', 'Could not undo', 'The server did not accept the reopen.');
    }
  }, [undo, qc, push]);

  // Chords: N capture · G then T/L/R/S views · / search · E export · ? help.
  useEffect(() => {
    if (!authed) return;
    let gAt = 0;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setShortcutsOpen(false);
        setExportOpen(false);
        setMenuOpen(false);
        setOpenTaskId(null);
        setUndo(null);
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'g') {
        gAt = Date.now();
        return;
      }
      if (Date.now() - gAt < 1400) {
        gAt = 0;
        if (k === 't') { setView('today'); return; }
        if (k === 'l') { setView('ledger'); return; }
        if (k === 'r') { setView('review'); return; }
        if (k === 's') { setView('settings'); return; }
      }
      if (k === '/') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (k === 'n') {
        e.preventDefault();
        focusCapture();
      } else if (k === 'e') {
        e.preventDefault();
        setExportOpen(true);
      } else if (e.key === '?') {
        setShortcutsOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [authed, focusCapture]);

  const doReset = useCallback(async () => {
    const auth = captureAuth();
    const identity = captureOfflineIdentity();
    if (identity) {
      try {
        await cancelLocalReminders(identity);
      } catch {
        push('danger', 'Could not reset local data', 'Phone reminders could not be cleared. Nothing was reloaded; try again.');
        return;
      }
      if (!isCurrentOfflineIdentity(identity)) return;
      try {
        const cleared = await deleteOfflineIdentity(qc, identity);
        if (cleared === null) return;
        if (!cleared) {
          push('danger', 'Could not reset local data', 'Some cached data or queued changes could not be removed. Nothing was reloaded; try again.');
          return;
        }
      } catch {
        push('danger', 'Could not reset local data', 'The active account marker could not be removed. Nothing was reloaded; try again.');
        return;
      }
    }
    const cacheCleared = await attachmentsApi.clearCache(auth);
    if (!isAuthCurrent(auth)) return;
    if (!cacheCleared) {
      push('danger', 'Could not reset local data', 'Local data was reset, but cached attachment files could not be removed. Try again.');
      return;
    }
    window.location.reload();
  }, [qc, push]);

  const today = todayInZone(new Date(), timezone);
  const openTask = openTaskId ? (tasks.data ?? []).find((t) => t.id === openTaskId) ?? null : null;

  // Month grid for the sidebar calendar, aligned to the account's week start.
  const weekStart = settings.data?.week_start ?? 6;
  const calendar = useMemo(() => {
    const now = new Date(`${today}T00:00:00.000Z`);
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    const lead = (first.getUTCDay() - weekStart + 7) % 7;
    const cells: (string | null)[] = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push(`${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }
    const dueDates = new Set((tasks.data ?? []).filter((t) => t.status === 'open' && t.due_at).map((t) => t.due_at!));
    return { cells, dueDates };
  }, [today, weekStart, tasks.data]);

  const viewCounts = useMemo(() => {
    const list = (tasks.data ?? []).filter((t) => t.status === 'open' || t.status === 'deferred');
    return {
      next7: list.filter((t) => !!t.due_at && t.due_at >= today && t.due_at <= addDaysInZone(today, 7)).length,
      all: list.length,
      recurring: list.filter((t) => t.recurrence !== 'none').length,
      deferred: list.filter((t) => t.status === 'deferred').length,
      flagged: list.filter((t) => t.priority === 'flag').length,
    } satisfies Record<ViewKey, number>;
  }, [tasks.data, today]);

  const upNext = useMemo(() => {
    const list = (tasks.data ?? [])
      .filter((t) => t.status === 'open' || t.status === 'deferred')
      .filter((t) => !!t.due_at && t.due_at >= today)
      .sort((a, b) => (a.due_at ?? '').localeCompare(b.due_at ?? '') || (a.due_time ?? '').localeCompare(b.due_time ?? ''));
    return list.slice(0, 4);
  }, [tasks.data, today]);

  const weekBars = useMemo(() => {
    const day = new Date(`${today}T00:00:00.000Z`).getUTCDay();
    const sinceStart = (day - weekStart + 7) % 7;
    const start = addDaysInZone(today, -sinceStart);
    const list = tasks.data ?? [];
    return Array.from({ length: 7 }, (_, i) => {
      const iso = addDaysInZone(start, i);
      const done = list.filter((t) => t.status === 'done' && (t.completed_at ?? '').slice(0, 10) === iso).length;
      const due = list.filter((t) => (t.status === 'open' || t.status === 'deferred') && t.due_at === iso).length;
      const owed = list.filter((t) => (t.status === 'open' || t.status === 'deferred') && !!t.due_at && t.due_at < iso).length;
      return { iso, done, due, owed };
    });
  }, [tasks.data, today, weekStart]);

  if (authed === null) return <div className="login-wrap"><p style={{ color: 'var(--dim)' }}>Loading…</p></div>;
  if (!authed) return <Login onDone={() => setAuthed(true)} />;

  const [title, subtitle, lede] = TITLES[view];
  const initial = (user?.username ?? '?').slice(0, 1).toUpperCase();
  const progress = counts.open + counts.doneToday === 0 ? 0 : counts.doneToday / (counts.open + counts.doneToday);
  const syncTone = !online ? 'off' : queued > 0 ? 'err' : 'ok';
  const syncText = !online ? `offline${queued ? ` · ${queued}` : ''}` : queued ? `${queued} queued` : 'synced';

  const viewKeys: ViewKey[] = ['next7', 'all', 'recurring', 'deferred', 'flagged'];

  const nav = (v: View) => (
    <button
      key={v}
      className={view === v ? 'sel' : ''}
      onClick={() => {
        if (v === 'today') {
          setActiveView(null);
          setActiveCat(null);
        }
        navigate(v);
      }}
      aria-current={view === v}
    >
      {v === 'today' && <IconToday />}
      {v === 'ledger' && <IconLedger />}
      {v === 'review' && <IconReview />}
      {v === 'settings' && <IconSettings />}
      {v === 'today' ? 'Today' : v === 'ledger' ? 'Ledger' : v === 'review' ? 'Review' : 'Settings'}
      <span className="n">
        {v === 'today' ? counts.today : v === 'ledger' ? counts.done : v === 'review' && counts.rate != null ? `${Math.round(counts.rate * 100)}%` : ''}
      </span>
      <kbd>{v === 'today' ? 'T' : v === 'ledger' ? 'L' : v === 'review' ? 'R' : 'S'}</kbd>
    </button>
  );

  const sideContent = (
    <>
      <div className="sb-top">
        <div className="sb-av" aria-hidden="true">
          <svg className="ring" viewBox="0 0 46 46">
            <circle className="bg" cx="23" cy="23" r="20" />
            <circle className="fg" cx="23" cy="23" r="20" strokeDasharray={`${2 * Math.PI * 20}`} strokeDashoffset={`${2 * Math.PI * 20 * (1 - progress)}`} />
          </svg>
          <span className="letter">{initial}</span>
        </div>
        <span className="greet">Signed in as</span>
        <span className="name">{user?.username ?? 'you'}</span>
        <button className={`syncpill sb-sync ${syncTone}`} onClick={() => void refreshAll()} title="Sync now">
          <i /><span>{syncText}</span>
        </button>
      </div>

      <nav className="sb-nav" aria-label="Main">
        {(['today', 'ledger', 'review', 'settings'] as View[]).map(nav)}
      </nav>

      <button className="sb-head" aria-expanded={calendarOpen} onClick={() => setCalendarOpen((v) => !v)}>
        <IconToday /> Calendar <IconChevronDown className="chev" />
      </button>
      <div className="sb-pane" hidden={!calendarOpen}>
        <div className="sb-cal">
          {Array.from({ length: 7 }, (_, i) => (
            <span className="dow" key={i}>{DOW[(weekStart + i) % 7]}</span>
          ))}
          {calendar.cells.map((iso, i) =>
            iso ? (
              <button
                key={iso}
                className={`${iso === today ? 'today' : ''}${calendar.dueDates.has(iso) ? ' has' : ''}`}
                onClick={() => navigate('today')}
                aria-label={iso}
              >
                {Number(iso.slice(8))}
              </button>
            ) : <span key={`e${i}`} />,
          )}
        </div>
      </div>

      <button className="sb-head" aria-expanded={viewsOpen} onClick={() => setViewsOpen((v) => !v)}>
        <IconReview /> Views <IconChevronDown className="chev" />
      </button>
      <div className="sb-pane" hidden={!viewsOpen}>
        {viewKeys.map((k) => (
          <button
            key={k}
            className={view === 'today' && activeView === k ? 'sel' : ''}
            aria-pressed={view === 'today' && activeView === k}
            onClick={() => {
              setActiveView(k);
              setActiveCat(null);
              navigate('today');
            }}
          >
            {VIEW_LABELS[k]}
            <span className="n">{viewCounts[k]}</span>
          </button>
        ))}
      </div>

      <button className="sb-head" aria-expanded={tagsOpen} onClick={() => setTagsOpen((v) => !v)}>
        <IconTag /> Tags <IconChevronDown className="chev" />
      </button>
      <div className="sb-pane" hidden={!tagsOpen}>
        {(categories.data ?? []).filter((c) => !c.archived).map((c: Category) => (
          <button
            key={c.id}
            className={view === 'today' && activeCat === c.id ? 'sel' : ''}
            aria-pressed={view === 'today' && activeCat === c.id}
            onClick={() => {
              setActiveCat(activeCat === c.id ? null : c.id);
              navigate('today');
            }}
          >
            <span className="cdot" style={{ width: 7, height: 7, borderRadius: '50%', background: c.color }} />
            {c.name}
            <span className="n">{counts.catCounts.get(c.id) ?? 0}</span>
          </button>
        ))}
        {(categories.data ?? []).filter((c) => !c.archived).length === 0 && <span className="empty">No categories yet.</span>}
      </div>

      <div className="sb-foot">
        <button onClick={() => setExportOpen(true)}><IconExport /> Export &amp; backup <kbd>E</kbd></button>
        <button onClick={() => setShortcutsOpen(true)}><IconKeyboard /> Keyboard <kbd>?</kbd></button>
        <button onClick={() => setSearchOpen(true)}><IconSearch /> Search <kbd>/</kbd></button>
      </div>
    </>
  );

  return (
    <div className="app">
      <aside className="sidebar" aria-label="Sidebar">{sideContent}</aside>

      <main className="main">
        <div className="scroll" ref={scrollerRef} onTouchStart={onPullStart} onTouchMove={onPullMove} onTouchEnd={onPullEnd} onTouchCancel={onPullEnd}>
          <div style={{ height: pull, opacity: pull > 0 ? 1 : 0, overflow: 'hidden', transition: 'opacity .2s' }} aria-live="polite">
            <div style={{ textAlign: 'center', font: '10.5px var(--mono)', color: 'var(--faint)', paddingTop: 8 }}>
              {refreshing ? 'Refreshing…' : pull >= PULL_TRIGGER ? 'Release to refresh' : 'Pull to refresh'}
            </div>
          </div>

          <header className="masthead">
            <div className="eyebrow">
              <button className="menu-btn" aria-label="Open menu" onClick={() => setMenuOpen(true)}>
                <svg className="ring" viewBox="0 0 40 40">
                  <circle className="bg" cx="20" cy="20" r="17" />
                  <circle className="fg" cx="20" cy="20" r="17" strokeDasharray={`${2 * Math.PI * 17}`} strokeDashoffset={`${2 * Math.PI * 17 * (1 - progress)}`} />
                </svg>
                <span className="glyph"><IconMenu /></span>
              </button>
              <span className="kick">{fmtUserDate(new Date(), timezone)}</span>
              <span className="spacer" />
              <button className={`syncpill ${syncTone}`} onClick={() => void refreshAll()} title="Sync status">
                <i /><span>{syncText}</span>
              </button>
              <button className="icon-btn" aria-label="Search the whole ledger" onClick={() => setSearchOpen(true)}>
                <IconSearch />
              </button>
            </div>
            <h1>{title} <em>{subtitle}</em></h1>
            <p className="lede">{lede}</p>
            <div className="meta">
              <span>{timezone}</span>
              <span>·</span>
              <span>{counts.open} open</span>
              <span>·</span>
              <span>{counts.doneToday} recorded today</span>
              {syncedAt && <><span>·</span><span>last sync {fmtUserTime(new Date(syncedAt), timezone)}</span></>}
            </div>
          </header>

          {view === 'today' && (
            <>
              <Capture categories={categories.data ?? []} initialText={shareParams.initialText} />
              <Today
                focusTask={focusTask}
                onRecorded={showUndo}
                onOpenTask={(id) => setOpenTaskId(id)}
                activeView={activeView}
                onViewChange={setActiveView}
                activeCat={activeCat}
                onCatChange={setActiveCat}
              />
            </>
          )}
          {view === 'ledger' && <Ledger onOpenTask={(id) => setOpenTaskId(id)} onRecorded={showUndo} />}
          {view === 'review' && (
            <Suspense fallback={<p style={{ color: 'var(--faint)' }}>Loading…</p>}>
              <Review onOpenTask={(id) => setOpenTaskId(id)} onGoLedger={() => navigate('ledger')} />
            </Suspense>
          )}
          {view === 'settings' && (
            <Suspense fallback={<p style={{ color: 'var(--faint)' }}>Loading…</p>}>
              <SettingsPage
                onReset={doReset}
                onLogout={(warning, t) => {
                  setAuthed(false);
                  if (warning) push('danger', t ?? 'Local cleanup incomplete', warning);
                }}
              />
            </Suspense>
          )}
        </div>
      </main>

      <aside className="glance" aria-label="At a glance">
        <section>
          <h4>Today</h4>
          <div className="gl-ring">
            <div className="rg">
              <svg viewBox="0 0 88 88">
                <circle className="b" cx="44" cy="44" r="37" />
                <circle className="f" cx="44" cy="44" r="37" strokeDasharray={`${2 * Math.PI * 37}`} strokeDashoffset={`${2 * Math.PI * 37 * (1 - progress)}`} />
              </svg>
              <b>{Math.round(progress * 100)}%</b>
            </div>
            <p>
              <strong>{counts.doneToday} of {counts.open + counts.doneToday}</strong>
              recorded today · {counts.today} still due
            </p>
          </div>
        </section>

        <section>
          <h4>Up next</h4>
          {upNext.length === 0 && <p className="gl-none">Nothing scheduled. Enjoy the quiet.</p>}
          {upNext.map((t) => {
            const cat = (categories.data ?? []).find((c) => c.id === t.category_id);
            return (
              <div className="gl-item" key={t.id}>
                <i style={{ background: cat?.color ?? 'var(--faint)' }} />
                <span onClick={() => setOpenTaskId(t.id)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setOpenTaskId(t.id); }}>{t.title}</span>
                <em>{t.due_at === today ? 'today' : t.due_at}</em>
                <div className="acts">
                  <button aria-label={`Record ${t.title}`} onClick={() => setOpenTaskId(t.id)}>open</button>
                </div>
              </div>
            );
          })}
        </section>

        <section>
          <h4>This week</h4>
          <div className="gl-week">
            {weekBars.map((w) => {
              const h = Math.max(6, Math.min(64, w.done * 12 || w.due * 10 || 6));
              return (
                <div className="d" key={w.iso} title={`${w.iso} · ${w.done} recorded · ${w.due} due`}>
                  <span className="b" style={{ height: h }} />
                  <span>{DOW[new Date(`${w.iso}T00:00:00.000Z`).getUTCDay()]}</span>
                </div>
              );
            })}
          </div>
          <div className="gl-up" style={{ marginTop: 10 }}>
            <span>Open now</span><b>{counts.open}</b>
          </div>
          <div className="gl-up">
            <span>Recorded this month</span><b>{review.data?.done ?? '—'}</b>
          </div>
        </section>

        <section>
          <h4>Nothing is deleted</h4>
          <p className="gl-none">Recording writes a timestamped row. Abandoning keeps the task and its reason. The ledger is append-only.</p>
        </section>
      </aside>

      {openTask && (
        <>
          <button className="panel-scrim on" aria-label="Close detail" onClick={() => setOpenTaskId(null)} />
          <TaskDrawer
            task={openTask}
            categories={categories.data ?? []}
            onClose={() => setOpenTaskId(null)}
            onChanged={(updated: Task) => {
              for (const v of ['today', 'all', 'done', 'open']) {
                qc.setQueryData(['tasks', v], (old: any) => ((old as any[]) ?? []).map((t: any) => (t.id === updated.id ? updated : t)));
              }
            }}
          />
        </>
      )}

      <nav className="tabbar" aria-label="Views">
        {(['today', 'ledger', 'review', 'settings'] as View[]).map((v) => (
          <button key={v} aria-selected={view === v} onClick={() => navigate(v)}>
            {v === 'today' ? <IconToday /> : v === 'ledger' ? <IconLedger /> : v === 'review' ? <IconReview /> : <IconSettings />}
            {v === 'today' ? 'Today' : v === 'ledger' ? 'Ledger' : v === 'review' ? 'Review' : 'Settings'}
          </button>
        ))}
      </nav>

      <button className={menuOpen ? 'scrim on' : 'scrim'} aria-label="Close menu" onClick={() => setMenuOpen(false)} />
      <div className={menuOpen ? 'drawer on' : 'drawer'} aria-label="Menu">
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
          <span className="mono" style={{ fontSize: 10, letterSpacing: '.2em', textTransform: 'uppercase', color: 'rgba(255,255,255,.5)' }}>DoneLog</span>
          <span style={{ flex: 1 }} />
          <button className="icon-btn" aria-label="Close menu" style={{ color: '#fff' }} onClick={() => setMenuOpen(false)}>
            <IconX />
          </button>
        </div>
        {sideContent}
      </div>

      <SearchPalette open={searchOpen} initialQuery="" onClose={() => setSearchOpen(false)} />

      {shortcutsOpen && (
        <>
          <button className="scrim on" aria-label="Close shortcuts" onClick={() => setShortcutsOpen(false)} />
          <div className="modal on" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
            <div className="m-h">
              <h3>Keyboard shortcuts</h3>
              <p>Single keys while you are not typing.</p>
            </div>
            <div className="m-b">
              <div className="keys-table" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '9px 14px', fontSize: 13.5, color: 'var(--dim)' }}>
                <kbd className="mono">N</kbd><span>Capture a new item</span>
                <kbd className="mono">G T / L / R / S</kbd><span>Today · Ledger · Review · Settings</span>
                <kbd className="mono">/</kbd><span>Search the whole ledger</span>
                <kbd className="mono">E</kbd><span>Export &amp; backup</span>
                <kbd className="mono">?</kbd><span>This list</span>
                <kbd className="mono">Esc</kbd><span>Close panel or dialog</span>
              </div>
            </div>
            <div className="m-f">
              <button className="btn primary" onClick={() => setShortcutsOpen(false)}>Done</button>
            </div>
          </div>
        </>
      )}

      <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} push={push} />

      <div className="toasts">
        {undo && (
          <div className="toast undo" role="status">
            <span className="tdot" />
            recorded · {undo.title.length > 28 ? `${undo.title.slice(0, 28)}…` : undo.title}
            <button className="ubtn" onClick={() => void doUndo()}>UNDO</button>
          </div>
        )}
        {!online && queued > 0 && (
          <div className="toast warn" role="status"><span className="tdot" />{queued} change{queued === 1 ? '' : 's'} queued · will sync</div>
        )}
      </div>
      <Toasts toasts={toasts} />
      <span className="sr-only" data-appearance={appearance.theme} />
    </div>
  );
}
