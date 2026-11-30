import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./native', () => ({
  isNative: () => false,
  deviceLabel: () => 'Browser',
  normalizeServerUrl: (value: string) => value,
  readStoredServerUrl: async () => null,
  readStoredToken: async () => null,
  writeStoredServerUrl: async () => {},
  writeStoredToken: async () => {},
}));

import { AuthChangedError, setAuthToken } from './api';
import { buildReminderPatch, normalizeSettings, settingsApi } from './settings-api';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => setAuthToken(null));

afterEach(() => {
  vi.unstubAllGlobals();
  setAuthToken(null);
});

describe('phone reminder settings', () => {
  it('normalizes the server phone reminder switch', () => {
    expect(normalizeSettings({ phone_reminders: false }).phone_reminders).toBe(false);
    expect(normalizeSettings({}).phone_reminders).toBe(true);
    expect(normalizeSettings({ phone_reminders: 'false' }).phone_reminders).toBe(true);
  });

  it('includes the switch in reminder patches and settings requests', async () => {
    const fetchMock = vi.fn(async (_href: string, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toEqual({ phone_reminders: false });
      return new Response(JSON.stringify({ settings: { phone_reminders: false } }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    expect(buildReminderPatch({ phone_reminders: false })).toEqual({ phone_reminders: false });
    await expect(settingsApi.put({ phone_reminders: false })).resolves.toMatchObject({ phone_reminders: false });
  });

  it('rejects a delayed settings failure after credentials change', async () => {
    const response = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn(() => response.promise));
    const pending = settingsApi.get();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    setAuthToken('new-account-token');
    response.resolve(new Response(JSON.stringify({ error: 'old account failure' }), { status: 500 }));

    await expect(pending).rejects.toBeInstanceOf(AuthChangedError);
  });
});
