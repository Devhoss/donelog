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
}

async function openCalendar(page: Page) {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Calendar/ }).click();
  await expect(page.getByRole('heading', { name: 'Calendar', level: 1 })).toBeVisible();
}

test('calendar adds a timed task, opens it, completes it and keeps the history entry', async ({ page }) => {
  await signUp(page);
  await openCalendar(page);
  await expect(page.getByRole('button', { name: 'Week', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: 'Add task', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add task' });
  await dialog.getByLabel('Title').fill('Calendar dentist');
  await dialog.getByLabel('Time · optional').fill('10:30');
  await dialog.getByRole('button', { name: 'Add task', exact: true }).click();
  await expect(dialog).toBeHidden();

  const card = page.getByRole('button', { name: /Scheduled: Calendar dentist/ }).first();
  await expect(card).toBeVisible();
  await card.click();

  const drawer = page.getByRole('dialog', { name: 'Task detail' });
  await expect(drawer).toBeVisible();
  await drawer.getByRole('button', { name: /Complete/ }).click();
  await drawer.getByRole('button', { name: 'Close detail' }).click();

  await expect(page.getByRole('button', { name: /Completed \(history\): Calendar dentist/ }).first()).toBeVisible();
});

test('a projected occurrence opens a forecast labelled as not saved', async ({ page }) => {
  await signUp(page);
  await openCalendar(page);

  await page.getByRole('button', { name: 'Add task', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add task' });
  await dialog.getByLabel('Title').fill('Daily standup');
  await dialog.getByLabel('Repeat').selectOption('daily');
  await dialog.getByRole('button', { name: 'Add task', exact: true }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'Agenda', exact: true }).click();
  await page.getByRole('button', { name: 'Show later' }).click();
  const forecast = page.getByRole('button', { name: /Forecast, not a saved task/ }).filter({ hasText: 'Daily standup' }).first();
  await expect(forecast).toBeVisible();
  await forecast.click();

  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('This is a forecast, not a saved task.')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Open current occurrence' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
});

test('filters combine across layers and search', async ({ page }) => {
  await signUp(page);
  await openCalendar(page);

  await page.getByRole('button', { name: 'Add task', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add task' });
  await dialog.getByLabel('Title').fill('Filter visible task');
  await dialog.getByRole('button', { name: 'Add task', exact: true }).click();
  await expect(dialog).toBeHidden();
  const card = page.getByRole('button', { name: /Scheduled: Filter visible task/ }).first();
  await expect(card).toBeVisible();

  const filters = page.getByRole('group', { name: 'Calendar filters' });
  await filters.getByLabel('Schedule').uncheck();
  await filters.getByLabel('Forecasts').uncheck();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Unscheduled tasks' })).toHaveCount(0);

  await filters.getByLabel('Schedule').check();
  await expect(card).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search tasks' }).fill('no such task title');
  await expect(card).toHaveCount(0);
});

test('mobile calendar defaults to agenda and opens the filters sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signUp(page);
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: /Calendar/ }).click();
  await expect(page.getByRole('heading', { name: 'Calendar', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Agenda', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Calendar filters' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText('Legend')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
});

test('G then C opens the calendar and the view survives a reload', async ({ page }) => {
  await signUp(page);
  await page.keyboard.press('g');
  await page.keyboard.press('c');
  await expect(page.getByRole('heading', { name: 'Calendar', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Calendar', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Month', exact: true })).toHaveAttribute('aria-pressed', 'true');
});
