// Captures the redesigned web app for review.
//
//   node scripts/capture-redesign.mjs
//
// Boots a throwaway server + the built preview (same pair the Playwright run
// uses), signs a demo account up, seeds a ledger, then screenshots Today at
// 390/820/1280/1600 in Near-black, Charcoal and Paper plus Ledger, Review and
// Settings at 1280 in every theme.
//
// Output: docs/design-reference/app/<width>/<theme>/<screen>.png
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const outRoot = join(webRoot, '..', 'docs', 'design-reference', 'app');
const API_PORT = process.env.DONELOG_SHOT_API_PORT ?? '2023';
const WEB_PORT = process.env.DONELOG_SHOT_WEB_PORT ?? '5174';
const API = `http://127.0.0.1:${API_PORT}`;
const WEB = `http://127.0.0.1:${WEB_PORT}`;

const THEMES = ['near-black', 'charcoal', 'paper'];
const WIDTHS = [390, 820, 1280, 1600];

const children = [];
function start(command, env = {}) {
  const child = spawn(command, {
    cwd: webRoot,
    shell: true,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  children.push(child);
  return child;
}

function stopAll() {
  for (const child of children) {
    if (child.exitCode === null) child.kill();
  }
}

async function waitFor(url, label) {
  const started = Date.now();
  for (;;) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    if (Date.now() - started > 150_000) throw new Error(`${label} did not start`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function main() {
  start('node scripts/e2e-server.mjs', { DONELOG_E2E_API_PORT: API_PORT, PATH: process.env.PATH });
  await waitFor(`${API}/api/healthz`, 'api');
  start(`npx vite preview --host 127.0.0.1 --port ${WEB_PORT} --strictPort`, { DONELOG_DEV_API_TARGET: API });
  await waitFor(WEB, 'web');

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage();

  const suffix = Date.now().toString(36);
  await page.goto(WEB);
  await page.getByRole('tab', { name: 'Create account' }).click();
  await page.getByLabel('Email', { exact: true }).fill(`shot-${suffix}@example.com`);
  await page.getByLabel('Username', { exact: true }).fill(`shot${suffix}`.slice(0, 20));
  await page.getByLabel('Password', { exact: true }).fill('test-password-123');
  await page.getByLabel('Confirm password', { exact: true }).fill('test-password-123');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByRole('textbox', { name: 'Quick add' }).waitFor();

  const state = await (await page.request.get(`${WEB}/api/auth-state`)).json();
  const headers = { 'X-Donelog-Account-ID': String(state.user.id) };

  const cats = await (await page.request.get(`${WEB}/api/categories`, { headers })).json();
  const money = cats.categories.find((c) => /money/i.test(c.name)) ?? cats.categories[0];
  const work = cats.categories.find((c) => /work/i.test(c.name)) ?? cats.categories[1] ?? cats.categories[0];

  const seed = [
    { title: 'Pay the studio rent', category_id: money?.id, due_at: null, priority: 'flag', notes: 'Transfer before noon — reference RENT-11.' },
    { title: 'Send the invoice to Nadia', category_id: money?.id, due_at: null },
    { title: 'Renew the domain', category_id: work?.id, due_at: null, recurrence: 'yearly' },
    { title: 'Book the dentist', category_id: work?.id, due_at: null },
    { title: 'Read the Q3 report', category_id: work?.id, due_at: null, deferred_until: null },
  ];
  for (const task of seed) {
    await page.request.post(`${WEB}/api/tasks`, { headers, data: task });
  }

  // Give Review something to chart and the ledger a few recorded rows.
  const list = await (await page.request.get(`${WEB}/api/tasks?view=all`, { headers })).json();
  const today = new Date().toISOString().slice(0, 10);
  const todayTask = list.tasks.find((t) => t.status === 'open');
  if (todayTask) {
    await page.request.post(`${WEB}/api/tasks/${todayTask.id}/complete`, { headers, data: { client_op_id: `shot-${suffix}-1` } });
  }

  for (const theme of THEMES) {
    await page.request.put(`${WEB}/api/settings`, { headers, data: { theme, accent: 'blue', row_style: 'wash' } });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width >= 1280 ? 900 : width === 820 ? 1180 : 844 });
      await page.reload();
      await page.getByRole('textbox', { name: 'Quick add' }).waitFor();
      const dir = join(outRoot, String(width), theme);
      mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: join(dir, 'today.png') });

      if (width === 1280) {
        for (const [screen, label] of [['ledger', 'Ledger'], ['review', 'Review'], ['settings', 'Settings']]) {
          await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: new RegExp(`^${label}`) }).click();
          await page.waitForTimeout(900);
          await page.screenshot({ path: join(dir, `${screen}.png`) });
        }
        await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Today/ }).click();
      }
    }
  }

  // A row's detail panel, docked at desktop width.
  await page.request.put(`${WEB}/api/settings`, { headers, data: { theme: 'near-black', accent: 'blue' } });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  await page.getByRole('textbox', { name: 'Quick add' }).waitFor();
  await page.getByRole('tab', { name: /^Someday/ }).click();
  await page.locator('.row-title .txt').first().click();
  await page.waitForTimeout(700);
  mkdirSync(join(outRoot, '1280', 'near-black'), { recursive: true });
  await page.screenshot({ path: join(outRoot, '1280', 'near-black', 'panel.png') });

  await browser.close();
  stopAll();
  console.log(`screenshots written to ${outRoot} (today: ${today})`);
}

main().catch((error) => {
  console.error(error);
  stopAll();
  process.exit(1);
});
