import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  isNative: vi.fn(() => true),
  deviceLabel: vi.fn(() => 'Android app'),
  readStoredServerUrl: vi.fn(async (_url: string | null): Promise<string | null> => null),
  readStoredToken: vi.fn(async (_token: string | null): Promise<string | null> => null),
  readStoredTokenWrite: vi.fn(async (): Promise<string | null> => null),
  writeStoredServerUrl: vi.fn(async (_url: string | null) => {}),
  writeStoredToken: vi.fn(async (_token: string | null) => {}),
  writeStoredTokenWrite: vi.fn(async (_marker: string | null) => {}),
}));

vi.mock('./native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./native')>()),
  ...native,
}));

import { activateNativeServer, api, ApiError, AuthChangedError, authHeaders, captureAuth, clearCurrentCredentials, getApiBase, initNativeApi, probeServer, requestInit, setApiBase, setAuthToken, setUnauthorizedHandler, setWebAccountId, switchNativeServer } from './api';

const initialApiBase = getApiBase();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(async () => {
  vi.clearAllMocks();
  await initNativeApi();
  native.isNative.mockReturnValue(true);
  native.writeStoredToken.mockReset();
  native.writeStoredToken.mockImplementation(async () => {});
  native.readStoredTokenWrite.mockReset();
  native.readStoredTokenWrite.mockImplementation(async () => null);
  native.writeStoredTokenWrite.mockReset();
  native.writeStoredTokenWrite.mockImplementation(async () => {});
  native.writeStoredServerUrl.mockReset();
  native.writeStoredServerUrl.mockImplementation(async () => {});
  setAuthToken(null);
  setUnauthorizedHandler(null);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setApiBase(initialApiBase);
  setAuthToken(null);
  setUnauthorizedHandler(null);
});

describe('unauthorized API responses', () => {
  it('clears native credentials before returning the user to login', async () => {
    let finishStorage!: () => void;
    native.writeStoredToken.mockImplementationOnce(() => new Promise<void>((resolve) => { finishStorage = resolve; }));
    const unauthorized = vi.fn(() => {
      expect(authHeaders()).toEqual({});
    });
    setAuthToken('revoked-token');
    setUnauthorizedHandler(unauthorized);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'unauthorized' }, 401)));

    await expect(api.listTasks('all')).rejects.toMatchObject({ status: 401 });

    expect(authHeaders()).toEqual({});
    expect(native.writeStoredToken).toHaveBeenCalledWith(null);
    expect(unauthorized).not.toHaveBeenCalled();
    finishStorage();
    await vi.waitFor(() => expect(unauthorized).toHaveBeenCalledTimes(1));
  });

  it('returns the user to login even when revoked-token storage removal fails', async () => {
    native.writeStoredToken.mockRejectedValueOnce(new Error('storage unavailable'));
    const unauthorized = vi.fn();
    setAuthToken('revoked-token');
    setUnauthorizedHandler(unauthorized);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'unauthorized' }, 401)));

    await expect(api.listTasks('all')).rejects.toMatchObject({ status: 401 });

    expect(authHeaders()).toEqual({});
    await vi.waitFor(() => expect(unauthorized).toHaveBeenCalledTimes(1));
  });

  it('does not clear a token when login itself returns 401', async () => {
    setAuthToken('previous-token');
    const unauthorized = vi.fn();
    setUnauthorizedHandler(unauthorized);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'wrong credentials' }, 401)));

    await expect(api.login('alice', 'wrong-password')).rejects.toMatchObject({ status: 401 });

    expect(authHeaders()).toEqual({ Authorization: 'Bearer previous-token' });
    expect(native.writeStoredToken).not.toHaveBeenCalled();
    expect(unauthorized).not.toHaveBeenCalled();
  });

  it('rejects a delayed 401 from an earlier credential generation without clearing newer credentials', async () => {
    let finishOldRequest!: (response: Response) => void;
    const oldResponse = new Promise<Response>((resolve) => { finishOldRequest = resolve; });
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(() => oldResponse)
      .mockImplementationOnce(async () => jsonResponse({ user: { id: 1, username: 'alice' }, token: 'fresh-token' })));
    const unauthorized = vi.fn();
    setAuthToken('revoked-token');
    setUnauthorizedHandler(unauthorized);

    const pending = api.listTasks('all');
    const failure = pending.catch((error: unknown) => error);
    await api.login('alice', 'new-password');
    finishOldRequest(jsonResponse({ error: 'unauthorized' }, 401));
    expect(await failure).toBeInstanceOf(AuthChangedError);
    await Promise.resolve();

    expect(authHeaders()).toEqual({ Authorization: 'Bearer fresh-token' });
    expect(native.writeStoredToken.mock.calls).toEqual([['fresh-token']]);
    expect(unauthorized).not.toHaveBeenCalled();
  });

  it('rejects an old non-2xx response whose body finishes after re-login', async () => {
    let finishBody!: (body: string) => void;
    let markBodyStarted!: () => void;
    const bodyStarted = new Promise<void>((resolve) => { markBodyStarted = resolve; });
    const body = new Promise<string>((resolve) => { finishBody = resolve; });
    const oldResponse = {
      ok: false,
      status: 503,
      text: () => {
        markBodyStarted();
        return body;
      },
    } as unknown as Response;
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(async () => oldResponse)
      .mockImplementationOnce(async () => jsonResponse({ user: { id: 1, username: 'alice' }, token: 'fresh-token' })));
    setAuthToken('old-token');

    const pending = api.listTasks('all');
    const failure = pending.catch((error: unknown) => error);
    await bodyStarted;
    await api.login('alice', 'new-password');
    finishBody(JSON.stringify({ error: 'old account unavailable' }));

    expect(await failure).toBeInstanceOf(AuthChangedError);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer fresh-token' });
    expect(native.writeStoredToken.mock.calls).toEqual([['fresh-token']]);
  });

  it('rejects a delayed old-token network failure after re-login', async () => {
    let failRequest!: (error: Error) => void;
    const response = new Promise<Response>((_resolve, reject) => { failRequest = reject; });
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(() => response)
      .mockImplementationOnce(async () => jsonResponse({ user: { id: 1, username: 'alice' }, token: 'fresh-token' })));
    setAuthToken('old-token');

    const pending = api.listTasks('all');
    const failure = pending.catch((error: unknown) => error);
    await api.login('alice', 'new-password');
    failRequest(new TypeError('Failed to fetch'));

    expect(await failure).toBeInstanceOf(AuthChangedError);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer fresh-token' });
    expect(native.writeStoredToken.mock.calls).toEqual([['fresh-token']]);
  });

  it('rejects an older native login response after a newer sign-in', async () => {
    let finishOldLogin!: (response: Response) => void;
    const oldLoginResponse = new Promise<Response>((resolve) => { finishOldLogin = resolve; });
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(() => oldLoginResponse)
      .mockImplementationOnce(async () => jsonResponse({ user: { id: 1, username: 'alice' }, token: 'fresh-token' })));

    const oldLogin = api.login('alice', 'old-password');
    await api.login('alice', 'new-password');
    finishOldLogin(jsonResponse({ user: { id: 1, username: 'alice' }, token: 'stale-token' }));

    await expect(oldLogin).rejects.toThrow('Credentials changed during sign-in.');
    expect(authHeaders()).toEqual({ Authorization: 'Bearer fresh-token' });
    expect(native.writeStoredToken.mock.calls).toEqual([['fresh-token']]);
  });

  it('keeps the newer native sign-in when both responses arrive in the same turn', async () => {
    let finishOldLogin!: (response: Response) => void;
    let finishNewLogin!: (response: Response) => void;
    const oldLoginResponse = new Promise<Response>((resolve) => { finishOldLogin = resolve; });
    const newLoginResponse = new Promise<Response>((resolve) => { finishNewLogin = resolve; });
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(() => oldLoginResponse)
      .mockImplementationOnce(() => newLoginResponse));

    const oldLogin = api.login('alice', 'old-password');
    const newLogin = api.login('bob', 'new-password');
    finishOldLogin(jsonResponse({ user: { id: 1, username: 'alice' }, token: 'stale-token' }));
    finishNewLogin(jsonResponse({ user: { id: 2, username: 'bob' }, token: 'fresh-token' }));
    const [oldResult, newResult] = await Promise.allSettled([oldLogin, newLogin]);

    expect(oldResult.status).toBe('rejected');
    expect(oldResult.status === 'rejected' && oldResult.reason).toBeInstanceOf(AuthChangedError);
    expect(newResult.status).toBe('fulfilled');
    expect(native.writeStoredToken.mock.calls).toEqual([['fresh-token']]);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer fresh-token' });
  });

  it('skips a stale native token write waiting behind another credential write', async () => {
    let finishClear!: () => void;
    native.writeStoredToken.mockImplementation(async (token: string | null) => {
      if (token === null) await new Promise<void>((resolve) => { finishClear = resolve; });
    });
    setAuthToken('revoked-token');
    clearCurrentCredentials();
    await vi.waitFor(() => expect(finishClear).toBeTypeOf('function'));
    let finishOldLogin!: (response: Response) => void;
    let finishNewLogin!: (response: Response) => void;
    const oldLoginResponse = new Promise<Response>((resolve) => { finishOldLogin = resolve; });
    const newLoginResponse = new Promise<Response>((resolve) => { finishNewLogin = resolve; });
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(() => oldLoginResponse)
      .mockImplementationOnce(() => newLoginResponse));

    const oldLogin = api.login('alice', 'old-password');
    finishOldLogin(jsonResponse({ user: { id: 1, username: 'alice' }, token: 'stale-token' }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const newLogin = api.login('bob', 'new-password');
    const settled = Promise.allSettled([oldLogin, newLogin]);
    finishNewLogin(jsonResponse({ user: { id: 2, username: 'bob' }, token: 'fresh-token' }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(native.writeStoredToken.mock.calls).toEqual([[null]]);
    finishClear();
    const [oldResult, newResult] = await settled;

    expect(oldResult.status).toBe('rejected');
    expect(oldResult.status === 'rejected' && oldResult.reason).toBeInstanceOf(AuthChangedError);
    expect(newResult.status).toBe('fulfilled');
    expect(native.writeStoredToken.mock.calls).toEqual([[null], ['fresh-token']]);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer fresh-token' });
  });

  it('repairs an in-progress stale token write before rejecting the older sign-in', async () => {
    let stored: string | null = null;
    let finishWrite!: () => void;
    let markWriteStarted!: () => void;
    const writeStarted = new Promise<void>((resolve) => { markWriteStarted = resolve; });
    native.writeStoredToken.mockImplementation(async (token: string | null) => {
      if (token === 'stale-token') {
        markWriteStarted();
        await new Promise<void>((resolve) => { finishWrite = resolve; });
      }
      stored = token;
    });
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(async () => jsonResponse({ user: { id: 1, username: 'alice' }, token: 'stale-token' }))
      .mockImplementationOnce(async () => jsonResponse({ error: 'wrong credentials' }, 401)));

    const oldLogin = api.login('alice', 'old-password');
    const oldResult = Promise.allSettled([oldLogin]);
    await writeStarted;
    await expect(api.login('bob', 'new-password')).rejects.toMatchObject({ status: 401 });
    finishWrite();
    const [settled] = await oldResult;

    expect(settled.status).toBe('rejected');
    expect(settled.status === 'rejected' && settled.reason).toBeInstanceOf(AuthChangedError);
    expect(stored).toBeNull();
    expect(authHeaders()).toEqual({});
    expect(native.writeStoredToken.mock.calls).toEqual([['stale-token'], [null]]);
  });

  it('does not restore an unapproved token when stale-write repair fails', async () => {
    const origin = 'https://mock.example';
    let stored: string | null = null;
    let marker: string | null = null;
    let finishWrite!: () => void;
    let markWriteStarted!: () => void;
    const writeStarted = new Promise<void>((resolve) => { markWriteStarted = resolve; });
    native.writeStoredTokenWrite.mockImplementation(async (value) => { marker = value; });
    native.writeStoredToken.mockImplementation(async (token) => {
      if (token === 'stale-token') {
        markWriteStarted();
        await new Promise<void>((resolve) => { finishWrite = resolve; });
        stored = token;
      } else if (token === null) {
        throw new Error('repair storage unavailable');
      } else {
        stored = token;
      }
    });
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(async () => jsonResponse({ user: { id: 1, username: 'alice' }, token: 'stale-token' }))
      .mockImplementationOnce(async () => jsonResponse({ error: 'wrong credentials' }, 401)));
    setApiBase(origin);

    const oldLogin = api.login('alice', 'old-password');
    const oldResult = Promise.allSettled([oldLogin]);
    await writeStarted;
    await expect(api.login('bob', 'new-password')).rejects.toMatchObject({ status: 401 });
    finishWrite();
    const [settled] = await oldResult;

    expect(settled.status).toBe('rejected');
    expect(stored).toBe('stale-token');
    expect(authHeaders()).toEqual({});

    native.readStoredServerUrl.mockResolvedValueOnce(origin);
    native.readStoredToken.mockImplementationOnce(async () => stored);
    native.readStoredTokenWrite.mockImplementationOnce(async () => marker);
    setAuthToken(null);
    await initNativeApi();

    expect(authHeaders()).toEqual({});
  });

  it('does not restore the previous account when replacement token persistence fails', async () => {
    const origin = 'https://mock.example';
    let stored: string | null = 'previous-token';
    let marker: string | null = null;
    native.writeStoredTokenWrite.mockImplementation(async (value) => { marker = value; });
    native.writeStoredToken.mockImplementation(async (token) => {
      if (token === 'new-token') throw new Error('storage unavailable');
      stored = token;
    });
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ user: { id: 2, username: 'bob' }, token: 'new-token' })));
    setApiBase(origin);
    setAuthToken('previous-token');

    await expect(api.login('bob', 'password')).rejects.toThrow('storage unavailable');
    expect(authHeaders()).toEqual({});

    native.readStoredServerUrl.mockResolvedValueOnce(origin);
    native.readStoredToken.mockImplementationOnce(async () => stored);
    native.readStoredTokenWrite.mockImplementationOnce(async () => marker);
    setAuthToken(null);
    await initNativeApi();

    expect(authHeaders()).toEqual({});
  });

  it('removes the previous token when the replacement journal cannot be created', async () => {
    const origin = 'https://mock.example';
    let stored: string | null = 'previous-token';
    let marker: string | null = null;
    native.writeStoredTokenWrite.mockImplementation(async (value) => {
      if (value !== null) throw new Error('journal unavailable');
      marker = value;
    });
    native.writeStoredToken.mockImplementation(async (token) => { stored = token; });
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ user: { id: 2, username: 'bob' }, token: 'new-token' })));
    setApiBase(origin);
    setAuthToken('previous-token');

    await expect(api.login('bob', 'password')).rejects.toThrow('journal unavailable');

    expect(stored).toBeNull();
    expect(authHeaders()).toEqual({});
    native.readStoredServerUrl.mockResolvedValueOnce(origin);
    native.readStoredToken.mockImplementationOnce(async () => stored);
    native.readStoredTokenWrite.mockImplementationOnce(async () => marker);
    setAuthToken(null);
    await initNativeApi();

    expect(authHeaders()).toEqual({});
  });

  it('retains the current token when neither the replacement journal nor token removal is available', async () => {
    const origin = 'https://mock.example';
    let stored: string | null = 'previous-token';
    let marker: string | null = null;
    native.writeStoredTokenWrite.mockRejectedValueOnce(new Error('journal unavailable'));
    native.writeStoredToken.mockRejectedValueOnce(new Error('storage unavailable'));
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ user: { id: 2, username: 'bob' }, token: 'new-token' })));
    setApiBase(origin);
    setAuthToken('previous-token');

    await expect(api.login('bob', 'password')).rejects.toMatchObject({ name: 'CredentialPersistenceError' });

    expect(stored).toBe('previous-token');
    expect(authHeaders()).toEqual({ Authorization: 'Bearer previous-token' });
    native.readStoredServerUrl.mockResolvedValueOnce(origin);
    native.readStoredToken.mockImplementationOnce(async () => stored);
    native.readStoredTokenWrite.mockImplementationOnce(async () => marker);
    setAuthToken(null);
    await initNativeApi();

    expect(authHeaders()).toEqual({ Authorization: 'Bearer previous-token' });
  });

  it('fences a stalled replacement token write after the persistence deadline', async () => {
    vi.useFakeTimers();
    const origin = 'https://mock.example';
    let finishMarker!: () => void;
    native.writeStoredTokenWrite.mockImplementationOnce(() => new Promise<void>((resolve) => { finishMarker = resolve; }));
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ user: { id: 2, username: 'bob' }, token: 'new-token' })));
    setApiBase(origin);
    setAuthToken('previous-token');
    const before = captureAuth();

    const pending = api.login('bob', 'password');
    const failure = pending.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(8000);

    await expect(failure).resolves.toMatchObject({ name: 'CredentialPersistenceTimeout' });
    expect(authHeaders()).toEqual({ Authorization: 'Bearer previous-token' });
    expect(captureAuth().generation).toBeGreaterThan(before.generation);
    finishMarker();
    await vi.advanceTimersByTimeAsync(0);
    expect(native.writeStoredToken).not.toHaveBeenCalled();
  });

  it('does not restore a token when the journal marker cannot be read', async () => {
    const origin = 'https://mock.example';
    native.readStoredServerUrl.mockResolvedValueOnce(origin);
    native.readStoredToken.mockResolvedValueOnce('saved-token');
    native.readStoredTokenWrite.mockRejectedValueOnce(new Error('storage unavailable'));
    setApiBase(origin);

    await initNativeApi();

    expect(authHeaders()).toEqual({});
  });

  it('does not restore a token when journal removal fails after replacement', async () => {
    const origin = 'https://mock.example';
    let stored: string | null = 'previous-token';
    let marker: string | null = null;
    native.writeStoredTokenWrite.mockImplementation(async (value) => {
      if (value === null) throw new Error('journal unavailable');
      marker = value;
    });
    native.writeStoredToken.mockImplementation(async (token) => { stored = token; });
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ user: { id: 2, username: 'bob' }, token: 'new-token' })));
    setApiBase(origin);
    setAuthToken('previous-token');

    await expect(api.login('bob', 'password')).rejects.toThrow('journal unavailable');

    expect(stored).toBe('new-token');
    expect(authHeaders()).toEqual({});
    native.readStoredServerUrl.mockResolvedValueOnce(origin);
    native.readStoredToken.mockImplementationOnce(async () => stored);
    native.readStoredTokenWrite.mockImplementationOnce(async () => marker);
    setAuthToken(null);
    await initNativeApi();

    expect(authHeaders()).toEqual({});
  });

  it('rejects a native login response from the previous server origin', async () => {
    setApiBase('https://old.example');
    let finishLogin!: (response: Response) => void;
    const loginResponse = new Promise<Response>((resolve) => { finishLogin = resolve; });
    vi.stubGlobal('fetch', vi.fn(() => loginResponse));

    const login = api.login('alice', 'password');
    setApiBase('https://candidate.example');
    finishLogin(jsonResponse({ user: { id: 1, username: 'alice' }, token: 'stale-token' }));

    await expect(login).rejects.toThrow('Credentials changed during sign-in.');
    expect(authHeaders()).toEqual({});
    expect(native.writeStoredToken).not.toHaveBeenCalled();
  });

  it('rejects a stale native signup response without changing credentials', async () => {
    let finishSignup!: (response: Response) => void;
    const signupResponse = new Promise<Response>((resolve) => { finishSignup = resolve; });
    vi.stubGlobal('fetch', vi.fn(() => signupResponse));

    const signup = api.signup('alice@example.com', 'alice', 'password');
    setAuthToken('current-token');
    finishSignup(jsonResponse({ user: { id: 1, username: 'alice' }, token: 'stale-token' }));

    await expect(signup).rejects.toThrow('Credentials changed during sign-in.');
    expect(authHeaders()).toEqual({ Authorization: 'Bearer current-token' });
    expect(native.writeStoredToken).not.toHaveBeenCalled();
  });

  it('advances the credential generation after a web login', async () => {
    native.isNative.mockReturnValue(false);
    const before = captureAuth();
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ user: { id: 1, username: 'alice' } })));

    await api.login('alice', 'password');

    expect(captureAuth().generation).toBe(before.generation + 1);
  });

  it('advances the credential generation after a web signup', async () => {
    native.isNative.mockReturnValue(false);
    const before = captureAuth();
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ user: { id: 1, username: 'alice' } })));

    await api.signup('alice@example.com', 'alice', 'password');

    expect(captureAuth().generation).toBe(before.generation + 1);
  });

  it('rejects an earlier web request after a newer cookie login', async () => {
    native.isNative.mockReturnValue(false);
    let finishOldRequest!: (response: Response) => void;
    const oldResponse = new Promise<Response>((resolve) => { finishOldRequest = resolve; });
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(() => oldResponse)
      .mockImplementationOnce(async () => jsonResponse({ user: { id: 1, username: 'alice' } })));

    const pending = api.listTasks('all');
    const failure = pending.catch((error: unknown) => error);
    await api.login('alice', 'password');
    finishOldRequest(jsonResponse({ tasks: [] }));

    expect(await failure).toBeInstanceOf(AuthChangedError);
  });

  it('rejects an older web login after a newer cookie sign-in', async () => {
    native.isNative.mockReturnValue(false);
    let finishOldLogin!: (response: Response) => void;
    const oldLoginResponse = new Promise<Response>((resolve) => { finishOldLogin = resolve; });
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(() => oldLoginResponse)
      .mockImplementationOnce(async () => jsonResponse({ user: { id: 2, username: 'bob' } })));

    const oldLogin = api.login('alice', 'old-password');
    await api.login('bob', 'new-password');
    finishOldLogin(jsonResponse({ user: { id: 1, username: 'alice' } }));

    await expect(oldLogin).rejects.toThrow('Credentials changed during sign-in.');
  });

  it('does not keep a native login token in memory when persistence fails', async () => {
    native.writeStoredToken.mockRejectedValueOnce(new Error('storage unavailable'));
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ user: { id: 1, username: 'alice' }, token: 'new-token' })));

    await expect(api.login('alice', 'password')).rejects.toThrow('storage unavailable');

    expect(authHeaders()).toEqual({});
  });

  it('returns authoritative unauthenticated state without invalidating its caller', async () => {
    setAuthToken('revoked-token');
    const before = captureAuth();
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ authed: false })));

    await expect(api.authState()).resolves.toEqual({ authed: false });

    expect(captureAuth()).toEqual(before);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer revoked-token' });
    expect(native.writeStoredToken).not.toHaveBeenCalled();
  });

  it('clears only the credential generation explicitly authorized by the caller', async () => {
    setAuthToken('old-token');
    const stale = captureAuth();
    setAuthToken('fresh-token');

    clearCurrentCredentials(stale);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer fresh-token' });
    expect(native.writeStoredToken).not.toHaveBeenCalled();

    clearCurrentCredentials();
    expect(authHeaders()).toEqual({});
    await vi.waitFor(() => expect(native.writeStoredToken).toHaveBeenCalledWith(null));
  });

  it('ignores a delayed unauthenticated auth-state after a newer sign-in', async () => {
    let finishAuthState!: (response: Response) => void;
    const authStateResponse = new Promise<Response>((resolve) => { finishAuthState = resolve; });
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(() => authStateResponse)
      .mockImplementationOnce(async () => jsonResponse({ user: { id: 1, username: 'alice' }, token: 'fresh-token' })));
    setAuthToken('revoked-token');

    const pending = api.authState();
    await api.login('alice', 'new-password');
    finishAuthState(jsonResponse({ authed: false }));
    await expect(pending).rejects.toThrow('Credentials changed during request.');
    await Promise.resolve();

    expect(authHeaders()).toEqual({ Authorization: 'Bearer fresh-token' });
    expect(native.writeStoredToken.mock.calls).toEqual([['fresh-token']]);
  });

  it('rejects a delayed auth-state HTTP failure after a newer sign-in', async () => {
    let finishAuthState!: (response: Response) => void;
    const authStateResponse = new Promise<Response>((resolve) => { finishAuthState = resolve; });
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(() => authStateResponse)
      .mockImplementationOnce(async () => jsonResponse({ user: { id: 1, username: 'alice' }, token: 'fresh-token' })));
    setAuthToken('old-token');

    const pending = api.authState();
    const failure = pending.catch((error: unknown) => error);
    await api.login('alice', 'new-password');
    finishAuthState(jsonResponse({ error: 'unavailable' }, 503));

    expect(await failure).toBeInstanceOf(AuthChangedError);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer fresh-token' });
    expect(native.writeStoredToken.mock.calls).toEqual([['fresh-token']]);
  });

  it('preserves current auth-state API error status and body', async () => {
    setAuthToken('current-token');
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'unavailable' }, 503)));

    const failure = await api.authState().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ status: 503, body: JSON.stringify({ error: 'unavailable' }) });
    expect(authHeaders()).toEqual({ Authorization: 'Bearer current-token' });
    expect(native.writeStoredToken).not.toHaveBeenCalled();
  });

  it('serializes token removal before a newer token write', async () => {
    let stored: string | null = 'revoked-token';
    let finishClear!: () => void;
    native.writeStoredToken.mockImplementation(async (token: string | null) => {
      if (token === null) {
        await new Promise<void>((resolve) => { finishClear = resolve; });
        stored = null;
      } else {
        stored = token;
      }
    });
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(async () => jsonResponse({ error: 'unauthorized' }, 401))
      .mockImplementationOnce(async () => jsonResponse({ user: { id: 1, username: 'alice' }, token: 'fresh-token' })));
    setAuthToken('revoked-token');

    const pending = api.listTasks('all');
    const failure = pending.catch((error: unknown) => error);
    await vi.waitFor(() => expect(finishClear).toBeTypeOf('function'));
    const login = api.login('alice', 'new-password');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(native.writeStoredToken.mock.calls).toEqual([[null]]);

    finishClear();
    await login;
    expect(await failure).toMatchObject({ status: 401 });
    expect(stored).toBe('fresh-token');
    expect(authHeaders()).toEqual({ Authorization: 'Bearer fresh-token' });
  });

  it('rejects a successful response from an earlier credential generation', async () => {
    let finishRequest!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => { finishRequest = resolve; });
    vi.stubGlobal('fetch', vi.fn(() => response));
    setAuthToken('old-token');

    const pending = api.listTasks('all');
    setAuthToken('new-token');
    finishRequest(jsonResponse({ tasks: [{ id: 99, title: 'Old account task' }] }));

    await expect(pending).rejects.toThrow('Credentials changed during request.');
    expect(authHeaders()).toEqual({ Authorization: 'Bearer new-token' });
  });

  it('does not turn a stale network failure into an offline auth-state', async () => {
    let failRequest!: (error: Error) => void;
    const response = new Promise<Response>((_resolve, reject) => { failRequest = reject; });
    vi.stubGlobal('fetch', vi.fn(() => response));
    setAuthToken('old-token');

    const pending = api.authState();
    setAuthToken('new-token');
    failRequest(new TypeError('Failed to fetch'));

    await expect(pending).rejects.toThrow('Credentials changed during request.');
  });

  it('keeps credentials and current API error details on non-401 failures', async () => {
    setAuthToken('valid-token');
    const unauthorized = vi.fn();
    setUnauthorizedHandler(unauthorized);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'unavailable' }, 503)));

    const failure = await api.listTasks('all').catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ status: 503, body: JSON.stringify({ error: 'unavailable' }) });
    expect(authHeaders()).toEqual({ Authorization: 'Bearer valid-token' });
    expect(native.writeStoredToken).not.toHaveBeenCalled();
    expect(unauthorized).not.toHaveBeenCalled();
  });

  it('binds web requests to the account that owns the offline scope', () => {
    native.isNative.mockReturnValue(false);
    const auth = { ...captureAuth(), webAccountId: 7 } as ReturnType<typeof captureAuth>;

    const headers = new Headers(requestInit(undefined, auth).headers);

    expect(headers.get('X-Donelog-Account-ID')).toBe('7');
    expect(headers.get('Authorization')).toBeNull();
  });
});

describe('logout identity fencing', () => {
  it('clears current native credentials after a successful logout', async () => {
    setAuthToken('current-token');
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.logout()).resolves.toEqual({ ok: true });

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer current-token');
    expect(authHeaders()).toEqual({});
    expect(native.writeStoredToken.mock.calls).toEqual([[null]]);
  });

  it('clears a web account after cookie logout without native token persistence', async () => {
    native.isNative.mockReturnValue(false);
    setWebAccountId(7);
    const before = captureAuth();
    native.writeStoredTokenWrite.mockRejectedValue(new TypeError('Preferences.setSync is not a function'));
    native.writeStoredToken.mockRejectedValue(new TypeError('Preferences.removeSync is not a function'));
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ok: true })));

    await expect(api.logout()).resolves.toEqual({ ok: true });

    expect(captureAuth()).toEqual({ ...before, generation: before.generation + 1, token: null, webAccountId: null });
  });

  it('aborts a stalled logout request after the deadline', async () => {
    vi.useFakeTimers();
    setAuthToken('current-token');
    const request: { signal: AbortSignal | null } = { signal: null };
    vi.stubGlobal('fetch', vi.fn((_href: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      if (!init?.signal) return;
      request.signal = init.signal;
      request.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    })));

    const pending = api.logout();
    const failure = pending.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(8000);

    await expect(failure).resolves.toMatchObject({ _offline: true });
    expect(request.signal?.aborted).toBe(true);
    expect(authHeaders()).toEqual({});
    expect(native.writeStoredToken).toHaveBeenCalledWith(null);
  });

  it('keeps the logout deadline active while consuming the response body', async () => {
    vi.useFakeTimers();
    setAuthToken('current-token');
    const request: { signal: AbortSignal | null } = { signal: null };
    const response = {
      ok: true,
      status: 200,
      json: () => new Promise<unknown>((_resolve, reject) => {
        request.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      }),
    } as unknown as Response;
    vi.stubGlobal('fetch', vi.fn(async (_href: string, init?: RequestInit) => {
      request.signal = init?.signal as AbortSignal;
      return response;
    }));

    const pending = api.logout();
    const failure = pending.catch((error: unknown) => error);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(8000);

    await expect(failure).resolves.toMatchObject({ _offline: true });
    expect(request.signal?.aborted).toBe(true);
    expect(authHeaders()).toEqual({});
    expect(native.writeStoredToken).toHaveBeenCalledWith(null);
  });

  it.each(['journal', 'token'] as const)('bounds logout while native %s persistence is stalled', async (stage) => {
    vi.useFakeTimers();
    setAuthToken('current-token');
    const before = captureAuth();
    let finishWrite!: () => void;
    const stalled = new Promise<void>((resolve) => { finishWrite = resolve; });
    native.writeStoredTokenWrite.mockImplementation(async (value) => {
      if (stage === 'journal' && value !== null) await stalled;
    });
    if (stage === 'token') native.writeStoredToken.mockImplementationOnce(async () => stalled);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ok: true })));

    const pending = api.logout();
    const failure = pending.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(8000);

    await expect(failure).resolves.toMatchObject({ name: 'CredentialPersistenceError' });
    expect(captureAuth()).toEqual(before);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer current-token' });
    finishWrite();
    await vi.advanceTimersByTimeAsync(0);
  });

  it('still clears current native credentials when logout fails', async () => {
    setAuthToken('current-token');
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'unavailable' }, 503)));

    const failure = await api.logout().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ status: 503, body: JSON.stringify({ error: 'unavailable' }) });
    expect(authHeaders()).toEqual({});
    expect(native.writeStoredToken.mock.calls).toEqual([[null]]);
  });

  it('preserves the current web session state when cookie logout fails', async () => {
    native.isNative.mockReturnValue(false);
    const before = captureAuth();
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'unavailable' }, 503)));

    await expect(api.logout()).rejects.toMatchObject({ status: 503 });

    expect(captureAuth()).toEqual(before);
    expect(native.writeStoredToken).not.toHaveBeenCalled();
  });

  it('removes the saved token when logout cannot create its journal marker', async () => {
    const origin = 'https://mock.example';
    let stored: string | null = 'current-token';
    let marker: string | null = null;
    native.writeStoredTokenWrite.mockImplementation(async (value) => {
      if (value !== null) throw new Error('journal unavailable');
      marker = value;
    });
    native.writeStoredToken.mockImplementation(async (token) => { stored = token; });
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ok: true })));
    setApiBase(origin);
    setAuthToken('current-token');

    await expect(api.logout()).rejects.toMatchObject({ name: 'CredentialPersistenceError' });

    expect(stored).toBeNull();
    expect(authHeaders()).toEqual({ Authorization: 'Bearer current-token' });
    native.readStoredServerUrl.mockResolvedValueOnce(origin);
    native.readStoredToken.mockImplementationOnce(async () => stored);
    native.readStoredTokenWrite.mockImplementationOnce(async () => marker);
    setAuthToken(null);
    await initNativeApi();

    expect(authHeaders()).toEqual({});
  });

  it('fails closed without clearing the in-memory token when saved-token removal fails', async () => {
    setAuthToken('current-token');
    const before = captureAuth();
    native.writeStoredToken.mockRejectedValueOnce(new Error('storage unavailable'));
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ok: true })));

    await expect(api.logout()).rejects.toMatchObject({ name: 'CredentialPersistenceError' });

    expect(captureAuth()).toEqual(before);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer current-token' });
    expect(native.writeStoredToken).toHaveBeenCalledWith(null);
  });

  it('treats an already-revoked logout as successful local credential removal', async () => {
    setAuthToken('current-token');
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'unauthorized' }, 401)));

    await expect(api.logout()).rejects.toMatchObject({ status: 401 });

    expect(authHeaders()).toEqual({});
    expect(native.writeStoredToken.mock.calls).toEqual([[null]]);
  });

  it('does not send an old logout request with newer credentials', async () => {
    setAuthToken('old-token');
    const expected = captureAuth();
    setAuthToken('fresh-token');
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.logout(expected)).rejects.toBeInstanceOf(AuthChangedError);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(authHeaders()).toEqual({ Authorization: 'Bearer fresh-token' });
    expect(native.writeStoredToken).not.toHaveBeenCalled();
  });

  it('does not clear or persist deletion of newer credentials when an old logout succeeds', async () => {
    let finishLogout!: (response: Response) => void;
    const logoutResponse = new Promise<Response>((resolve) => { finishLogout = resolve; });
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(() => logoutResponse)
      .mockImplementationOnce(async () => jsonResponse({ user: { id: 1, username: 'alice' }, token: 'fresh-token' })));
    setAuthToken('old-token');

    const pending = api.logout();
    const failure = pending.catch((error: unknown) => error);
    await api.login('alice', 'new-password');
    finishLogout(jsonResponse({ ok: true }));

    expect(await failure).toBeInstanceOf(AuthChangedError);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer fresh-token' });
    expect(native.writeStoredToken.mock.calls).toEqual([['fresh-token']]);
  });

  it('rejects an old logout failure after re-login without deleting fresh credentials', async () => {
    let finishLogout!: (response: Response) => void;
    const logoutResponse = new Promise<Response>((resolve) => { finishLogout = resolve; });
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(() => logoutResponse)
      .mockImplementationOnce(async () => jsonResponse({ user: { id: 1, username: 'alice' }, token: 'fresh-token' })));
    setAuthToken('old-token');

    const pending = api.logout();
    const failure = pending.catch((error: unknown) => error);
    await api.login('alice', 'new-password');
    finishLogout(jsonResponse({ error: 'unavailable' }, 503));

    expect(await failure).toBeInstanceOf(AuthChangedError);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer fresh-token' });
    expect(native.writeStoredToken.mock.calls).toEqual([['fresh-token']]);
  });
});

describe('native credential startup', () => {
  it('ignores a stored token when no server origin was saved', async () => {
    native.readStoredToken.mockResolvedValueOnce('orphan-token');

    await initNativeApi();

    expect(authHeaders()).toEqual({});
  });

  it('ignores a stored token when the configured origin differs from its saved origin', async () => {
    setApiBase('https://compiled.example');
    native.readStoredServerUrl.mockResolvedValueOnce('https://selected.example');
    native.readStoredToken.mockResolvedValueOnce('selected-token');

    await initNativeApi();

    expect(getApiBase()).toBe('https://compiled.example/');
    expect(authHeaders()).toEqual({});
  });

  it('restores a token only with its matching saved origin', async () => {
    native.readStoredServerUrl.mockResolvedValueOnce('https://selected.example');
    native.readStoredToken.mockResolvedValueOnce('selected-token');

    await initNativeApi();

    expect(getApiBase()).toBe('https://selected.example/');
    expect(authHeaders()).toEqual({ Authorization: 'Bearer selected-token' });
  });
});

describe('native server selection', () => {
  const oldServer = 'https://old.example';
  const candidateServer = 'https://candidate.example';

  it('probes a candidate without credentials or changing the active origin', async () => {
    setApiBase(oldServer);
    setAuthToken('old-token');
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await probeServer(candidateServer);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [href, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(href).toBe(`${candidateServer}/api/healthz`);
    expect(init.credentials).toBe('omit');
    expect(init.redirect).toBe('error');
    expect(new Headers(init.headers).has('Authorization')).toBe(false);
    expect(getApiBase()).toBe(`${oldServer}/`);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer old-token' });
  });

  it('accepts a successful health status without waiting for a response body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));

    await expect(probeServer(candidateServer)).resolves.toBeUndefined();
  });

  it('revokes the old origin and clears identity before committing a changed server', async () => {
    setApiBase(oldServer);
    setAuthToken('old-token');
    const events: string[] = [];
    const requests: Array<{ href: string; init: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (href: string, init?: RequestInit) => {
      const request = { href, init: init ?? {} };
      requests.push(request);
      if (href === `${candidateServer}/api/healthz`) {
        events.push('probe');
        return jsonResponse({ ok: true });
      }
      if (href === `${oldServer}/api/logout`) {
        events.push('revoke');
        return jsonResponse({ ok: true });
      }
      throw new Error(`unexpected request: ${href}`);
    }));
    const clearIdentity = vi.fn(async () => {
      events.push('clear');
      expect(getApiBase()).toBe(`${oldServer}/`);
      expect(authHeaders()).toEqual({});
    });
    native.writeStoredServerUrl.mockImplementation(async (url) => {
      events.push('persist');
      expect(url).toBe(candidateServer);
      expect(getApiBase()).toBe(`${oldServer}/`);
      expect(authHeaders()).toEqual({});
    });

    await expect(switchNativeServer(candidateServer, clearIdentity)).resolves.toBe(true);

    expect(events).toEqual(['probe', 'revoke', 'clear', 'persist']);
    expect(clearIdentity).toHaveBeenCalledTimes(1);
    expect(new Headers(requests[0].init.headers).has('Authorization')).toBe(false);
    expect(requests[0].init.credentials).toBe('omit');
    expect(requests[1].init.method).toBe('POST');
    expect(requests[1].init.redirect).toBe('error');
    expect(new Headers(requests[1].init.headers).get('Authorization')).toBe('Bearer old-token');
    expect(native.writeStoredToken).toHaveBeenCalledWith(null);
    expect(getApiBase()).toBe(`${candidateServer}/`);
    expect(authHeaders()).toEqual({});
  });

  it('leaves the active origin, token, and identity intact when the candidate probe fails', async () => {
    setApiBase(oldServer);
    setAuthToken('old-token');
    const fetchMock = vi.fn(async () => jsonResponse({ error: 'unavailable' }, 503));
    vi.stubGlobal('fetch', fetchMock);
    const clearIdentity = vi.fn();

    await expect(switchNativeServer(candidateServer, clearIdentity)).rejects.toMatchObject({ stage: 'probe' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getApiBase()).toBe(`${oldServer}/`);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer old-token' });
    expect(native.writeStoredServerUrl).not.toHaveBeenCalled();
    expect(native.writeStoredToken).not.toHaveBeenCalled();
    expect(clearIdentity).not.toHaveBeenCalled();
  });

  it('does not commit the switch when old-session revocation fails', async () => {
    setApiBase(oldServer);
    setAuthToken('old-token');
    vi.stubGlobal('fetch', vi.fn(async (href: string) => {
      if (href === `${candidateServer}/api/healthz`) return jsonResponse({ ok: true });
      if (href === `${oldServer}/api/logout`) return jsonResponse({ error: 'unavailable' }, 503);
      throw new Error(`unexpected request: ${href}`);
    }));
    const clearIdentity = vi.fn();

    await expect(switchNativeServer(candidateServer, clearIdentity)).rejects.toMatchObject({ stage: 'revoke' });

    expect(getApiBase()).toBe(`${oldServer}/`);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer old-token' });
    expect(native.writeStoredServerUrl).not.toHaveBeenCalled();
    expect(native.writeStoredToken).not.toHaveBeenCalled();
    expect(clearIdentity).not.toHaveBeenCalled();
  });

  it('does not commit the switch when the revoked token cannot be removed from storage', async () => {
    setApiBase(oldServer);
    setAuthToken('old-token');
    native.writeStoredToken.mockRejectedValueOnce(new Error('storage unavailable'));
    vi.stubGlobal('fetch', vi.fn(async (href: string) => {
      if (href === `${candidateServer}/api/healthz`) return jsonResponse({ ok: true });
      if (href === `${oldServer}/api/logout`) return jsonResponse({ ok: true });
      throw new Error(`unexpected request: ${href}`);
    }));
    const clearIdentity = vi.fn();

    await expect(switchNativeServer(candidateServer, clearIdentity)).rejects.toMatchObject({ stage: 'revoke' });

    expect(getApiBase()).toBe(`${oldServer}/`);
    expect(authHeaders()).toEqual({});
    expect(native.writeStoredServerUrl).not.toHaveBeenCalled();
    expect(clearIdentity).not.toHaveBeenCalled();
  });

  it('reports a persistence failure after revocation without activating the candidate', async () => {
    setApiBase(oldServer);
    setAuthToken('old-token');
    native.writeStoredServerUrl.mockRejectedValueOnce(new Error('storage unavailable'));
    vi.stubGlobal('fetch', vi.fn(async (href: string) => {
      if (href === `${candidateServer}/api/healthz`) return jsonResponse({ ok: true });
      if (href === `${oldServer}/api/logout`) return jsonResponse({ ok: true });
      throw new Error(`unexpected request: ${href}`);
    }));
    const clearIdentity = vi.fn(async () => {});

    await expect(switchNativeServer(candidateServer, clearIdentity)).rejects.toMatchObject({ stage: 'persist' });

    expect(clearIdentity).toHaveBeenCalledTimes(1);
    expect(getApiBase()).toBe(`${oldServer}/`);
    expect(authHeaders()).toEqual({});
    expect(native.writeStoredToken).toHaveBeenCalledWith(null);
  });

  it('does not commit first-server activation when its address cannot be stored', async () => {
    setApiBase(initialApiBase);
    native.writeStoredServerUrl.mockRejectedValueOnce(new Error('storage unavailable'));
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ok: true })));

    await expect(activateNativeServer(candidateServer)).rejects.toMatchObject({ stage: 'persist' });

    expect(getApiBase()).toBe(initialApiBase);
    expect(native.writeStoredToken).toHaveBeenCalledWith(null);
  });

  it('treats an already-revoked old session as safe to switch', async () => {
    setApiBase(oldServer);
    setAuthToken('old-token');
    vi.stubGlobal('fetch', vi.fn(async (href: string) => {
      if (href === `${candidateServer}/api/healthz`) return jsonResponse({ ok: true });
      if (href === `${oldServer}/api/logout`) return jsonResponse({ error: 'unauthorized' }, 401);
      throw new Error(`unexpected request: ${href}`);
    }));

    await expect(switchNativeServer(candidateServer, vi.fn())).resolves.toBe(true);

    expect(getApiBase()).toBe(`${candidateServer}/`);
    expect(authHeaders()).toEqual({});
    expect(native.writeStoredToken).toHaveBeenCalledWith(null);
  });

  it('aborts if credentials change while the revoked token is being removed', async () => {
    setApiBase(oldServer);
    setAuthToken('old-token');
    let finishClear!: () => void;
    native.writeStoredToken.mockImplementationOnce(() => new Promise<void>((resolve) => { finishClear = resolve; }));
    vi.stubGlobal('fetch', vi.fn(async (href: string) => {
      if (href === `${candidateServer}/api/healthz`) return jsonResponse({ ok: true });
      if (href === `${oldServer}/api/logout`) return jsonResponse({ ok: true });
      throw new Error(`unexpected request: ${href}`);
    }));
    const clearIdentity = vi.fn();

    const pending = switchNativeServer(candidateServer, clearIdentity);
    const failure = pending.catch((error: unknown) => error);
    await vi.waitFor(() => expect(finishClear).toBeTypeOf('function'));
    setAuthToken('new-token');
    finishClear();

    await expect(failure).resolves.toMatchObject({ stage: 'revoke' });
    expect(getApiBase()).toBe(`${oldServer}/`);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer new-token' });
    expect(clearIdentity).not.toHaveBeenCalled();
    expect(native.writeStoredServerUrl).not.toHaveBeenCalled();
  });

  it('aborts if credentials change while identity state is being cleared', async () => {
    setApiBase(oldServer);
    setAuthToken('old-token');
    vi.stubGlobal('fetch', vi.fn(async (href: string) => {
      if (href === `${candidateServer}/api/healthz`) return jsonResponse({ ok: true });
      if (href === `${oldServer}/api/logout`) return jsonResponse({ ok: true });
      throw new Error(`unexpected request: ${href}`);
    }));
    let finishClearIdentity!: () => void;
    const clearIdentity = vi.fn(() => new Promise<void>((resolve) => { finishClearIdentity = resolve; }));

    const pending = switchNativeServer(candidateServer, clearIdentity);
    const failure = pending.catch((error: unknown) => error);
    await vi.waitFor(() => expect(finishClearIdentity).toBeTypeOf('function'));
    setAuthToken('new-token');
    finishClearIdentity();

    await expect(failure).resolves.toMatchObject({ stage: 'revoke' });
    expect(getApiBase()).toBe(`${oldServer}/`);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer new-token' });
    expect(native.writeStoredServerUrl).not.toHaveBeenCalled();
  });

  it('rejects sign-in while a server switch is in progress', async () => {
    setApiBase(oldServer);
    setAuthToken('old-token');
    let finishProbe!: (response: Response) => void;
    const probeResponse = new Promise<Response>((resolve) => { finishProbe = resolve; });
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => probeResponse)
      .mockImplementationOnce(async () => jsonResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    const switching = switchNativeServer(candidateServer, vi.fn());
    const switchFailure = switching.catch((error: unknown) => error);
    await vi.waitFor(() => expect(finishProbe).toBeTypeOf('function'));
    const login = api.login('alice', 'password').catch((error: unknown) => error);
    finishProbe(jsonResponse({ ok: true }));
    await switchFailure;

    expect(await login).toMatchObject({ message: 'Server switching is already in progress.' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('clears unexpected credentials before restoring the old origin', async () => {
    setApiBase(oldServer);
    setAuthToken('old-token');
    vi.stubGlobal('fetch', vi.fn(async (href: string) => {
      if (href === `${candidateServer}/api/healthz`) return jsonResponse({ ok: true });
      if (href === `${oldServer}/api/logout`) return jsonResponse({ ok: true });
      throw new Error(`unexpected request: ${href}`);
    }));
    let finishPersist!: () => void;
    native.writeStoredServerUrl.mockImplementationOnce(() => new Promise<void>((resolve) => { finishPersist = resolve; }));

    const pending = switchNativeServer(candidateServer, vi.fn());
    const failure = pending.catch((error: unknown) => error);
    await vi.waitFor(() => expect(finishPersist).toBeTypeOf('function'));
    setAuthToken('new-token');
    finishPersist();

    await expect(failure).resolves.toMatchObject({ stage: 'revoke' });
    expect(authHeaders()).toEqual({});
    expect(native.writeStoredToken.mock.calls).toEqual([[null], [null]]);
    expect(getApiBase()).toBe(`${oldServer}/`);
  });

  it('fails closed with no in-memory token when origin rollback also fails', async () => {
    setApiBase(oldServer);
    setAuthToken('old-token');
    vi.stubGlobal('fetch', vi.fn(async (href: string) => {
      if (href === `${candidateServer}/api/healthz`) return jsonResponse({ ok: true });
      if (href === `${oldServer}/api/logout`) return jsonResponse({ ok: true });
      throw new Error(`unexpected request: ${href}`);
    }));
    native.writeStoredServerUrl
      .mockImplementationOnce(async () => { setAuthToken('new-token'); })
      .mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(switchNativeServer(candidateServer, vi.fn())).rejects.toMatchObject({ stage: 'persist' });

    expect(authHeaders()).toEqual({});
    expect(native.writeStoredToken.mock.calls).toEqual([[null], [null]]);
    expect(getApiBase()).toBe(`${oldServer}/`);
    await expect(api.login('alice', 'password')).rejects.toThrow('Server address could not be restored. Restart the app before signing in.');
  });

  it('restores the stored origin if credentials change while the new origin is persisted', async () => {
    setApiBase(oldServer);
    setAuthToken('old-token');
    vi.stubGlobal('fetch', vi.fn(async (href: string) => {
      if (href === `${candidateServer}/api/healthz`) return jsonResponse({ ok: true });
      if (href === `${oldServer}/api/logout`) return jsonResponse({ ok: true });
      throw new Error(`unexpected request: ${href}`);
    }));
    let finishPersist!: () => void;
    native.writeStoredServerUrl.mockImplementationOnce(() => new Promise<void>((resolve) => { finishPersist = resolve; }));

    const pending = switchNativeServer(candidateServer, vi.fn());
    const failure = pending.catch((error: unknown) => error);
    await vi.waitFor(() => expect(finishPersist).toBeTypeOf('function'));
    setAuthToken('new-token');
    finishPersist();

    await expect(failure).resolves.toMatchObject({ stage: 'revoke' });
    expect(getApiBase()).toBe(`${oldServer}/`);
    expect(authHeaders()).toEqual({});
    expect(native.writeStoredToken.mock.calls).toEqual([[null], [null]]);
    expect(native.writeStoredServerUrl.mock.calls).toEqual([[candidateServer], [`${oldServer}/`]]);
  });

  it('does not revoke the session when the normalized server is unchanged', async () => {
    setApiBase(oldServer);
    setAuthToken('old-token');
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const clearIdentity = vi.fn();

    await expect(switchNativeServer(`${oldServer}/`, clearIdentity)).resolves.toBe(false);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getApiBase()).toBe(`${oldServer}/`);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer old-token' });
    expect(native.writeStoredServerUrl).not.toHaveBeenCalled();
    expect(native.writeStoredToken).not.toHaveBeenCalled();
    expect(clearIdentity).not.toHaveBeenCalled();
  });

  it('aborts first-server activation if credentials change while the orphaned token is removed', async () => {
    setApiBase(initialApiBase);
    setAuthToken('orphan-token');
    let finishClear!: () => void;
    native.writeStoredToken.mockImplementationOnce(() => new Promise<void>((resolve) => { finishClear = resolve; }));
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ok: true })));

    const pending = activateNativeServer(candidateServer);
    const failure = pending.catch((error: unknown) => error);
    await vi.waitFor(() => expect(finishClear).toBeTypeOf('function'));
    setAuthToken('new-token');
    finishClear();

    await expect(failure).resolves.toMatchObject({ message: 'Credentials changed during server switching.' });
    expect(getApiBase()).toBe(initialApiBase);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer new-token' });
    expect(native.writeStoredServerUrl).not.toHaveBeenCalled();
  });

  it('removes the stored first-server URL if credentials change during activation', async () => {
    setApiBase(initialApiBase);
    setAuthToken('orphan-token');
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ok: true })));
    let finishPersist!: () => void;
    native.writeStoredServerUrl.mockImplementationOnce(() => new Promise<void>((resolve) => { finishPersist = resolve; }));

    const pending = activateNativeServer(candidateServer);
    const failure = pending.catch((error: unknown) => error);
    await vi.waitFor(() => expect(finishPersist).toBeTypeOf('function'));
    setAuthToken('new-token');
    finishPersist();

    await expect(failure).resolves.toMatchObject({ stage: 'revoke' });
    expect(getApiBase()).toBe(initialApiBase);
    expect(authHeaders()).toEqual({});
    expect(native.writeStoredToken.mock.calls).toEqual([[null], [null]]);
    expect(native.writeStoredServerUrl.mock.calls).toEqual([[candidateServer], [null]]);
  });

  it('blocks sign-in when first-server URL rollback fails', async () => {
    setApiBase(initialApiBase);
    setAuthToken('orphan-token');
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ok: true })));
    native.writeStoredServerUrl
      .mockImplementationOnce(async () => { setAuthToken('new-token'); })
      .mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(activateNativeServer(candidateServer)).rejects.toMatchObject({ stage: 'persist' });

    expect(authHeaders()).toEqual({});
    expect(getApiBase()).toBe(initialApiBase);
    await expect(api.login('alice', 'password')).rejects.toThrow('Server address could not be restored. Restart the app before signing in.');
  });

  it('clears an orphaned native token before activating a first server', async () => {
    setApiBase(initialApiBase);
    setAuthToken('orphan-token');
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    native.writeStoredServerUrl.mockImplementation(async () => {
      expect(getApiBase()).toBe(initialApiBase);
      expect(authHeaders()).toEqual({});
    });

    await activateNativeServer(candidateServer);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new Headers((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers).has('Authorization')).toBe(false);
    expect(native.writeStoredToken).toHaveBeenCalledWith(null);
    expect(native.writeStoredServerUrl).toHaveBeenCalledWith(candidateServer);
    expect(getApiBase()).toBe(`${candidateServer}/`);
    expect(authHeaders()).toEqual({});
  });
});
