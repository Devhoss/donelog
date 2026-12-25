import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  AuthChangedError,
  api,
  captureAuth,
  clearCurrentCredentials,
  getApiBase,
  requestInit,
  setApiBase,
  setUnauthorizedHandler,
  setWebAccountId,
} from './api';

const initialApiBase = getApiBase();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(() => {
  vi.clearAllMocks();
  setWebAccountId(null);
  setUnauthorizedHandler(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  setApiBase(initialApiBase);
  setWebAccountId(null);
  setUnauthorizedHandler(null);
});

describe('request framing', () => {
  it('sends the cookie session with the verified account header', () => {
    const init = requestInit({ method: 'POST', body: '{}' }, { generation: 0, webAccountId: 4 });

    expect(init.credentials).toBe('include');
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json', 'X-Donelog-Account-ID': '4' });
    expect(init.headers).not.toHaveProperty('Authorization');
  });

  it('omits the account header before an account is verified', () => {
    const init = requestInit(undefined, { generation: 0, webAccountId: null });

    expect(init.headers).not.toHaveProperty('X-Donelog-Account-ID');
  });

  it('lets the browser set the multipart boundary', () => {
    const init = requestInit({ method: 'POST', body: new FormData() }, { generation: 0, webAccountId: 4 });

    expect(init.headers).not.toHaveProperty('Content-Type');
    expect(init.headers).toMatchObject({ 'X-Donelog-Account-ID': '4' });
  });

  it('keeps caller headers such as the event-stream Accept', () => {
    const init = requestInit({ headers: { Accept: 'text/event-stream' } }, { generation: 0, webAccountId: 4 });

    expect(init.headers).toMatchObject({ Accept: 'text/event-stream' });
  });
});

describe('unauthorized API responses', () => {
  it('clears the account before returning the user to login', async () => {
    const unauthorized = vi.fn(() => {
      expect(captureAuth().webAccountId).toBeNull();
    });
    setWebAccountId(7);
    setUnauthorizedHandler(unauthorized);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'unauthorized' }, 401)));

    await expect(api.getMe()).rejects.toBeInstanceOf(ApiError);

    expect(captureAuth().webAccountId).toBeNull();
    await Promise.resolve();
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });

  it('does not sign the user out when login itself returns 401', async () => {
    const unauthorized = vi.fn();
    setUnauthorizedHandler(unauthorized);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'bad credentials' }, 401)));

    await expect(api.login('alice', 'wrong')).rejects.toMatchObject({ status: 401 });

    await Promise.resolve();
    expect(unauthorized).not.toHaveBeenCalled();
  });

  it('does not clear a newer account when an older request fails late', async () => {
    let finish!: (value: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
    setWebAccountId(7);

    const pending = api.getMe();
    setApiBase(getApiBase());
    setWebAccountId(9);
    finish(jsonResponse({ error: 'unauthorized' }, 401));

    await expect(pending).rejects.toBeInstanceOf(AuthChangedError);
    expect(captureAuth().webAccountId).toBe(9);
  });

  it('rejects a response body that arrives after re-authentication', async () => {
    let finish!: (value: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
    setWebAccountId(7);

    const pending = api.getMe();
    setApiBase(getApiBase());
    setWebAccountId(9);
    finish(jsonResponse({ user: { id: 7 } }));

    await expect(pending).rejects.toBeInstanceOf(AuthChangedError);
  });

  it('clears credentials without notifying when asked explicitly', () => {
    const unauthorized = vi.fn();
    setWebAccountId(7);
    setUnauthorizedHandler(unauthorized);

    clearCurrentCredentials();

    expect(captureAuth().webAccountId).toBeNull();
    expect(unauthorized).not.toHaveBeenCalled();
  });
});

describe('sign-in endpoints', () => {
  it('posts the identifier and password without native payloads', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ user: { id: 7 } }));
    vi.stubGlobal('fetch', fetchMock);
    const before = captureAuth().generation;

    await api.login('alice', 'secret');

    expect(fetchMock).toHaveBeenCalledWith('/api/login', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ identifier: 'alice', password: 'secret' }),
    }));
    expect(captureAuth().generation).toBeGreaterThan(before);
    expect(captureAuth().webAccountId).toBeNull();
  });

  it('creates an account with the signup contract', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ user: { id: 8 } }, 201));
    vi.stubGlobal('fetch', fetchMock);

    await api.signup('alice@example.com', 'alice', 'secret123');

    expect(fetchMock).toHaveBeenCalledWith('/api/signup', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ email: 'alice@example.com', username: 'alice', password: 'secret123' }),
    }));
    expect(captureAuth().webAccountId).toBeNull();
  });
});

describe('logout', () => {
  it('clears the account after the server revokes the session', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ok: true })));
    setWebAccountId(5);

    await api.logout();

    expect(captureAuth().webAccountId).toBeNull();
  });

  it('clears the account even when the session was already revoked', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'unauthorized' }, 401)));
    setWebAccountId(5);

    await expect(api.logout()).rejects.toMatchObject({ status: 401 });

    expect(captureAuth().webAccountId).toBeNull();
  });

  it('keeps the account when the server cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    setWebAccountId(5);

    await expect(api.logout()).rejects.toBeTruthy();

    expect(captureAuth().webAccountId).toBe(5);
  });

  it('refuses to log out a superseded credential generation', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ok: true })));
    setWebAccountId(5);
    const stale = captureAuth();
    setWebAccountId(6);

    await expect(api.logout(stale)).rejects.toBeInstanceOf(AuthChangedError);
    expect(captureAuth().webAccountId).toBe(6);
  });
});

describe('task endpoints', () => {
  it('requests the change delta from the stream path', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ tasks: [], cursor: 42 }));
    vi.stubGlobal('fetch', fetchMock);

    await api.getChanges(41);

    expect(fetchMock).toHaveBeenCalledWith('/changes?since=41', expect.objectContaining({
      credentials: 'include',
    }));
  });

  it('surfaces the server error body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'nope' }, 422)));

    await expect(api.createTask({ title: 'x' } as never)).rejects.toMatchObject({ status: 422 });
  });

  it('requests the calendar range for the given dates', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({
      from: '2026-12-01',
      to: '2026-12-31',
      timezone: 'Africa/Cairo',
      tasks: [],
      series: [],
      activity: [],
    }));
    vi.stubGlobal('fetch', fetchMock);

    const range = await api.getCalendar('2026-12-01', '2026-12-31');

    expect(fetchMock).toHaveBeenCalledWith('/api/calendar?from=2026-12-01&to=2026-12-31', expect.objectContaining({
      credentials: 'include',
    }));
    expect(range.timezone).toBe('Africa/Cairo');
  });
});
