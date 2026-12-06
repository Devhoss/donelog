import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { ThemeProvider } from './lib/settings';
import { UserProvider } from './lib/user';
import { createQueryClient, restoreCache } from './lib/query';
import { api, initNativeApi, setWebAccountId } from './lib/api';
import { loadOfflineScope } from './lib/offline';
import { isNative } from './lib/native';
import '@fontsource/instrument-sans/400.css';
import '@fontsource/instrument-sans/500.css';
import '@fontsource/instrument-sans/600.css';
import '@fontsource/instrument-sans/700.css';
import '@fontsource/spline-sans-mono/400.css';
import '@fontsource/spline-sans-mono/500.css';
import './index.css';

const qc = createQueryClient();

function render() {
  const rootEl = document.getElementById('root')!;
  createRoot(rootEl).render(
    <StrictMode>
      <QueryClientProvider client={qc}>
        <UserProvider>
          <ThemeProvider>
            <App />
          </ThemeProvider>
        </UserProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}

async function boot() {
  await initNativeApi();
  // The service worker must never register inside the Capacitor WebView: a
  // cached app shell from a previous install otherwise masks the real bundle.
  // Only a built app gets a service worker: registering one from the dev server
  // leaves a cached shell on the origin that masks every later change.
  if (!isNative() && import.meta.env.PROD) {
    const { registerSW } = await import('virtual:pwa-register');
    registerSW({ immediate: true });
  }
  if (isNative()) {
    await loadOfflineScope().catch(() => null);
    await restoreCache(qc);
  } else {
    const state = await api.authState().catch(() => null);
    const accountId = state && !('_offline' in state) ? Number(state.user?.id) : 0;
    if (state && !('_offline' in state) && state.authed && Number.isSafeInteger(accountId) && accountId > 0) {
      setWebAccountId(accountId);
      await loadOfflineScope().catch(() => null);
    }
    await restoreCache(qc);
  }
  render();
}

void boot();
