import { defineConfig } from '@playwright/test';

const port = process.env.DONELOG_E2E_API_PORT ?? '2022';
const api = `http://127.0.0.1:${port}`;
const web = 'http://127.0.0.1:5173';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: web,
    browserName: 'chromium',
    viewport: { width: 1280, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    serviceWorkers: 'block',
  },
  webServer: [
    {
      command: 'node scripts/e2e-server.mjs',
      url: `${api}/api/healthz`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: 'npm run preview -- --host 127.0.0.1 --port 5173 --strictPort',
      url: web,
      env: { DONELOG_DEV_API_TARGET: api },
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
