import type { ChangesResult, CreateTaskInput, ReviewResult, Settings, Task, TaskView, UpdateTaskInput, Category } from './types';

const rawBase = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/';

export const API_BASE = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;

export function url(path: string): string {
  return `${API_BASE}${path.replace(/^\//, '')}`;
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

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url(path), {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new ApiError(res.status, text);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  login: (identifier: string, password: string) =>
    req<{ user?: Record<string, unknown> }>('api/login', { method: 'POST', body: JSON.stringify({ identifier, password }) }),
  signup: (email: string, username: string, password: string) =>
    req<{ user?: Record<string, unknown> }>('api/signup', { method: 'POST', body: JSON.stringify({ email, username, password }) }),
  authState: () => req<{ authed?: boolean; user?: Record<string, unknown> }>('api/auth-state'),
  getMe: () => req<{ user?: Record<string, unknown> } & Record<string, unknown>>('api/me'),
  resetRequest: (identifier: string) => req<{ reset_token?: string; ok?: boolean }>('api/reset/request', { method: 'POST', body: JSON.stringify({ identifier }) }),
  resetConfirm: (token: string, password: string) => req<{ ok?: boolean }>('api/reset/confirm', { method: 'POST', body: JSON.stringify({ token, password }) }),
  putTimezone: (timezone: string) => req<{ user?: Record<string, unknown> }>('api/me/timezone', { method: 'PUT', body: JSON.stringify({ timezone }) }),
  logout: () => req<{ ok: boolean }>('api/logout', { method: 'POST' }),
  healthz: () => req<{ ok: boolean }>('api/healthz'),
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
