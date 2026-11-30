import { Suspense, lazy, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './lib/api';
import { outboxCount } from './lib/db';
import { lastSynced, startSync } from './lib/sync';
import { Login } from './components/Login';
import { Capture } from './components/Capture';
import { Today } from './pages/Today';
import { DoneLog } from './pages/DoneLog';

const Review = lazy(() => import('./pages/Review').then((m) => ({ default: m.Review })));
const SettingsPage = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));

type View = 'today' | 'done' | 'review' | 'settings';

export function App() {
  const qc = useQueryClient();
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [view, setView] = useState<View>('today');
  const [queued, setQueued] = useState(0);
  const [syncedAt, setSyncedAt] = useState<string | null>(lastSynced.at);

  useEffect(() => {
    api.listCategories().then(() => setAuthed(true)).catch((e: any) => setAuthed(e?.status === 401 ? false : true));
  }, []);

  useEffect(() => {
    if (!authed) return;
    const stop = startSync(qc);
    const tick = async () => {
      try {
        setQueued(await outboxCount());
      } catch {
      }
      setSyncedAt(lastSynced.at);
    };
    const id = setInterval(() => void tick(), 2000);
    const unsub = lastSynced.listeners;
    const fn = () => void tick();
    unsub.add(fn);
    void tick();
    return () => {
      clearInterval(id);
      unsub.delete(fn);
      stop();
    };
  }, [authed, qc]);

  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories().then((r) => r.categories), enabled: authed === true });

  if (authed === null) return <div className="login-wrap"><p style={{ color: 'var(--dim)' }}>Loading…</p></div>;
  if (!authed) return <Login onDone={() => setAuthed(true)} />;

  return (
    <div className="app">
      <header className="app-head">
        <div className="wordmark">DoneLog<span>donelog</span></div>
        <div className="spacer" />
        <span className={`pill ${queued ? 'off' : ''}`} title="Sync status">
          <span className="dot" />
          {queued ? `queued ${queued}` : 'synced'}
        </span>
        {syncedAt && <span className="sync-meta">{syncedAt.slice(11, 16)}</span>}
      </header>
      <Capture categories={categories.data ?? []} />
      <nav className="tabs" aria-label="Main">
        <button aria-pressed={view === 'today'} onClick={() => setView('today')}>Today</button>
        <button aria-pressed={view === 'done'} onClick={() => setView('done')}>DoneLog</button>
        <button aria-pressed={view === 'review'} onClick={() => setView('review')}>Review</button>
        <button aria-pressed={view === 'settings'} onClick={() => setView('settings')}>Settings</button>
      </nav>
      {view === 'today' && <Today />}
      {view === 'done' && <DoneLog />}
      {view === 'review' && (
        <Suspense fallback={<p>Loading…</p>}>
          <Review />
        </Suspense>
      )}
      {view === 'settings' && (
        <Suspense fallback={<p>Loading…</p>}>
          <SettingsPage onLogout={() => setAuthed(false)} />
        </Suspense>
      )}
    </div>
  );
}
