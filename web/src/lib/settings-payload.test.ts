import { afterEach, describe, expect, it, vi } from 'vitest';
import { setAuthToken } from './api';
import {
  buildAccentPatch,
  buildLocalePatch,
  buildReminderPatch,
  buildTelegramConnectBody,
  buildThemePatch,
  normalizeSettings,
  settingsApi,
  validateTelegram,
} from './settings-api';

afterEach(() => {
  vi.unstubAllGlobals();
  setAuthToken(null);
});

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('settings PUT payload shapes (live API contract)', () => {
  it('theme patch is exactly { theme }', () => {
    expect(buildThemePatch('paper')).toEqual({ theme: 'paper' });
  });

  it('accent patch is exactly { accent }', () => {
    expect(buildAccentPatch('blue')).toEqual({ accent: 'blue' });
  });

  it('reminder patch keeps live bool + HH:MM string types', () => {
    const patch = buildReminderPatch({ digest_on: true, digest_time: '08:30', remind_default: false });
    expect(patch).toEqual({ digest_on: true, digest_time: '08:30', remind_default: false });
    expect(typeof patch.remind_default).toBe('boolean');
  });

  it('locale patch sends week_start as int and default_category_id as number|null', () => {
    expect(buildLocalePatch({ week_start: 6 })).toEqual({ week_start: 6 });
    expect(buildLocalePatch({ week_start: 0, default_category_id: 2 })).toEqual({ week_start: 0, default_category_id: 2 });
    expect(buildLocalePatch({ default_category_id: null })).toEqual({ default_category_id: null });
  });

  it('normalizeSettings follows the LIVE server shape (bool/int), not the stale web type', () => {
    const parsed = normalizeSettings({
      theme: 'paper',
      accent: 'green',
      digest_on: true,
      digest_time: '08:30',
      remind_default: true,
      week_start: 6,
      default_category_id: 2,
      tg_bot: '@example_bot',
      tg_chat: '100000001',
      tg_connected: true,
      seq: 42,
    });
    expect(parsed.week_start).toBe(6);
    expect(typeof parsed.week_start).toBe('number');
    expect(parsed.remind_default).toBe(true);
    expect(typeof parsed.remind_default).toBe('boolean');
    expect(parsed.tg_connected).toBe(true);
    expect(parsed.default_category_id).toBe(2);
    expect(parsed.seq).toBe(42);
  });

  it('telegram connect body is exactly { token, chat_id }', () => {
    expect(buildTelegramConnectBody('123456:ABC', '100000001')).toEqual({ token: '123456:ABC', chat_id: '100000001' });
  });

  it('telegram validation: token must contain a colon, chat must be numeric', () => {
    expect(validateTelegram('123456:ABC', '100000001')).toBeNull();
    expect(validateTelegram('', '100000001')).toMatch(/required/i);
    expect(validateTelegram('123456ABC', '100000001')).toMatch(/colon/i);
    expect(validateTelegram('123456:ABC', '')).toBeNull();
    expect(validateTelegram('123456:ABC', '12ab')).toMatch(/numeric/i);
  });

  it('telegram validation: trims input and rejects whitespace-only', () => {
    expect(validateTelegram('  123456:ABC  ', ' 100000001 ')).toBeNull();
    expect(validateTelegram('   ', '100000001')).toMatch(/required/i);
    expect(validateTelegram('123456:ABC', '   ')).toBeNull();
    expect(validateTelegram('123456:ABC', '88421 207')).toMatch(/numeric/i);
    expect(validateTelegram('123456:ABC', '-100000001')).toMatch(/numeric/i);
    expect(buildTelegramConnectBody(' 123456:ABC ', ' 100000001 ')).toEqual({ token: '123456:ABC', chat_id: '100000001' });
  });

  it('PUT round-trips the exact patch body through fetch', async () => {
    const calls: { url: string; method: string; body: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (href: string, init?: RequestInit) => {
        calls.push({ url: String(href), method: init?.method ?? 'GET', body: String(init?.body ?? '') });
        return jsonResponse({ settings: { theme: 'paper', accent: 'blue' } });
      }),
    );
    await settingsApi.put(buildThemePatch('paper'));
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('PUT');
    expect(calls[0].url).toContain('api/settings');
    expect(JSON.parse(calls[0].body)).toEqual({ theme: 'paper' });
  });

  it('rejects a successful settings response from an earlier credential generation', async () => {
    let finishRequest!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => { finishRequest = resolve; });
    vi.stubGlobal('fetch', vi.fn(() => response));
    setAuthToken('old-token');

    const pending = settingsApi.put(buildThemePatch('paper'));
    setAuthToken('new-token');
    finishRequest(jsonResponse({ settings: { theme: 'paper', accent: 'blue' } }));

    await expect(pending).rejects.toThrow('Credentials changed during request.');
  });

  it('telegram connect POSTs to the pairing endpoint and surfaces errors', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (href: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${String(href)}`);
        return jsonResponse({ error: 'telegram: bad token' }, false, 502);
      }),
    );
    await expect(settingsApi.telegramConnect('123456:ABC', '100000001')).rejects.toThrow();
    expect(calls[0]).toContain('api/settings/telegram/connect');
  });

  it('disconnect POSTs to the disconnect endpoint', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (href: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${String(href)}`);
        return jsonResponse({ settings: { tg_connected: false } });
      }),
    );
    await settingsApi.telegramDisconnect();
    expect(calls[0]).toContain('api/settings/telegram/disconnect');
  });
});
