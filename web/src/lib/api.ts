import type { ChangesResult, CreateTaskInput, ReviewDays, ReviewResult, Settings, Task, TaskView, UpdateTaskInput, Category } from './types';
import { deviceLabel, isNative, normalizeServerUrl, readStoredServerUrl, readStoredToken, readStoredTokenWrite, writeStoredServerUrl, writeStoredToken, writeStoredTokenWrite } from './native';

const rawBase = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/';
let apiBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
let authToken: string | null = null;
let authGeneration = 0;
let authAttempt = 0;
let webAccountId: number | null = null;
let tokenWriteQueue: Promise<void> = Promise.resolve();
let unauthorizedHandler: (() => void) | null = null;
let serverSwitchInProgress = false;
let serverOriginUncertain = false;

export interface AuthSnapshot {
  generation: number;
  token: string | null;
  native: boolean;
  webAccountId: number | null;
}

export function captureAuth(): AuthSnapshot {
  return { generation: authGeneration, token: authToken, native: isNative(), webAccountId };
}

export function setWebAccountId(id: number | null): void {
  if (id !== null && (!Number.isSafeInteger(id) || id <= 0)) throw new Error('Invalid web account id.');
  webAccountId = id;
}

export class AuthChangedError extends Error {
  constructor(message = 'Credentials changed during request.') {
    super(message);
    this.name = 'AuthChangedError';
  }
}

export class CredentialPersistenceError extends Error {
  constructor(message = 'Could not remove the saved sign-in token.', cause?: unknown) {
    super(message, { cause });
    this.name = 'CredentialPersistenceError';
  }
}

class CredentialPersistenceTimeout extends Error {
  constructor() {
    super('Saved sign-in storage did not respond. Restart the app and try again.');
    this.name = 'CredentialPersistenceTimeout';
  }
}

function withCredentialWriteDeadline(write: Promise<void>): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new CredentialPersistenceTimeout()), 8000);
    write.then(() => {
      clearTimeout(timer);
      resolve();
    }, (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

export function isAuthCurrent(auth: AuthSnapshot): boolean {
  return auth.generation === authGeneration && (auth.native || auth.webAccountId === webAccountId);
}

export function assertAuthCurrent(auth: AuthSnapshot, message?: string): void {
  if (!isAuthCurrent(auth)) throw new AuthChangedError(message);
}

export function setApiBase(base: string): void {
  apiBase = base.endsWith('/') ? base : `${base}/`;
  setWebAccountId(null);
  authGeneration += 1;
}

export function getApiBase(): string {
  return apiBase;
}

export function hasNativeServerUrl(): boolean {
  return /^https?:\/\//i.test(apiBase);
}

export function setAuthToken(token: string | null): void {
  authToken = token;
  authGeneration += 1;
}

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

// Runs before the first render on native: load the server address the user
// entered at first login and the bearer token, so the app can open offline
// from the Dexie cache.
export async function initNativeApi(): Promise<void> {
  if (!isNative()) return;
  serverOriginUncertain = false;
  const [url, token, tokenWrite] = await Promise.all([
    readStoredServerUrl(),
    readStoredToken(),
    readStoredTokenWrite().catch(() => ''),
  ]);
  const storedOrigin = url?.replace(/\/+$/, '');
  if (storedOrigin && !hasNativeServerUrl()) setApiBase(storedOrigin);
  if (token && tokenWrite === null && storedOrigin && getApiBase().replace(/\/+$/, '') === storedOrigin) setAuthToken(token);
}

export function authHeaders(): Record<string, string> {
  return authToken ? { Authorization: `Bearer ${authToken}` } : {};
}

export function url(path: string): string {
  return `${apiBase}${path.replace(/^\//, '')}`;
}

export class ApiError extends Error {
  status: number;
  body: string;
  constructor(status: number, body: string) {
    super(`API ${status}: ${body}`);
    this.status = status;
    this.body = body;
  }
}

export class ServerSwitchError extends Error {
  stage: 'probe' | 'revoke' | 'clear' | 'persist';
  constructor(stage: 'probe' | 'revoke' | 'clear' | 'persist', cause: unknown) {
    super(`Server switch failed during ${stage}`, { cause });
    this.name = 'ServerSwitchError';
    this.stage = stage;
  }
}

async function fetchWithTimeout(href: string, init: RequestInit, ms = 8000): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(href, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

function responseError(res: Response): ApiError {
  return new ApiError(res.status, '');
}

export async function probeServer(base: string): Promise<void> {
  const normalized = normalizeServerUrl(base);
  if (!normalized) throw new Error('Enter an https:// server address.');
  const res = await fetchWithTimeout(`${normalized}/api/healthz`, {
    credentials: 'omit',
    headers: { Accept: 'application/json' },
    redirect: 'error',
    cache: 'no-store',
  });
  if (!res.ok) throw responseError(res);
}

async function clearCurrentToken(): Promise<void> {
  setAuthToken(null);
  await persistAuthToken(null, authGeneration);
}

async function clearUnexpectedCredentials(): Promise<void> {
  if (authToken === null) return;
  try {
    await clearCurrentToken();
  } catch (cause) {
    throw new ServerSwitchError('persist', cause);
  }
  assertCredentialFree();
}

function assertCredentialFree(): void {
  if (authToken !== null) throw new Error('Credentials changed during server switching.');
}

function beginServerSwitch(): void {
  if (serverSwitchInProgress) throw new Error('Server switching is already in progress.');
  serverSwitchInProgress = true;
}

function assertNoServerSwitch(): void {
  if (serverOriginUncertain) throw new Error('Server address could not be restored. Restart the app before signing in.');
  if (serverSwitchInProgress) throw new Error('Server switching is already in progress.');
}

async function revokeCurrentSession(): Promise<void> {
  const auth = captureAuth();
  if (!auth.native) throw new Error('Server switching is only available in the native app.');
  if (!auth.token) {
    await clearCurrentToken();
    assertCredentialFree();
    return;
  }
  const res = await fetchWithTimeout(url('api/logout'), requestInit({ method: 'POST', redirect: 'error' }, auth));
  if (!res.ok && res.status !== 401) throw responseError(res);
  if (auth.generation !== authGeneration) throw new Error('Credentials changed during server switching.');
  await clearCurrentToken();
  assertCredentialFree();
}

export async function activateNativeServer(base: string): Promise<void> {
  beginServerSwitch();
  try {
    const normalized = normalizeServerUrl(base);
    if (!normalized) throw new Error('Enter an https:// server address.');
    await probeServer(normalized);
    try {
      await clearCurrentToken();
    } catch (cause) {
      throw new ServerSwitchError('revoke', cause);
    }
    assertCredentialFree();
    try {
      await writeStoredServerUrl(normalized);
    } catch (cause) {
      serverOriginUncertain = true;
      throw new ServerSwitchError('persist', cause);
    }
    if (authToken !== null) {
      await clearUnexpectedCredentials();
      try {
        await writeStoredServerUrl(null);
      } catch (cause) {
        serverOriginUncertain = true;
        throw new ServerSwitchError('persist', cause);
      }
      serverOriginUncertain = false;
      throw new ServerSwitchError('revoke', new Error('Credentials changed during server switching.'));
    }
    setApiBase(normalized);
    serverOriginUncertain = false;
  } finally {
    serverSwitchInProgress = false;
  }
}

export async function switchNativeServer(base: string, clearIdentity: () => void | Promise<void>): Promise<boolean> {
  beginServerSwitch();
  try {
    const normalized = normalizeServerUrl(base);
    if (!normalized) throw new ServerSwitchError('probe', new Error('Enter an https:// server address.'));
    const previous = getApiBase();
    try {
      await probeServer(normalized);
    } catch (cause) {
      throw new ServerSwitchError('probe', cause);
    }
    if (normalized === previous.replace(/\/+$/, '')) {
      if (serverOriginUncertain) {
        try {
          await writeStoredServerUrl(previous);
          serverOriginUncertain = false;
        } catch (cause) {
          serverOriginUncertain = true;
          throw new ServerSwitchError('persist', cause);
        }
      }
      return false;
    }
    try {
      await revokeCurrentSession();
    } catch (cause) {
      throw new ServerSwitchError('revoke', cause);
    }
    try {
      await clearIdentity();
    } catch (cause) {
      throw new ServerSwitchError('clear', cause);
    }
    if (authToken !== null) {
      throw new ServerSwitchError('revoke', new Error('Credentials changed during server switching.'));
    }
    try {
      await writeStoredServerUrl(normalized);
    } catch (cause) {
      serverOriginUncertain = true;
      throw new ServerSwitchError('persist', cause);
    }
    if (authToken !== null) {
      await clearUnexpectedCredentials();
      try {
        await writeStoredServerUrl(previous);
      } catch (cause) {
        serverOriginUncertain = true;
        throw new ServerSwitchError('persist', cause);
      }
      serverOriginUncertain = false;
      throw new ServerSwitchError('revoke', new Error('Credentials changed during server switching.'));
    }
    setApiBase(normalized);
    serverOriginUncertain = false;
    return true;
  } finally {
    serverSwitchInProgress = false;
  }
}

interface ReqOptions {
  quietUnauthorized?: boolean;
  staleMessage?: string;
}

export function requestInit(init: RequestInit | undefined, auth: AuthSnapshot): RequestInit {
  return {
    // Native uses the bearer token instead of the httpOnly cookie: the app is
    // a different origin, so `include` would send no usable cookie.
    credentials: auth.native ? 'omit' : 'include',
    ...init,
    headers: {
      // FormData has to set its own multipart boundary.
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(auth.native && auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
      ...(!auth.native && auth.webAccountId !== null ? { 'X-Donelog-Account-ID': String(auth.webAccountId) } : {}),
      ...((init?.headers as Record<string, string>) ?? {}),
    },
  };
}

function persistAuthToken(token: string | null, generation: number, attempt?: number): Promise<void> {
  const current = () => generation === authGeneration && (attempt === undefined || attempt === authAttempt);
  const write = tokenWriteQueue.then(async () => {
    if (!current()) return;
    try {
      await writeStoredTokenWrite(`${generation}:${attempt ?? 'credential'}`);
    } catch (cause) {
      if (!current()) throw new AuthChangedError('Credentials changed during sign-in.');
      try {
        await writeStoredToken(null);
      } catch {
        throw new CredentialPersistenceError('Could not safely replace the saved sign-in token.', cause);
      }
      if (!current()) throw new AuthChangedError('Credentials changed during sign-in.');
      throw cause;
    }
    if (!current()) return;
    await writeStoredToken(token);
    if (!current()) return;
    await writeStoredTokenWrite(null);
  });
  tokenWriteQueue = write.catch(() => {});
  return withCredentialWriteDeadline(write);
}

function clearCredentials(auth: AuthSnapshot, notifyUnauthorized: boolean): void {
  if (auth.generation !== authGeneration) return;
  setWebAccountId(null);
  setAuthToken(null);
  const clearedGeneration = authGeneration;
  void persistAuthToken(null, clearedGeneration)
    .catch(() => {})
    .finally(() => {
      if (notifyUnauthorized && clearedGeneration === authGeneration) unauthorizedHandler?.();
    });
}

export function clearCurrentCredentials(auth: AuthSnapshot = captureAuth()): void {
  clearCredentials(auth, false);
}

export function noteStatus(status: number, auth: AuthSnapshot, opts?: ReqOptions): void {
  if (status === 401 && !opts?.quietUnauthorized) clearCredentials(auth, true);
}

async function req<T>(path: string, init?: RequestInit, opts?: ReqOptions): Promise<T> {
  const auth = captureAuth();
  try {
    const res = await fetch(url(path), requestInit(init, auth));
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      assertAuthCurrent(auth, opts?.staleMessage);
      noteStatus(res.status, auth, opts);
      throw new ApiError(res.status, text);
    }
    if (res.status === 204) {
      assertAuthCurrent(auth, opts?.staleMessage);
      return undefined as T;
    }
    const data = await res.json();
    assertAuthCurrent(auth, opts?.staleMessage);
    return data;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    assertAuthCurrent(auth, opts?.staleMessage);
    throw e;
  }
}

async function reqBlob(path: string): Promise<Blob | null> {
  const auth = captureAuth();
  const res = await fetch(url(path), requestInit({}, auth));
  if (res.status === 404) return null;
  if (!res.ok) {
    assertAuthCurrent(auth);
    noteStatus(res.status, auth);
    throw new ApiError(res.status, '');
  }
  return res.blob();
}

async function reqWithTimeout<T>(path: string, init?: RequestInit, ms = 8000, opts?: ReqOptions): Promise<T | { _offline: true }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), ms);
  const auth = captureAuth();
  try {
    const res = await fetch(url(path), { ...requestInit(init, auth), signal: controller.signal });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      assertAuthCurrent(auth, opts?.staleMessage);
      noteStatus(res.status, auth, opts);
      throw new ApiError(res.status, text);
    }
    if (res.status === 204) {
      assertAuthCurrent(auth, opts?.staleMessage);
      return undefined as T;
    }
    const data = await res.json();
    assertAuthCurrent(auth, opts?.staleMessage);
    return data;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    assertAuthCurrent(auth, opts?.staleMessage);
    if (e instanceof DOMException && e.name === 'AbortError') return { _offline: true } as T;
    return { _offline: true } as T;
  } finally {
    clearTimeout(timeoutId);
  }
}

type AuthResponse = { user?: Record<string, unknown>; token?: string; expires_at?: string };

async function keepNativeToken(res: AuthResponse, auth: AuthSnapshot, attempt: number): Promise<AuthResponse> {
  assertNoServerSwitch();
  if (attempt !== authAttempt) throw new AuthChangedError('Credentials changed during sign-in.');
  if (auth.generation !== authGeneration) throw new AuthChangedError('Credentials changed during sign-in.');
  if (isNative() && res?.token) {
    const generation = authGeneration;
    try {
      await persistAuthToken(res.token, generation, attempt);
      if (attempt !== authAttempt || generation !== authGeneration) {
        await persistAuthToken(authToken, authGeneration, authAttempt);
        throw new AuthChangedError('Credentials changed during sign-in.');
      }
      setAuthToken(res.token);
    } catch (error) {
      if (attempt === authAttempt && generation === authGeneration) {
        if (error instanceof CredentialPersistenceTimeout) setAuthToken(authToken);
        else if (!(error instanceof CredentialPersistenceError)) setAuthToken(null);
      }
      throw error;
    }
  } else {
    setWebAccountId(null);
    setAuthToken(null);
  }
  return res;
}

export const api = {
  login: async (identifier: string, password: string) => {
    assertNoServerSwitch();
    const native = isNative();
    const attempt = ++authAttempt;
    setWebAccountId(null);
    const auth = captureAuth();
    const res = await req<AuthResponse>(
      'api/login',
      {
        method: 'POST',
        body: JSON.stringify({
          identifier,
          password,
          ...(native ? { native: true, device_label: deviceLabel() } : {}),
        }),
      },
      { quietUnauthorized: true, staleMessage: 'Credentials changed during sign-in.' },
    );
    return keepNativeToken(res, auth, attempt);
  },
  signup: async (email: string, username: string, password: string) => {
    assertNoServerSwitch();
    const native = isNative();
    const attempt = ++authAttempt;
    setWebAccountId(null);
    const auth = captureAuth();
    const res = await req<AuthResponse>(
      'api/signup',
      {
        method: 'POST',
        body: JSON.stringify({
          email,
          username,
          password,
          ...(native ? { native: true, device_label: deviceLabel() } : {}),
        }),
      },
      { quietUnauthorized: true, staleMessage: 'Credentials changed during sign-in.' },
    );
    return keepNativeToken(res, auth, attempt);
  },
  authState: async () => {
    return reqWithTimeout<{ authed?: boolean; user?: Record<string, unknown> }>('api/auth-state', undefined, 8000, { quietUnauthorized: true });
  },
  getMe: () => req<{ user?: Record<string, unknown> } & Record<string, unknown>>('api/me'),
  /** The signed-in account's picture; null when it has none. */
  getAvatar: () => reqBlob('api/me/avatar'),
  uploadAvatar: (file: File) => {
    const form = new FormData();
    form.append('file', file, file.name || 'avatar');
    return req<{ user?: Record<string, unknown> }>('api/me/avatar', { method: 'POST', body: form });
  },
  deleteAvatar: () => req<{ user?: Record<string, unknown> }>('api/me/avatar', { method: 'DELETE' }),
  resetRequest: (identifier: string) => req<{ ok: true }>('api/reset/request', { method: 'POST', body: JSON.stringify({ identifier }) }),
  resetConfirm: (code: string, password: string) => req<{ ok: true }>('api/reset/confirm', { method: 'POST', body: JSON.stringify({ token: code, password }) }),
    putTimezone: (timezone: string) => req<{ user?: Record<string, unknown> }>('api/me/timezone', { method: 'PUT', body: JSON.stringify({ timezone }) }),
    logout: async (expectedAuth?: AuthSnapshot) => {
      const auth = expectedAuth ?? captureAuth();
      assertAuthCurrent(auth, 'Credentials changed during logout.');
      let result: { ok: boolean } | undefined;
      let failure: unknown;
      let failed = false;
      try {
        const response = await reqWithTimeout<{ ok: boolean }>('api/logout', { method: 'POST' }, 8000, { quietUnauthorized: true });
        if (response && '_offline' in response) throw response;
        result = response;
      } catch (error) {
        failed = true;
        failure = error;
      }
      const alreadyRevoked = failure instanceof ApiError && failure.status === 401;
      if (isAuthCurrent(auth) && (!failed || auth.native || alreadyRevoked)) {
        if (auth.native) {
          try {
            await persistAuthToken(null, authGeneration);
          } catch (cause) {
            if (!isAuthCurrent(auth)) throw new AuthChangedError('Credentials changed during logout.');
            throw new CredentialPersistenceError('Could not remove the saved sign-in token.', cause);
          }
        }
        if (!isAuthCurrent(auth)) throw new AuthChangedError('Credentials changed during logout.');
        setWebAccountId(null);
        setAuthToken(null);
      }
      if (failed) throw failure;
      return result as { ok: boolean };
    },

    listTasks: (view: TaskView) => req<{ tasks: Task[] }>(`api/tasks?view=${view}`),
    getTask: (id: number) => req<{ task: Task }>(`api/tasks/${id}`),
    createTask: (input: CreateTaskInput) =>
      req<{ task: Task; deduped?: boolean }>('api/tasks', { method: 'POST', body: JSON.stringify(input) }),
    updateTask: (id: number, patch: UpdateTaskInput) =>
      req<{ task: Task }>(`api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    complete: (id: number, clientOpId?: string) =>
      req<{ task: Task }>(`api/tasks/${id}/complete`, { method: 'POST', body: JSON.stringify(clientOpId ? { client_op_id: clientOpId } : {}) }),
    abandon: (id: number, reason: string, clientOpId?: string) =>
      req<{ task: Task }>(`api/tasks/${id}/abandon`, { method: 'POST', body: JSON.stringify({ reason, ...(clientOpId ? { client_op_id: clientOpId } : {}) }) }),
    defer: (id: number, deferredUntil: string, clientOpId?: string) =>
      req<{ task: Task }>(`api/tasks/${id}/defer`, { method: 'POST', body: JSON.stringify({ deferred_until: deferredUntil, ...(clientOpId ? { client_op_id: clientOpId } : {}) }) }),
    reopen: (id: number, clientOpId?: string) =>
      req<{ task: Task }>(`api/tasks/${id}/reopen`, { method: 'POST', body: JSON.stringify(clientOpId ? { client_op_id: clientOpId } : {}) }),
    skip: (id: number, clientOpId?: string) =>
      req<{ task: Task }>(`api/tasks/${id}/skip`, { method: 'POST', body: JSON.stringify(clientOpId ? { client_op_id: clientOpId } : {}) }),
    ackReminder: (taskId: number, remindAt: string, clientOpId: string) =>
      req<{ ok: true }>('api/reminders/ack', { method: 'POST', body: JSON.stringify({ task_id: taskId, remind_at: remindAt, client_op_id: clientOpId }) }),
    stopSeries: (id: number) => req<{ task: Task }>(`api/tasks/${id}/stop-series`, { method: 'POST', body: '{}' }),
    resumeSeries: (id: number) => req<{ task: Task }>(`api/tasks/${id}/resume-series`, { method: 'POST', body: '{}' }),
    listCategories: () => req<{ categories: Category[] }>('api/categories'),
      getChanges: (since: number) => req<ChangesResult>(`changes?since=${since}`),
      getSettings: () => req<{ settings: Settings }>('api/settings'),
    putSettings: (patch: Partial<Settings>) => req<{ settings: Settings }>('api/settings', { method: 'PUT', body: JSON.stringify(patch) }),
    getReview: (range = 'month') => req<ReviewResult>(`api/review?range=${range}`),
    getReviewDays: (weeks = 12) => req<ReviewDays>(`api/review/days?weeks=${weeks}`),
};

export function eventsUrl(): string {
  return url('events');
}
