import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

const SERVER_URL_KEY = 'donelog.server_url';
const AUTH_TOKEN_KEY = 'donelog.auth_token';
const AUTH_TOKEN_WRITE_KEY = 'donelog.auth_token_write';

// The native app is a different origin from the server (Capacitor serves the
// bundle from https://localhost), so it stores its own server address and
// bearer token in app-private Preferences storage instead of a cookie.
export function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function deviceLabel(): string {
  try {
    const platform = Capacitor.getPlatform();
    if (platform === 'android') return 'Android app';
    if (platform === 'ios') return 'iOS app';
    return 'DoneLog mobile';
  } catch {
    return 'DoneLog mobile';
  }
}

export async function readStoredServerUrl(): Promise<string | null> {
  try {
    const { value } = await Preferences.get({ key: SERVER_URL_KEY });
    return value && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

export async function writeStoredServerUrl(url: string | null): Promise<void> {
  if (!url) await Preferences.remove({ key: SERVER_URL_KEY });
  else await Preferences.set({ key: SERVER_URL_KEY, value: url });
}

export async function readStoredToken(): Promise<string | null> {
  try {
    const { value } = await Preferences.get({ key: AUTH_TOKEN_KEY });
    return value && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

export async function writeStoredToken(token: string | null): Promise<void> {
  if (!token) await Preferences.removeSync({ key: AUTH_TOKEN_KEY });
  else await Preferences.setSync({ key: AUTH_TOKEN_KEY, value: token });
}

export async function readStoredTokenWrite(): Promise<string | null> {
  const { value } = await Preferences.get({ key: AUTH_TOKEN_WRITE_KEY });
  return value;
}

export async function writeStoredTokenWrite(marker: string | null): Promise<void> {
  if (!marker) await Preferences.removeSync({ key: AUTH_TOKEN_WRITE_KEY });
  else await Preferences.setSync({ key: AUTH_TOKEN_WRITE_KEY, value: marker });
}

// Only an https:// address is accepted: the app requires a publicly trusted
// certificate (the Tailscale Serve URL), and the tailnet name never ships in
// source — the first-login field is the only place it appears.
export function normalizeServerUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (!parsed.hostname) return null;
  if (parsed.search || parsed.hash) return null;
  const path = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${path}`;
}
