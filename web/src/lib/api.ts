import type { ChangesResult, CreateTaskInput, ReviewResult, Settings, Task, TaskView, UpdateTaskInput, Category } from './types';
import { deviceLabel, isNative, readStoredServerUrl, readStoredToken, writeStoredToken } from './native';

const rawBase = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/';
let apiBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
let authToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setApiBase(base: string): void {
  apiBase = base.endsWith('/') ? base : `${base}/`;
}

export function getApiBase(): string {
  return apiBase;
}

export function hasNativeServerUrl(): boolean {
  return /^https?:\/\//i.test(apiBase);
}

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

// Runs before the first render on native: load the server address the user
// entered at first login and the bearer token, so the app can open offline
// from the Dexie cache.
export async function initNativeApi(): Promise<void> {
  if (!isNative()) return;
  const [url, token] = await Promise.all([readStoredServerUrl(), readStoredToken()]);
  if (url && !hasNativeServerUrl()) setApiBase(url);
  if (token) authToken = token;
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

interface ReqOptions {
  quietUnauthorized?: boolean;
}

export function requestInit(init?: RequestInit): RequestInit {
  return {
    // Native uses the bearer token instead of the httpOnly cookie: the app is
    // a different origin, so `include` would send no usable cookie.
    credentials: isNative() ? 'omit' : 'include',
    ...init,
    headers: { 'Content-Type': 'application/json', ...authHeaders(), ...((init?.headers as Record<string, string>) ?? {}) },
  };
}

export function noteStatus(status: number, opts?: ReqOptions): void {
  if (status === 401 && !opts?.quietUnauthorized) unauthorizedHandler?.();
}

async function req<T>(path: string, init?: RequestInit, opts?: ReqOptions): Promise<T> {
  const res = await fetch(url(path), requestInit(init));
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    noteStatus(res.status, opts);
    throw new ApiError(res.status, text);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

async function reqWithTimeout<T>(path: string, init?: RequestInit, ms = 8000, opts?: ReqOptions): Promise<T | { _offline: true }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url(path), { ...requestInit(init), signal: controller.signal });
    clearTimeout(timeoutId);
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      noteStatus(res.status, opts);
      throw new ApiError(res.status, text);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  } catch (e) {
    clearTimeout(timeoutId);
    if (e instanceof ApiError) throw e;
    if (e instanceof DOMException && e.name === 'AbortError') return { _offline: true } as T;
    return { _offline: true } as T;
  }
}

type AuthResponse = { user?: Record<string, unknown>; token?: string; expires_at?: string };

async function keepNativeToken(res: AuthResponse): Promise<AuthResponse> {
  if (isNative() && res?.token) {
    setAuthToken(res.token);
    await writeStoredToken(res.token);
  }
  return res;
}

export const api = {
  login: async (identifier: string, password: string) => {
    const native = isNative();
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
      { quietUnauthorized: true },
    );
    return keepNativeToken(res);
  },
  signup: async (email: string, username: string, password: string) => {
    const native = isNative();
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
      { quietUnauthorized: true },
    );
    return keepNativeToken(res);
  },
  authState: () => reqWithTimeout<{ authed?: boolean; user?: Record<string, unknown> }>('api/auth-state', undefined, 8000, { quietUnauthorized: true }),
  getMe: () => req<{ user?: Record<string, unknown> } & Record<string, unknown>>('api/me'),
    resetRequest: (identifier: string) => req<{ reset_token?: string; ok?: boolean }>('api/reset/request', { method: 'POST', body: JSON.stringify({ identifier }) }),
    resetConfirm: (token: string, password: string) => req<{ ok?: boolean }>('api/reset/confirm', { method: 'POST', body: JSON.stringify({ token, password }) }),
    putTimezone: (timezone: string) => req<{ user?: Record<string, unknown> }>('api/me/timezone', { method: 'PUT', body: JSON.stringify({ timezone }) }),
    logout: async () => {
      try {
        return await req<{ ok: boolean }>('api/logout', { method: 'POST' });
      } finally {
        setAuthToken(null);
        await writeStoredToken(null);
      }
    },
    healthz: () => reqWithTimeout<{ ok: boolean }>('api/healthz', undefined, 8000, { quietUnauthorized: true }),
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
    stopSeries: (id: number) => req<{ task: Task }>(`api/tasks/${id}/stop-series`, { method: 'POST', body: '{}' }),
    resumeSeries: (id: number) => req<{ task: Task }>(`api/tasks/${id}/resume-series`, { method: 'POST', body: '{}' }),
    listCategories: () => req<{ categories: Category[] }>('api/categories'),
      getChanges: (since: number) => req<ChangesResult>(`changes?since=${since}`),
      getSettings: () => req<{ settings: Settings }>('api/settings'),
    putSettings: (patch: Partial<Settings>) => req<{ settings: Settings }>('api/settings', { method: 'PUT', body: JSON.stringify(patch) }),
    getReview: (range = 'month') => req<ReviewResult>(`api/review?range=${range}`),
};

export function eventsUrl(): string {
  return url('events');
}
