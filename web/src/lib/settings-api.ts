import { assertAuthCurrent, captureAuth, noteStatus, requestInit, url } from './api';
import { resolveTimezone } from './timezone';
import type { AccentName, Category, ThemeName } from './types';

export interface LiveSettings {
  timezone: string;
  theme: ThemeName;
  accent: AccentName;
  digest_on: boolean;
  digest_time: string;
  remind_default: boolean;
  phone_reminders: boolean;
  week_start: number;
  default_category_id: number | null;
  tg_bot: string;
  tg_chat: string;
  tg_connected: boolean;
  row_style?: 'wash' | 'ring';
  time_format: '12h' | '24h';
  seq?: number;
}

export interface SettingsPatch {
  theme?: ThemeName;
  accent?: AccentName;
  digest_on?: boolean;
  digest_time?: string;
  remind_default?: boolean;
  phone_reminders?: boolean;
  week_start?: number;
  default_category_id?: number | null;
  row_style?: 'wash' | 'ring';
  time_format?: '12h' | '24h';
}

export class SettingsApiError extends Error {
  status: number;
  body: string;
  constructor(status: number, body: string) {
    super(`API ${status}: ${body}`);
    this.status = status;
    this.body = body;
  }
}

async function reqJSON<T>(path: string, init?: RequestInit): Promise<T> {
  const auth = captureAuth();
  try {
    const res = await fetch(url(path), requestInit(init, auth));
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      assertAuthCurrent(auth);
      noteStatus(res.status, auth);
      throw new SettingsApiError(res.status, text);
    }
    if (res.status === 204) {
      assertAuthCurrent(auth);
      return undefined as T;
    }
    const data = await res.json();
    assertAuthCurrent(auth);
    return data;
  } catch (error) {
    if (error instanceof SettingsApiError) throw error;
    assertAuthCurrent(auth);
    throw error;
  }
}

export function normalizeSettings(raw: unknown): LiveSettings {
  const r = (raw ?? {}) as Record<string, unknown>;
  const weekStart = typeof r.week_start === 'number' ? r.week_start : typeof r.week_start === 'string' ? parseInt(r.week_start, 10) : 6;
  const remind = typeof r.remind_default === 'boolean' ? r.remind_default : r.remind_default === 'true';
  const defCat = r.default_category_id;
  return {
    timezone: resolveTimezone(r.timezone),
    theme: (r.theme as ThemeName) ?? 'near-black',
    accent: (r.accent as AccentName) ?? 'white',
    digest_on: !!r.digest_on,
    digest_time: (r.digest_time as string) ?? '08:30',
    remind_default: remind,
    phone_reminders: r.phone_reminders !== false,
    week_start: Number.isFinite(weekStart) ? weekStart : 6,
    default_category_id: typeof defCat === 'number' ? defCat : null,
    tg_bot: (r.tg_bot as string) ?? '',
    tg_chat: (r.tg_chat as string) ?? '',
    tg_connected: !!r.tg_connected,
    row_style: r.row_style === 'ring' ? 'ring' : 'wash',
    time_format: r.time_format === '12h' ? '12h' : '24h',
    seq: typeof r.seq === 'number' ? (r.seq as number) : undefined,
  };
}

export function buildThemePatch(theme: ThemeName): SettingsPatch {
  return { theme };
}

export function buildAccentPatch(accent: AccentName): SettingsPatch {
  return { accent };
}

export function buildReminderPatch(patch: { digest_on?: boolean; digest_time?: string; remind_default?: boolean; phone_reminders?: boolean }): SettingsPatch {
  const out: SettingsPatch = {};
  if (patch.digest_on !== undefined) out.digest_on = patch.digest_on;
  if (patch.digest_time !== undefined) out.digest_time = patch.digest_time;
  if (patch.remind_default !== undefined) out.remind_default = patch.remind_default;
  if (patch.phone_reminders !== undefined) out.phone_reminders = patch.phone_reminders;
  return out;
}

export function buildLocalePatch(patch: { week_start?: number; default_category_id?: number | null }): SettingsPatch {
  const out: SettingsPatch = {};
  if (patch.week_start !== undefined) out.week_start = patch.week_start;
  if ('default_category_id' in patch) out.default_category_id = patch.default_category_id ?? null;
  return out;
}

export function validateTelegram(token: string, chatId: string): string | null {
  const t = token.trim();
  const c = chatId.trim();
  if (!t) return 'Bot token is required.';
  if (!t.includes(':')) return 'Bot token must look like 123456:ABC-DEF… (no colon found).';
  if (c && !/^\d+$/.test(c)) return 'Chat ID must be numeric — or leave it empty to auto-detect after /start.';
  return null;
}

export function buildTelegramConnectBody(token: string, chatId: string): { token: string; chat_id: string } {
  return { token: token.trim(), chat_id: chatId.trim() };
}

export const WEEK_START_OPTIONS = [
  { value: 6, label: 'Saturday' },
  { value: 0, label: 'Sunday' },
  { value: 1, label: 'Monday' },
] as const;

export const settingsApi = {
  get: () => reqJSON<{ settings: LiveSettings }>('api/settings').then((r) => normalizeSettings(r.settings)),
  put: (patch: SettingsPatch) =>
    reqJSON<{ settings: LiveSettings }>('api/settings', { method: 'PUT', body: JSON.stringify(patch) }).then((r) =>
      normalizeSettings(r.settings),
    ),
  telegramConnect: (token: string, chatId: string) =>
    reqJSON<{ settings: LiveSettings }>('api/settings/telegram/connect', {
      method: 'POST',
      body: JSON.stringify(buildTelegramConnectBody(token, chatId)),
    }).then((r) => normalizeSettings(r.settings)),
  telegramDisconnect: () =>
    reqJSON<{ settings: LiveSettings }>('api/settings/telegram/disconnect', { method: 'POST', body: '{}' }).then((r) =>
      normalizeSettings(r.settings),
    ),
  createCategory: (name: string, color: string) =>
    reqJSON<{ category: Category }>('api/categories', { method: 'POST', body: JSON.stringify({ name, color }) }),
  patchCategory: (id: number, patch: { name?: string; color?: string }) =>
    reqJSON<{ category: Category }>(`api/categories/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  archiveCategory: (id: number) => reqJSON<{ category: Category }>(`api/categories/${id}/archive`, { method: 'POST', body: '{}' }),
  restoreCategory: (id: number) => reqJSON<{ category: Category }>(`api/categories/${id}/restore`, { method: 'POST', body: '{}' }),
};

export async function fetchExportJson(): Promise<Blob> {
  const auth = captureAuth();
  try {
    const res = await fetch(url('api/export.json'), requestInit(undefined, auth));
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      assertAuthCurrent(auth);
      noteStatus(res.status, auth);
      throw new SettingsApiError(res.status, text);
    }
    const blob = await res.blob();
    assertAuthCurrent(auth);
    return blob;
  } catch (error) {
    if (error instanceof SettingsApiError) throw error;
    assertAuthCurrent(auth);
    throw error;
  }
}

export async function fetchMarkdown(month: string): Promise<string> {
  const auth = captureAuth();
  try {
    const res = await fetch(url(`api/export/markdown?month=${encodeURIComponent(month)}`), requestInit(undefined, auth));
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      assertAuthCurrent(auth);
      noteStatus(res.status, auth);
      throw new SettingsApiError(res.status, text);
    }
    const text = await res.text();
    assertAuthCurrent(auth);
    return text;
  } catch (error) {
    if (error instanceof SettingsApiError) throw error;
    assertAuthCurrent(auth);
    throw error;
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
}
