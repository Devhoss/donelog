import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueryClient } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ getMe: vi.fn() }));
const offline = vi.hoisted(() => ({ activateOfflineIdentity: vi.fn() }));
const query = vi.hoisted(() => ({ restoreCache: vi.fn() }));

vi.mock('../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/api')>()),
  api: { ...(await importOriginal<typeof import('../lib/api')>()).api, getMe: api.getMe },
}));
vi.mock('../lib/offline', () => offline);
vi.mock('../lib/query', () => query);

import { ApiError, AuthChangedError, captureAuth, setAuthToken, setWebAccountId } from '../lib/api';
import { completeSignIn, fetchMe } from '../components/Login';
import type { User } from '../lib/auth';

const fallback: User = { id: 7, email: 'alice@example.com', username: 'alice', timezone: 'UTC' };

beforeEach(() => {
  api.getMe.mockReset();
  offline.activateOfflineIdentity.mockReset();
  query.restoreCache.mockReset();
  setAuthToken(null);
  setWebAccountId(null);
});

describe('post-login identity verification', () => {
  it('rejects a revoked session instead of using the login response identity', async () => {
    api.getMe.mockRejectedValue(new ApiError(401, 'unauthorized'));

    await expect(fetchMe(fallback)).rejects.toMatchObject({ status: 401 });
  });

  it('uses the authoritative profile when the session is valid', async () => {
    api.getMe.mockResolvedValue({ user: { ...fallback, username: 'alice-verified' } });

    await expect(fetchMe(fallback)).resolves.toMatchObject({ id: 7, username: 'alice-verified' });
  });

  it('retains the login identity when the profile check is offline', async () => {
    api.getMe.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(fetchMe(fallback)).resolves.toEqual(fallback);
  });
});

describe('sign-in identity completion', () => {
  it('rejects a web login response without a stable account id', async () => {
    await expect(completeSignIn({ ...fallback, id: undefined }, {} as QueryClient, vi.fn(), vi.fn())).rejects.toThrow('Sign-in did not return a user.');

    expect(api.getMe).not.toHaveBeenCalled();
    expect(offline.activateOfflineIdentity).not.toHaveBeenCalled();
  });

  it('activates the authoritative user and completes sign-in', async () => {
    api.getMe.mockResolvedValue({ user: fallback });
    offline.activateOfflineIdentity.mockResolvedValue(false);
    const setUser = vi.fn();
    const onDone = vi.fn();

    await completeSignIn(fallback, {} as QueryClient, setUser, onDone);

    expect(offline.activateOfflineIdentity).toHaveBeenCalledWith(fallback, expect.anything());
    expect(setUser).toHaveBeenCalledWith(fallback);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('binds the verified login account before activating web offline state', async () => {
    api.getMe.mockResolvedValue({ user: fallback });
    offline.activateOfflineIdentity.mockImplementation(async () => {
      expect(captureAuth().webAccountId).toBe(7);
      return false;
    });

    await completeSignIn(fallback, {} as QueryClient, vi.fn(), vi.fn());

    expect(offline.activateOfflineIdentity).toHaveBeenCalledTimes(1);
  });

  it('rejects a profile response for a different web account', async () => {
    api.getMe.mockResolvedValue({ user: { ...fallback, id: 8, username: 'bob' } });
    const setUser = vi.fn();
    const onDone = vi.fn();

    await expect(completeSignIn(fallback, {} as QueryClient, setUser, onDone)).rejects.toBeInstanceOf(AuthChangedError);

    expect(offline.activateOfflineIdentity).not.toHaveBeenCalled();
    expect(setUser).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('does not activate an identity when credentials change during the profile check', async () => {
    let finish!: (value: { user: User }) => void;
    api.getMe.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const setUser = vi.fn();
    const onDone = vi.fn();

    const pending = completeSignIn(fallback, {} as QueryClient, setUser, onDone);
    setAuthToken('new-account-token');
    finish({ user: fallback });

    await expect(pending).rejects.toBeInstanceOf(AuthChangedError);
    expect(offline.activateOfflineIdentity).not.toHaveBeenCalled();
    expect(setUser).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('does not restore cache when credentials change during identity activation', async () => {
    api.getMe.mockResolvedValue({ user: fallback });
    let finish!: (changed: boolean) => void;
    offline.activateOfflineIdentity.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const setUser = vi.fn();
    const onDone = vi.fn();

    const pending = completeSignIn(fallback, {} as QueryClient, setUser, onDone);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    setAuthToken('new-account-token');
    finish(true);

    await expect(pending).rejects.toBeInstanceOf(AuthChangedError);
    expect(query.restoreCache).not.toHaveBeenCalled();
    expect(setUser).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('does not finish sign-in when credentials change during cache restoration', async () => {
    api.getMe.mockResolvedValue({ user: fallback });
    offline.activateOfflineIdentity.mockResolvedValue(true);
    let finish!: () => void;
    query.restoreCache.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    const setUser = vi.fn();
    const onDone = vi.fn();

    const pending = completeSignIn(fallback, {} as QueryClient, setUser, onDone);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    setAuthToken('new-account-token');
    finish();

    await expect(pending).rejects.toBeInstanceOf(AuthChangedError);
    expect(setUser).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });
});
