import { resolveTimezone } from './timezone';

export const MIN_PASSWORD_LENGTH = 8;

export interface User {
  id?: number;
  email: string;
  username: string;
  timezone: string;
  /** Version of the account's profile picture; absent when there is none. */
  avatarHash?: string;
}

export function normalizeUser(raw: unknown): User | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const username = typeof r.username === 'string' ? r.username : '';
  const email = typeof r.email === 'string' ? r.email : '';
  if (!username && !email) return null;
  // `avatar_hash` is the server's spelling; `avatarHash` is this type's, and a
  // re-normalised user (the provider normalises again) must keep it.
  const avatarHash =
    typeof r.avatar_hash === 'string' ? r.avatar_hash : typeof r.avatarHash === 'string' ? r.avatarHash : '';
  return {
    id: typeof r.id === 'number' ? r.id : undefined,
    email,
    username: username || email,
    timezone: resolveTimezone(r.timezone),
    ...(avatarHash ? { avatarHash } : {}),
  };
}

export function normalizeMe(raw: unknown): User | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const inner = (r.user as unknown) ?? r.me ?? raw;
  return normalizeUser(inner);
}

export function validateSignup(input: {
  email: string;
  username: string;
  password: string;
  confirm: string;
}): string | null {
  const email = input.email.trim();
  const username = input.username.trim();
  if (!email) return 'Email is required.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Enter a valid email address.';
  if (!username) return 'Username is required.';
  if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) return 'Username must be 3–24 characters (letters, numbers, underscores).';
  if (!input.password) return 'Password is required.';
  if (input.password.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (input.password !== input.confirm) return 'Passwords do not match.';
  return null;
}

export function validateLogin(identifier: string, password: string): string | null {
  if (!identifier.trim()) return 'Enter your email or username.';
  if (!password) return 'Password is required.';
  return null;
}
