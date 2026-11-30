import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { ThemeProvider } from './lib/settings';
import { createQueryClient, restoreCache } from './lib/query';
import './index.css';

const qc = createQueryClient();

function render() {
  const rootEl = document.getElementById('root')!;
  createRoot(rootEl).render(
    <StrictMode>
      <QueryClientProvider client={qc}>
        <ThemeProvider>
          <App />
        </ThemeProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}

restoreCache(qc).then(render).catch(render);
