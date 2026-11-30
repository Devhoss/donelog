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
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import '@fontsource/familjen-grotesk/400.css';
import '@fontsource/familjen-grotesk/400-italic.css';
import '@fontsource/familjen-grotesk/500.css';
import '@fontsource/familjen-grotesk/600.css';
import '@fontsource/familjen-grotesk/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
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
  if (!isNative()) {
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
