// Captures visual reference screenshots from the four design prototypes.
//
// The prototypes live outside this repository; point DONELOG_DESIGN_DIR at the
// folder that holds them (default: ../../donelog-redesign next to the repo root).
//
//   node scripts/capture-design-reference.mjs
//
// Output: docs/design-reference/{source}/{width}/{theme}/{state}.png
import { chromium } from 'playwright';
import { mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const designDir = resolve(process.env.DONELOG_DESIGN_DIR ?? join(webRoot, '..', '..', 'donelog-redesign'));
const outRoot = join(webRoot, '..', 'docs', 'design-reference');
const WEB = '04-responsive.html';
const PHONE = '01-prototype.html';

const WIDTHS = [
  { name: '390', width: 390, height: 844 },
  { name: '820', width: 820, height: 1180 },
  { name: '1280', width: 1280, height: 900 },
  { name: '1600', width: 1600, height: 1000 },
];

const THEMES = ['ink', 'charcoal', 'paper'];

const STATES = [
  { name: 'today', screen: 'today' },
  { name: 'ledger', screen: 'ledger' },
  { name: 'review', screen: 'review' },
  { name: 'settings', screen: 'settings' },
  { name: 'composer', screen: 'today', open: 'composer' },
  { name: 'task-panel', screen: 'today', open: 'task' },
  { name: 'error', screen: 'today', demo: 'tgError' },
  { name: 'empty', screen: 'today', demo: 'tgEmpty' },
  { name: 'offline', screen: 'today', demo: 'tgOffline' },
];

if (!existsSync(join(designDir, WEB))) {
  console.error(`Design prototypes not found in ${designDir}. Set DONELOG_DESIGN_DIR.`);
  process.exit(1);
}

const browser = await chromium.launch();

async function shootWeb({ width, height }) {
  for (const theme of THEMES) {
    for (const state of STATES) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
      await page.goto(`file://${join(designDir, WEB)}`);
      await page.waitForFunction(() => typeof window.setTheme === 'function' && typeof window.go === 'function');
      await page.evaluate((t) => {
        window.setTheme(t);
        document.getElementById('demoBtn')?.remove();
        document.querySelectorAll('.toast-copy').forEach((el) => el.remove());
      }, theme);
      await page.evaluate(({ screen, open, demo }) => {
        window.go(screen);
        if (demo) document.getElementById(demo)?.click();
        if (open === 'composer') window.openComposer();
        if (open === 'task') {
          const card = document.querySelector('#todayGroups .card');
          if (card) card.click();
        }
      }, state);
      await page.waitForTimeout(650); // let sheets settle and charts animate in
      const dir = join(outRoot, '04-responsive', String(width).replace(/\d+/, String(width)), theme);
      mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: join(dir, `${state.name}.png`) });
      await page.close();
    }
    console.log(`web ${width} ${theme} done`);
  }
}

async function shootPhone(theme) {
  for (const state of STATES) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
    await page.goto(`file://${join(designDir, PHONE)}`);
    await page.waitForFunction(() => typeof window.setTheme === 'function' && typeof window.go === 'function').catch(() => {});
    await page.evaluate((t) => {
      if (typeof window.setTheme === 'function') window.setTheme(t);
      document.getElementById('demoBtn')?.remove();
    }, theme);
    await page.evaluate(({ screen, open, demo }) => {
      if (typeof window.go === 'function') window.go(screen);
      if (demo) document.getElementById(demo)?.click();
      if (open === 'composer' && typeof window.openComposer === 'function') window.openComposer();
      if (open === 'task') {
        const card = document.querySelector('#todayGroups .card');
        if (card) card.click();
      }
    }, state);
    await page.waitForTimeout(650);
    const dir = join(outRoot, '01-prototype', theme);
    mkdirSync(dir, { recursive: true });
    const phone = await page.$('.phone');
    if (!phone) throw new Error('phone frame not found');
    await phone.screenshot({ path: join(dir, `${state.name}.png`) });
    await page.close();
  }
  console.log(`phone ${theme} done`);
}

for (const size of WIDTHS) await shootWeb(size);
for (const theme of THEMES) await shootPhone(theme);
await browser.close();
console.log(`reference screenshots written to ${outRoot}`);
