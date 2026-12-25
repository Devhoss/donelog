import type { CalendarRange, ChangesResult, CreateTaskInput, ReviewDays, ReviewResult, Settings, Task, TaskView, UpdateTaskInput, Category } from './types';

const rawBase = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/';
let apiBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
let authGeneration = 0;
let webAccountId: number | null = null;
let unauthorizedHandler: (() => void) | null = null;

export interface AuthSnapshot {
  generation: number;
  webAccountId: number | null;
}

export function captureAuth(): AuthSnapshot {
  return { generation: authGeneration, webAccountId };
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

export function isAuthCurrent(auth: AuthSnapshot): boolean {
  return auth.generation === authGeneration && auth.webAccountId === webAccountId;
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

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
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

interface ReqOptions {
  quietUnauthorized?: boolean;
  staleMessage?: string;
}

export function requestInit(init: RequestInit | undefined, auth: AuthSnapshot): RequestInit {
  return {
    // The client is same-origin with its server, so the httpOnly session cookie
    // is the credential and the account header fences concurrent tabs.
    credentials: 'include',
    ...init,
    headers: {
      // FormData has to set its own multipart boundary.
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(auth.webAccountId !== null ? { 'X-Donelog-Account-ID': String(auth.webAccountId) } : {}),
      ...((init?.headers as Record<string, string>) ?? {}),
    },
  };
}

function clearCredentials(auth: AuthSnapshot, notifyUnauthorized: boolean): void {
  if (auth.generation !== authGeneration) return;
  setWebAccountId(null);
  authGeneration += 1;
  const clearedGeneration = authGeneration;
  if (notifyUnauthorized) {
    void Promise.resolve().then(() => {
      if (clearedGeneration === authGeneration) unauthorizedHandler?.();
    });
  }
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

function settleSignIn(): void {
  setWebAccountId(null);
  authGeneration += 1;
}

export const api = {
  login: async (identifier: string, password: string) => {
    setWebAccountId(null);
    const res = await req<AuthResponse>(
      'api/login',
      { method: 'POST', body: JSON.stringify({ identifier, password }) },
      { quietUnauthorized: true, staleMessage: 'Credentials changed during sign-in.' },
    );
    settleSignIn();
    return res;
  },
  signup: async (email: string, username: string, password: string) => {
    setWebAccountId(null);
    const res = await req<AuthResponse>(
      'api/signup',
      { method: 'POST', body: JSON.stringify({ email, username, password }) },
      { quietUnauthorized: true, staleMessage: 'Credentials changed during sign-in.' },
    );
    settleSignIn();
    return res;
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
    if (isAuthCurrent(auth) && (!failed || alreadyRevoked)) {
      setWebAccountId(null);
      authGeneration += 1;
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
  getCalendar: (from: string, to: string) => req<CalendarRange>(`api/calendar?from=${from}&to=${to}`),
};

export function eventsUrl(): string {
  return url('events');
}
