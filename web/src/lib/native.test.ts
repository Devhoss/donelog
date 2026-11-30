import { beforeEach, describe, expect, it, vi } from 'vitest';

const preferences = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  setSync: vi.fn(),
  remove: vi.fn(),
  removeSync: vi.fn(),
}));

vi.mock('@capacitor/preferences', () => ({ Preferences: preferences }));

import { writeStoredServerUrl, writeStoredToken, writeStoredTokenWrite } from './native';

beforeEach(() => {
  vi.clearAllMocks();
  preferences.set.mockResolvedValue(undefined);
  preferences.setSync.mockResolvedValue(undefined);
  preferences.remove.mockResolvedValue(undefined);
  preferences.removeSync.mockResolvedValue(undefined);
});

describe('native credential storage', () => {
  it('persists bearer tokens and journal markers with synchronous writes', async () => {
    await writeStoredToken('secret-token');
    await writeStoredTokenWrite('4:2');

    expect(preferences.setSync.mock.calls).toEqual([
      [{ key: 'donelog.auth_token', value: 'secret-token' }],
      [{ key: 'donelog.auth_token_write', value: '4:2' }],
    ]);
    expect(preferences.set).not.toHaveBeenCalled();
  });

  it('removes bearer tokens and journal markers with synchronous writes', async () => {
    await writeStoredToken(null);
    await writeStoredTokenWrite(null);

    expect(preferences.removeSync.mock.calls).toEqual([
      [{ key: 'donelog.auth_token' }],
      [{ key: 'donelog.auth_token_write' }],
    ]);
    expect(preferences.remove).not.toHaveBeenCalled();
  });

  it('rejects when a bearer token cannot be synchronously removed', async () => {
    preferences.removeSync.mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(writeStoredToken(null)).rejects.toThrow('storage unavailable');
    expect(preferences.remove).not.toHaveBeenCalled();
  });

  it('rejects when a journal marker cannot be synchronously removed', async () => {
    preferences.removeSync.mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(writeStoredTokenWrite(null)).rejects.toThrow('storage unavailable');
  });

  it('rejects when a journal marker cannot be synchronously persisted', async () => {
    preferences.setSync.mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(writeStoredTokenWrite('4:2')).rejects.toThrow('storage unavailable');
  });

  it('rejects when a bearer token cannot be synchronously persisted', async () => {
    preferences.setSync.mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(writeStoredToken('secret-token')).rejects.toThrow('storage unavailable');
  });

  it('rejects when a server address cannot be persisted', async () => {
    preferences.set.mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(writeStoredServerUrl('https://donelog.example')).rejects.toThrow('storage unavailable');
  });
});
