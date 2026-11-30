import { describe, expect, it } from 'vitest';
import { normalizeMe, normalizeUser, validateLogin, validateSignup } from './auth';
import { normalizeSettings } from './settings-api';

describe('signup validation', () => {
  it('rejects mismatched confirm password', () => {
    expect(validateSignup({ email: 'a@b.co', username: 'alice', password: 'longpass1', confirm: 'longpass2' })).toMatch(/match/i);
  });
  it('rejects short password', () => {
    expect(validateSignup({ email: 'a@b.co', username: 'alice', password: 'short', confirm: 'short' })).toMatch(/at least 8/i);
  });
  it('rejects invalid email', () => {
    expect(validateSignup({ email: 'nope', username: 'alice', password: 'longpass1', confirm: 'longpass1' })).toMatch(/valid email/i);
  });
  it('accepts valid input', () => {
    expect(validateSignup({ email: 'a@b.co', username: 'alice', password: 'longpass1', confirm: 'longpass1' })).toBeNull();
  });
  it('login requires identifier and password', () => {
    expect(validateLogin('', 'x')).toMatch(/email or username/i);
    expect(validateLogin('alice', '')).toMatch(/password/i);
    expect(validateLogin('alice', 'secret')).toBeNull();
  });
});

describe('normalizeMe + timezone fallback', () => {
  it('parses { user } with timezone', () => {
    expect(normalizeMe({ user: { id: 1, email: 'a@b.co', username: 'alice', timezone: 'UTC' } }))
      .toEqual({ id: 1, email: 'a@b.co', username: 'alice', timezone: 'UTC' });
  });
  it('falls back to Africa/Cairo when timezone missing', () => {
    expect(normalizeMe({ user: { email: 'a@b.co', username: 'alice' } })?.timezone).toBe('Africa/Cairo');
    expect(normalizeUser({ username: 'alice' })?.timezone).toBe('Africa/Cairo');
  });
  it('falls back on invalid timezone string', () => {
    expect(normalizeMe({ user: { username: 'alice', timezone: 'Mars/Olympus' } })?.timezone).toBe('Africa/Cairo');
  });
  it('returns null on empty payloads', () => {
    expect(normalizeMe(null)).toBeNull();
    expect(normalizeMe({})).toBeNull();
  });
  it('normalizeSettings falls back to Africa/Cairo when timezone missing', () => {
    expect(normalizeSettings({}) ).toMatchObject({ timezone: 'Africa/Cairo' });
    expect(normalizeSettings({ timezone: 'Europe/London' })).toMatchObject({ timezone: 'Europe/London' });
  });
});
