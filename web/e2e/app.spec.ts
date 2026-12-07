import { expect, test, type Page } from '@playwright/test';

function account() {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return {
    email: `${suffix}@example.com`,
    username: `user${suffix}`.slice(0, 24),
    password: 'test-password-123',
  };
}

async function signUp(page: Page) {
  const user = account();
  await page.goto('/');
  await page.getByRole('tab', { name: 'Create account' }).click();
  await page.getByLabel('Email', { exact: true }).fill(user.email);
  await page.getByLabel('Username', { exact: true }).fill(user.username);
  await page.getByLabel('Password', { exact: true }).fill(user.password);
  await page.getByLabel('Confirm password', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Quick add' })).toBeVisible();
  return user;
}

async function accountHeaders(page: Page): Promise<Record<string, string>> {  const response = await page.request.get('/api/auth-state');
  expect(response.status()).toBe(200);
  const state = await response.json();
  return { 'X-Donelog-Account-ID': String(state.user.id) };
}

/** The design puts the Views (All open, Next 7 days, …) in the sidebar, so on a phone the menu opens first. */
async function showAllOpen(page: Page): Promise<void> {
  const width = page.viewportSize()?.width ?? 1280;
  if (width < 900) await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('button', { name: /^All open/ }).first().click();
  await expect(page.locator('.chip', { hasText: 'All open' })).toBeVisible();
}

async function seedLegacyOutbox(page: Page): Promise<void> {
  await page.route('**/__legacy_seed', (route) => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>Seed legacy outbox</title>',
  }));
  await page.goto('/__legacy_seed');
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('donelog', 1);
      open.onupgradeneeded = () => {
        const database = open.result;
        database.createObjectStore('outbox', { keyPath: 'id', autoIncrement: true });
        database.createObjectStore('meta', { keyPath: 'key' });
        database.createObjectStore('queryCache', { keyPath: 'key' });
      };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const database = open.result;
        const transaction = database.transaction('outbox', 'readwrite');
        const outbox = transaction.objectStore('outbox');
        outbox.add({
          client_op_id: 'legacy-recover-create',
          op: { type: 'create-task', input: { title: 'Recovered legacy task' } },
          created_at: '2026-01-01T09:00:00.000Z',
        });
        outbox.add({
          client_op_id: 'legacy-discard-create',
          op: { type: 'create-task', input: { title: 'Discarded legacy task' } },
          created_at: '2026-01-02T09:00:00.000Z',
        });
        transaction.oncomplete = () => { database.close(); resolve(); };
        transaction.onerror = () => reject(transaction.error);
      };
    });
  });
  await page.unroute('**/__legacy_seed');
}

async function capture(page: Page, title: string) {
  await page.getByRole('textbox', { name: 'Quick add' }).fill(title);
  await page.getByRole('button', { name: 'Log it', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Quick add' })).toHaveValue('');
}

function listedTask(page: Page, title: string) {
  return page.locator('.list').getByText(title, { exact: true });
}

test('signup and capture persist a server task', async ({ page }) => {
  const user = await signUp(page);
  const title = `Browser task ${Date.now()}`;

  await capture(page, title);
  await showAllOpen(page);

  await expect(listedTask(page, title)).toBeVisible();
  const me = await page.request.get('/api/me', { headers: await accountHeaders(page) });
  expect(me.status()).toBe(200);
  await expect(me.json()).resolves.toMatchObject({ user: { username: user.username } });
});

test('web attachment downloads send the verified account header', async ({ page }) => {
  await signUp(page);
  const title = `Attachment task ${Date.now()}`;
  await capture(page, title);
  await showAllOpen(page);
  await listedTask(page, title).click();
  await page.locator('#f-attachment').setInputFiles({
    name: 'account-download.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('private attachment bytes'),
  });
  await expect(page.getByText('account-download.txt', { exact: true })).toBeVisible();

  const headers = await accountHeaders(page);
  const request = page.waitForRequest((item) => item.url().endsWith('/download') && item.method() === 'GET');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();

  expect((await request).headers()['x-donelog-account-id']).toBe(headers['X-Donelog-Account-ID']);
  expect((await download).suggestedFilename()).toBe('account-download.txt');
});

test('web event stream authenticates with the verified account', async ({ page }) => {
  const stream = page.waitForResponse((response) => new URL(response.url()).pathname === '/events');
  await signUp(page);
  const response = await stream;
  const headers = await accountHeaders(page);

  expect(response.status()).toBe(200);
  expect(response.request().headers()['x-donelog-account-id']).toBe(headers['X-Donelog-Account-ID']);
});

test('quick-add time defaults to the current account time', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-26T16:42:00Z'));
  await signUp(page);
  const state = await page.request.get('/api/auth-state');
  expect((await state.json()).user.timezone).toBe('UTC');
  const expected = '16:42';

  const request = page.waitForRequest((item) => item.url().endsWith('/api/tasks') && item.method() === 'POST');
  await page.getByRole('textbox', { name: 'Quick add' }).fill('Default timed task');
  // The composer is a single line until there is a draft; typing reveals the clock.
  await expect(page.getByLabel('Due time')).toHaveValue(expected);
  await page.getByRole('button', { name: 'Log it', exact: true }).click();
  expect((await request).postDataJSON()).toMatchObject({ due_time: expected });
});

test('quick-add time follows typed times and clock overrides', async ({ page }) => {
  await signUp(page);
  const input = page.getByRole('textbox', { name: 'Quick add' });
  const time = page.getByLabel('Due time');

  await input.fill('Call dentist tomorrow 14:35');
  await expect(time).toHaveValue('14:35');
  await time.fill('18:20');
  await expect(time).toHaveValue('18:20');

  const request = page.waitForRequest((item) => item.url().endsWith('/api/tasks') && item.method() === 'POST');
  await page.getByRole('button', { name: 'Log it', exact: true }).click();
  expect((await request).postDataJSON()).toMatchObject({ due_time: '18:20' });
});

test('quick-add reminder clock follows a typed reminder time and manual edits', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-28T01:24:00Z'));
  await signUp(page);
  const input = page.getByRole('textbox', { name: 'Quick add' });
  const time = page.getByLabel('Due time');

  await input.fill('Call family Sunday remind 11am');
  await expect(time).toHaveValue('11:00');
  await time.fill('12:15');
  await expect(time).toHaveValue('12:15');

  const expectedReminder = '2026-11-29T12:15:00.000Z';
  const request = page.waitForRequest((item) => item.url().endsWith('/api/tasks') && item.method() === 'POST');
  await page.getByRole('button', { name: 'Log it', exact: true }).click();
  expect((await request).postDataJSON()).toMatchObject({
    due_at: '2026-11-29',
    due_time: '12:15',
    remind_at: expectedReminder,
    reminder_enabled: true,
  });
});

test('long quick-add drafts keep the final line inside the editor', async ({ page }) => {
  await page.setViewportSize({ width: 411, height: 914 });
  await signUp(page);
  const input = page.getByRole('textbox', { name: 'Quick add' });
  await input.fill('Can we get the Adhan notification on wearables like Huawei Band, Apple Watch, or Samsung');

  await expect.poll(() => input.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => {
    const textarea = document.querySelector<HTMLTextAreaElement>('#capture-input')!;
    const bar = document.querySelector<HTMLElement>('.capbar')!;
    const tb = textarea.getBoundingClientRect();
    const bb = bar.getBoundingClientRect();
    return {
      cappedHeight: textarea.clientHeight <= 84,
      insideComposer: tb.bottom <= bb.bottom + 0.5,
      noHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth,
    };
  })).toEqual({ cappedHeight: true, insideComposer: true, noHorizontalOverflow: true });
});

test('Reset clears local state without deleting the server task', async ({ page }) => {
  await signUp(page);
  const title = `Reset survivor ${Date.now()}`;
  await capture(page, title);

  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Reset local data…', exact: true }).click();
  await page.getByRole('button', { name: 'Yes, reset this device', exact: true }).click();
  // Reset reloads the app, which restores the last view (Settings) rather than Today.
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Today/ }).click();
  await expect(page.getByRole('textbox', { name: 'Quick add' })).toBeVisible();
  await showAllOpen(page);

  await expect(listedTask(page, title)).toBeVisible();
});

test('failed logout keeps the signed-in session', async ({ page }) => {
  const user = await signUp(page);
  await page.route('**/api/logout', (route) => route.fulfill({
    status: 503,
    contentType: 'application/json',
    body: JSON.stringify({ error: 'temporarily unavailable' }),
  }));

  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: /Sign out/ }).click();
  await page.getByRole('button', { name: 'Yes, sign out', exact: true }).click();

  await expect(page.getByText('Could not sign out', { exact: true })).toBeVisible();
  const me = await page.request.get('/api/me', { headers: await accountHeaders(page) });
  expect(me.status()).toBe(200);
  await expect(me.json()).resolves.toMatchObject({ user: { username: user.username } });
});

test('offline capture replays after connectivity returns', async ({ page, context }) => {
  await signUp(page);
  const title = `Offline replay ${Date.now()}`;

  await context.setOffline(true);
  await capture(page, title);
  await expect(page.getByText('Offline — queued, will sync.', { exact: true })).toBeVisible();
  await context.setOffline(false);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Quick add' })).toBeVisible();
  await showAllOpen(page);

  await expect(listedTask(page, title)).toBeVisible({ timeout: 15_000 });
});

test('offline capture resets quick-add controls for the next task', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date('2026-11-26T16:42:00Z'));
  await page.setViewportSize({ width: 411, height: 914 });
  await signUp(page);
  const input = page.getByRole('textbox', { name: 'Quick add' });
  const flag = page.getByRole('button', { name: 'Flag as urgent', exact: true });
  const remind = page.getByRole('button', { name: 'Remind me', exact: true });
  const time = page.getByLabel('Due time');
  const initialHeight = await input.evaluate((el) => getComputedStyle(el).height);
  const expectReset = async () => {
    await expect(input).toHaveValue('');
    expect(await input.evaluate((el) => getComputedStyle(el).height)).toBe(initialHeight);
    // The composer only shows its controls while a draft exists.
    await input.fill('next task');
    await expect(flag).toHaveAttribute('aria-pressed', 'false');
    await expect(remind).toHaveAttribute('aria-pressed', 'false');
    await expect(time).toHaveValue('16:42');
    await input.fill('');
  };

  await context.setOffline(true);
  await input.fill('A long offline task title that wraps onto several lines so its composer grows before it is queued');
  await flag.click();
  await remind.click();
  await time.fill('09:17');
  await expect(flag).toHaveAttribute('aria-pressed', 'true');
  await expect(remind).toHaveAttribute('aria-pressed', 'true');
  await expect(time).toHaveValue('09:17');
  expect(await input.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(Number.parseFloat(initialHeight));

  await page.getByRole('button', { name: 'Log it', exact: true }).click();
  await expect(page.getByText('Offline — queued, will sync.', { exact: true })).toBeVisible();
  await expectReset();

  await input.fill('Second offline task');
  await page.getByRole('button', { name: 'Log it', exact: true }).click();
  await expect(page.getByText('Offline — queued, will sync.', { exact: true })).toBeVisible();
  await expectReset();
});

test('legacy offline changes keep contents hidden and recover only explicitly transferred work', async ({ page }) => {
  await seedLegacyOutbox(page);
  await signUp(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Settings', exact: true }).click();

  const heading = page.getByRole('heading', { name: 'Older offline changes' });
  await expect(heading).toBeVisible();
  await expect(page.getByText(/contents stay hidden/i)).toBeVisible();
  await expect(page.getByText(/Create “Recovered legacy task”/)).toHaveCount(0);
  await expect(page.getByText(/Create “Discarded legacy task”/)).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Select change 1' }).check();
  await page.getByRole('button', { name: 'Recover selected' }).click();
  const confirmation = page.getByRole('alertdialog', { name: 'Confirm recover' });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole('button', { name: 'Yes, recover' }).click();

  await expect(page.getByText(/Create “Recovered legacy task”/)).toHaveCount(0);
  await expect(page.getByText(/Create “Discarded legacy task”/)).toHaveCount(0);
  const headers = await accountHeaders(page);
  await expect.poll(async () => {
    const response = await page.request.get('/api/tasks?view=all', { headers });
    const body = await response.json();
    return body.tasks.map((task: { title: string }) => task.title);
  }).toContain('Recovered legacy task');

  await page.getByRole('checkbox', { name: 'Select change 2' }).check();
  await page.getByRole('button', { name: 'Discard selected' }).click();
  const discardConfirmation = page.getByRole('alertdialog', { name: 'Confirm discard' });
  await expect(discardConfirmation).toBeVisible();
  await discardConfirmation.getByRole('button', { name: 'Yes, discard' }).click();
  await expect(heading).toHaveCount(0);

  const response = await page.request.get('/api/tasks?view=all', { headers });
  const body = await response.json();
  expect(body.tasks.map((task: { title: string }) => task.title)).not.toContain('Discarded legacy task');
});

test('legacy offline changes stay locked when account verification mismatches', async ({ page }) => {
  await seedLegacyOutbox(page);
  await signUp(page);
  await page.route('**/api/me', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ user: { id: 999999, username: 'another-account' } }),
  }));
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Settings', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Older offline changes' })).toBeVisible();
  await expect(page.getByText(/could not verify this account/i)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Recover selected' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Discard selected' })).toHaveCount(0);
  await expect(page.getByText(/Create “Recovered legacy task”/)).toHaveCount(0);
  await expect(page.getByText(/Create “Discarded legacy task”/)).toHaveCount(0);
});

test('logging out in one tab clears another tab without restoring stale data', async ({ page, context }) => {
  await signUp(page);
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByRole('textbox', { name: 'Quick add' })).toBeVisible();

  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: /Sign out/ }).click();
  await page.getByRole('button', { name: 'Yes, sign out', exact: true }).click();

  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(other.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(other.getByRole('textbox', { name: 'Quick add' })).toHaveCount(0);
  await other.reload();
  await expect(other.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(other.getByRole('textbox', { name: 'Quick add' })).toHaveCount(0);
  await other.close();
});

test('record then undo restores the task to the list', async ({ page }) => {
  await signUp(page);
  const title = `Record me ${Date.now()}`;
  await capture(page, title);
  await showAllOpen(page);

  const row = page.locator('.row', { hasText: title });
  await row.hover();
  await row.getByRole('button', { name: `Record ${title}`, exact: true }).click();

  const toast = page.locator('.toast.undo');
  await expect(toast).toBeVisible();
  await toast.getByRole('button', { name: 'UNDO' }).click();
  await expect(page.locator('.list').getByText(title, { exact: true })).toBeVisible();
});

test('defer marks the row as deferred and keeps it in the ledger', async ({ page }) => {
  await signUp(page);
  const title = `Defer me ${Date.now()}`;
  await capture(page, title);
  await showAllOpen(page);

  const row = page.locator('.row', { hasText: title });
  await row.hover();
  await row.getByRole('button', { name: `Defer ${title} to tomorrow`, exact: true }).click();
  await expect(row.locator('.defb')).toContainText('deferred');

  const headers = await accountHeaders(page);
  await expect.poll(async () => {
    const response = await page.request.get('/api/tasks?view=all', { headers });
    const body = await response.json();
    const found = body.tasks.find((t: { title: string }) => t.title === title);
    return found?.status;
  }).toBe('deferred');
});

test('layout holds at 390 / 820 / 1280 / 1600 in all three themes', async ({ page }) => {
  test.setTimeout(240_000);
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  await signUp(page);
  const headers = await accountHeaders(page);
  for (const theme of ['near-black', 'charcoal', 'paper']) {
    for (const width of [390, 820, 1280, 1600]) {
      const saved = await page.request.put('/api/settings', { headers, data: { theme } });
      expect(saved.ok()).toBe(true);
      await page.setViewportSize({ width, height: 900 });
      await page.reload();
      await expect(page.getByRole('textbox', { name: 'Quick add' })).toBeVisible();

      // The theme arrives with the settings fetch after reload, so wait for it
      // to settle instead of sampling the first painted frame.
      await expect
        .poll(() => page.evaluate(() => document.documentElement.dataset.theme), { message: `${theme} at ${width}` })
        .toBe(theme);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${theme} at ${width}`).toBeLessThanOrEqual(1);
    }
  }
  expect(pageErrors).toEqual([]);
});
