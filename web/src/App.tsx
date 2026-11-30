import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, captureAuth, clearCurrentCredentials, hasNativeServerUrl, isAuthCurrent, setUnauthorizedHandler, setWebAccountId } from './lib/api';
import { isNative } from './lib/native';
import { outboxCount } from './lib/db';
import { lastSynced, startSync, syncNow } from './lib/sync';
import { Login } from './components/Login';
import { normalizeMe } from './lib/auth';
import { fmtUserDate, fmtUserTime, todayInZone } from './lib/timezone';
import { useUser } from './lib/user';
import { Mark, Wordmark } from './components/Brand';
import { Capture } from './components/Capture';
import { SearchPalette } from './components/SearchPalette';
import { ExportModal, Toasts, useToasts } from './components/ExportModal';
import { Today, type SortKey } from './pages/Today';
import { DoneLog } from './pages/DoneLog';
import { loadSavedViews, saveSavedViews, type SavedView } from './lib/savedViews';
import { cancelLocalReminders, initLocalNotifications, syncLocalReminders, takePendingOpenTask } from './lib/reminders';
import { settingsApi } from './lib/settings-api';
import { attachmentsApi } from './lib/attachments';
import { activateOfflineIdentity, captureOfflineIdentity, currentOfflineScope, deleteOfflineIdentity, invalidateOfflineIdentity, isCurrentOfflineIdentity, subscribeToOfflineIdentityChanges } from './lib/offline';
import { restoreCache } from './lib/query';

const Review = lazy(() => import('./pages/Review').then((m) => ({ default: m.Review })));
const SettingsPage = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));

type View = 'today' | 'done' | 'review' | 'settings';

// Pull distance (px) that arms a refresh, and the point the indicator parks at.
const PULL_TRIGGER = 56;
const PULL_MAX = 84;

const TITLES: Record<View, [string, string]> = {
  today: ['Today', 'the daily driver'],
  done: ['Done Log', 'the permanent record'],
  review: ['Review', 'a changelog of a life, kept'],
  settings: ['Settings', 'make it yours'],
};

export function App() {
  const qc = useQueryClient();
  const { user, timezone, setUser, clearUser } = useUser();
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

  const [view, setView] = useState<View>(shareParams.wantView === 'today' ? 'today' : 'today');
  const [queued, setQueued] = useState(0);
  const [syncedAt, setSyncedAt] = useState<string | null>(lastSynced.at);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [savedViews, setSavedViews] = useState<SavedView[]>(() => loadSavedViews());
  const [viewRequest, setViewRequest] = useState<{ view: SavedView; nonce: number } | null>(null);
  const [focusTask, setFocusTask] = useState<{ id: number; nonce: number } | null>(null);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [installDismissed, setInstallDismissed] = useState(false);
  const { toasts, push } = useToasts();

  // Pull-to-refresh drives the app's own scroll container — the window itself
  // never scrolls, so the gesture has to be measured on .scroller.
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const pullStart = useRef<number | null>(null);

  const invalidateCurrentIdentity = useCallback(() => {
    void cancelLocalReminders(captureOfflineIdentity()).catch(() => {});
    invalidateOfflineIdentity(qc);
    clearUser();
    setAuthed(false);
  }, [qc, clearUser]);

  // A revoked or expired token drops the app back to the login screen.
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

  // Review → DoneLog month focus: keep the existing event mechanism and
  // land on the DoneLog view so the filter is visible.
  useEffect(() => {
    const onFocus = () => setView('done');
    window.addEventListener('donelog:focus-month', onFocus);
    return () => window.removeEventListener('donelog:focus-month', onFocus);
  }, []);

  // Reminder notifications: schedule them on the phone itself (they fire with
  // the server off) and open the tapped task when one is pressed.
  useEffect(() => {
    initLocalNotifications();
    const open = (id: number, scope?: string) => {
      const identity = captureOfflineIdentity();
      if (!Number.isSafeInteger(id) || id <= 0 || !identity || !isCurrentOfflineIdentity(identity)) return;
      if (scope && scope !== identity.scope) return;
      setView('today');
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

  // PWA install prompt capture.
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setInstallDismissed(false);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  const tasks = useQuery({ queryKey: ['tasks', 'all'], queryFn: () => api.listTasks('all').then((r) => r.tasks), enabled: authed === true });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories().then((r) => r.categories), enabled: authed === true });
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => settingsApi.get(), enabled: authed === true });
  const review = useQuery({ queryKey: ['review', 'month'], queryFn: () => api.getReview('month'), enabled: authed === true });

  // Keep the device's alarms in step with the (offline-cached) task list.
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
    const doneCount = list.filter((t) => t.status === 'done').length;
    const catCounts = new Map<number, number>();
    for (const t of open) {
      if (t.category_id) catCounts.set(t.category_id, (catCounts.get(t.category_id) ?? 0) + 1);
    }
    const rate = review.data?.completion_rate;
    return { open: open.length, today: todayCount, done: doneCount, catCounts, rate };
  }, [tasks.data, review.data, timezone]);

  const focusCapture = useCallback(() => {
    if (view !== 'today') setView('today');
    window.setTimeout(() => document.getElementById('capture-input')?.focus(), 60);
  }, [view]);

  useEffect(() => {
    if (authed === true && shareParams.action === 'add') focusCapture();
  }, [authed, shareParams.action, focusCapture]);

  const focusSearch = useCallback(() => {
    setSearchOpen(true);
  }, []);

  const navigate = useCallback((v: View) => {
    setView(v);
    if (v !== 'today') {
      document.getElementById('topbar-search')?.blur();
      setSearchOpen(false);
    }
  }, []);

  const applyView = useCallback((sv: SavedView) => {
    setViewRequest({ view: sv, nonce: Date.now() });
    setView('today');
  }, []);

  const deleteView = useCallback((name: string) => {
    setSavedViews((prev) => {
      const next = prev.filter((v) => v.name !== name);
      saveSavedViews(next);
      return next;
    });
  }, []);

  const handleSaveView = useCallback((sv: SavedView) => {
    setSavedViews((prev) => {
      const next = [...prev.filter((v) => v.name !== sv.name), sv];
      saveSavedViews(next);
      return next;
    });
  }, []);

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
      push('danger', 'Could not reset local data', 'Local data was reset, but cached attachment files could not be removed. Try Reset again.');
      return;
    }
    window.location.reload();
  }, [qc, push]);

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
    // Sheets, drawers and modals sit inside the scroller in the DOM; a drag
    // there belongs to them, not to the page refresh.
    if ((e.target as HTMLElement | null)?.closest('.sheet, .drawer, .modal, .drawer-scrim, .search-overlay')) return;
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

  // Global single-key shortcuts: N capture · / search · 1-3 views · E export · Esc close.
  useEffect(() => {
    if (!authed) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setShortcutsOpen(false);
        setExportOpen(false);
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/') {
        e.preventDefault();
        focusSearch();
      } else if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        focusCapture();
      } else if (e.key === '1') {
        setView('today');
      } else if (e.key === '2') {
        setView('done');
      } else if (e.key === '3') {
        setView('review');
      } else if (e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setExportOpen(true);
      } else if (e.key === '?') {
        setShortcutsOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [authed, focusCapture, focusSearch]);

  if (authed === null) return <div className="login-wrap"><p style={{ color: 'var(--dim)' }}>Loading…</p></div>;
  if (!authed) return <Login onDone={() => setAuthed(true)} />;

  const [title, subtitle] = TITLES[view];
  const dateLine = `${fmtUserDate(new Date(), timezone)} · ${timezone} · server-authoritative`;

  return (
    <div className="app">
      <aside className="rail" aria-label="Sidebar">
        <div className="brand">
          <Mark />
          <div><Wordmark /><small>permanent record</small></div>
        </div>
        <div className="rail-scroll">
          <nav className="nav" aria-label="Main">
            <button aria-current={view === 'today'} onClick={() => navigate('today')}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>
              Today <span className="n">{counts.today}</span>
            </button>
            <button aria-current={view === 'done'} onClick={() => navigate('done')}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M5 4h11l3 3v13H5z" /><path d="M8.5 11h7M8.5 15h4" /></svg>
              Done Log <span className="n">{counts.done}</span>
            </button>
            <button aria-current={view === 'review'} onClick={() => navigate('review')}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 20V9M10 20V4M16 20v-7M22 20H2" /></svg>
              Review <span className="n">{counts.rate != null ? `${Math.round(counts.rate * 100)}%` : '—'}</span>
            </button>
            <button aria-current={view === 'settings'} onClick={() => navigate('settings')}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="3" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8" /></svg>
              Settings
            </button>
          </nav>

          <h2>Categories</h2>
          <div className="catlist">
            {(categories.data ?? []).filter((c) => !c.archived).map((c) => (
              <button key={c.id} onClick={() => applyView({ name: c.name, tab: view === 'today' ? 'today' : 'all', cat: c.id, sort: 'due' as SortKey })}>
                <span className="cat-dot" style={{ background: c.color }} />
                {c.name}
                <span className="n">{counts.catCounts.get(c.id) ?? 0}</span>
              </button>
            ))}
          </div>

          <h2>Saved views</h2>
          <div className="catlist">
            {savedViews.map((sv) => (
              <button key={sv.name} onClick={() => applyView(sv)}>
                <span className="cat-dot" style={{ background: 'var(--faint)' }} />
                {sv.name}
                <span
                  className="del"
                  role="button"
                  tabIndex={0}
                  aria-label={`Delete view ${sv.name}`}
                  onClick={(e) => { e.stopPropagation(); deleteView(sv.name); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); deleteView(sv.name); } }}
                >
                  ×
                </span>
              </button>
            ))}
          </div>

          <div className="ledger-note">
            <p><b>Nothing is deleted.</b> Checking off writes a timestamped record. Abandoning keeps the item and its reason.</p>
          </div>
        </div>

        <div className="rail-foot">
          <button className="btn" onClick={() => setExportOpen(true)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M12 3v12M7.5 10.5L12 15l4.5-4.5M4 20h16" /></svg>
            Export &amp; backup <span className="kbd">E</span>
          </button>
          <div className="who">
            <div className="av" aria-hidden="true">{(user?.username ?? '?').slice(0, 1).toUpperCase()}</div>
            <div><span>{user?.username ?? 'user'}</span>{user?.email ? <em>{user.email}</em> : null}</div>
            <button className="btn ghost sm" onClick={() => void doReset()} title="Clear local cache and reload" style={{ marginLeft: 'auto' }}>Reset</button>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="title">
            <h2>{title} <i>{subtitle}</i></h2>
            <div className="sub">{dateLine}</div>
          </div>
          <button className="search-icon-only" onClick={focusSearch} aria-label="Search the whole ledger" title="Search the whole ledger ( / )">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
          </button>
          <span className={`sync ${queued ? 'off' : ''}`} title="Sync status">
            <span className="led" />
            <span className="sync-word">{queued ? `queued ${queued}` : 'synced'}</span>{syncedAt ? ` ${fmtUserTime(new Date(syncedAt), timezone)}` : ''}
          </span>
          <button className="btn ghost shortcuts-btn" onClick={() => setShortcutsOpen(true)}>Shortcuts</button>
        </header>

        <div
          className="scroller"
          ref={scrollerRef}
          onTouchStart={onPullStart}
          onTouchMove={onPullMove}
          onTouchEnd={onPullEnd}
          onTouchCancel={onPullEnd}
        >
          <div
            className={`ptr-bar${refreshing ? ' spin' : ''}`}
            style={{ height: pull, opacity: pull > 0 ? 1 : 0 }}
            aria-live="polite"
          >
            {refreshing ? 'Refreshing' : pull >= PULL_TRIGGER ? 'Release to refresh' : 'Pull to refresh'}
          </div>
          {view === 'today' && (
            <>
              {deferredPrompt && !installDismissed && (
                <div className="install">
                  <div className="t">
                    <b>Install DoneLog</b>
                    Add it to your home screen for the offline ledger.
                  </div>
                  <button
                    onClick={() => {
                      void (async () => {
                        const p = deferredPrompt;
                        await p.prompt();
                        const { outcome } = await p.userChoice;
                        if (outcome === 'accepted') setInstallDismissed(true);
                      })();
                    }}
                  >
                    Install
                  </button>
                  <button onClick={() => setInstallDismissed(true)}>Dismiss</button>
                </div>
              )}
              <Capture categories={categories.data ?? []} initialText={shareParams.initialText} />
              <Today viewRequest={viewRequest} onSaveView={handleSaveView} focusTask={focusTask} />
            </>
          )}
          {view === 'done' && <DoneLog />}
          {view === 'review' && (
            <Suspense fallback={<p>Loading…</p>}>
              <Review />
            </Suspense>
          )}
          {view === 'settings' && (
            <Suspense fallback={<p>Loading…</p>}>
              <SettingsPage onLogout={(warning, title) => {
                setAuthed(false);
                if (warning) push('danger', title ?? 'Local cleanup incomplete', warning);
              }} />
            </Suspense>
          )}
        </div>
      </main>

      <nav className="tabbar" aria-label="Mobile">
        <ul>
          <li>
            <button aria-selected={view === 'today'} onClick={() => navigate('today')}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>
              Today
            </button>
          </li>
          <li>
            <button aria-selected={view === 'done'} onClick={() => navigate('done')}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M5 4h11l3 3v13H5z" /><path d="M8.5 11h7M8.5 15h4" /></svg>
              DoneLog
            </button>
          </li>
          <li>
            <button className="fab" onClick={focusCapture} aria-label="New item">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
            </button>
          </li>
          <li>
            <button aria-selected={view === 'review'} onClick={() => navigate('review')}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 20V9M10 20V4M16 20v-7M22 20H2" /></svg>
              Review
            </button>
          </li>
          <li>
            <button aria-selected={view === 'settings'} onClick={() => navigate('settings')}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="3" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8" /></svg>
              Settings
            </button>
          </li>
        </ul>
      </nav>

      <SearchPalette open={searchOpen} initialQuery={searchText} onClose={() => setSearchOpen(false)} />

      {shortcutsOpen && (
        <div className="drawer-scrim" onClick={() => setShortcutsOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
            <div className="m-h">
              <h3>Keyboard shortcuts</h3>
              <p>Single keys when you are not typing.</p>
            </div>
            <div className="m-b">
              <div className="keys-table">
                <span className="kbd">N</span><span>New item — focus capture</span>
                <span className="kbd">/</span><span>Search the whole ledger</span>
                <span className="kbd">1</span><span>Today</span>
                <span className="kbd">2</span><span>DoneLog</span>
                <span className="kbd">3</span><span>Review</span>
                <span className="kbd">E</span><span>Export &amp; backup</span>
                <span className="kbd">Esc</span><span>Close dialog</span>
              </div>
            </div>
            <div className="m-f">
              <button className="btn primary" onClick={() => setShortcutsOpen(false)}>Done</button>
            </div>
          </div>
        </div>
      )}

      <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} push={push} />
      <Toasts toasts={toasts} />
    </div>
  );
}
