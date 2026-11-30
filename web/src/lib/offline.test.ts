import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { QueryClient } from '@tanstack/react-query';
import { enqueueOutbox } from './db';

const state = vi.hoisted(() => ({
  base: 'https://old.example/',
  generation: 1,
  authToken: 'token-1' as string | null,
  native: true,
  webAccountId: null as number | null,
  meta: [] as Array<{ key: string; value: string }>,
  outbox: [] as Array<Record<string, any>>,
  queryCache: [] as Array<{ key: string }>,
  failDeleteMeta: false,
  failDeleteMetaKey: null as string | null,
  failSetMeta: false,
  failScopedDelete: false,
  afterGetMeta: null as ((key: string, value: string | undefined) => Promise<void>) | null,
  beforeSetMeta: null as (() => Promise<void>) | null,
  beforeDeleteMeta: null as (() => Promise<void>) | null,
  events: [] as string[],
}));

vi.mock('./api', () => ({
  getApiBase: () => state.base,
  captureAuth: () => ({ generation: state.generation, token: state.authToken, native: state.native, webAccountId: state.webAccountId }),
  setWebAccountId: (id: number | null) => { state.webAccountId = id; },
  AuthChangedError: class AuthChangedError extends Error {},
  ApiError: class ApiError extends Error {
    constructor(readonly status: number, body: string) {
      super(`API ${status}: ${body}`);
    }
  },
  CredentialPersistenceError: class CredentialPersistenceError extends Error {
    constructor(message?: string) {
      super(message);
      this.name = 'CredentialPersistenceError';
    }
  },
}));
vi.mock('./db', () => {
  const matching = (rows: Array<Record<string, any>>, field: string, value: string, prefix = false) => {
    const found = rows.filter((row) => prefix ? String(row[field]).startsWith(value) : row[field] === value);
    return {
      toArray: async () => found,
      delete: async () => {
        if (rows === state.outbox) state.outbox = state.outbox.filter((row) => !found.includes(row));
        else if (rows === state.queryCache) state.queryCache = state.queryCache.filter((row) => !found.includes(row));
        else state.meta = state.meta.filter((row) => !found.includes(row));
      },
    };
  };
  return {
    ACTIVE_SCOPE_KEY: 'active_scope',
    ACTIVE_AUTH_KEY: 'active_scope_auth',
    SIGNED_OUT_SCOPE_KEY: 'signed_out_scope',
    PENDING_CLEANUP_PREFIX: 'pending_identity_cleanup:',
    scopedKey: (scope: string, key: string) => `${scope}:${key}`,
    getMeta: vi.fn(async (key: string) => {
      const value = state.meta.find((row) => row.key === key)?.value;
      await state.afterGetMeta?.(key, value);
      return value;
    }),
    setMeta: vi.fn(async (key: string, value: string) => {
      await state.beforeSetMeta?.();
      if (state.failSetMeta) throw new Error('storage unavailable');
      state.meta = state.meta.filter((row) => row.key !== key);
      state.meta.push({ key, value });
    }),
    deleteMeta: vi.fn(async (key: string) => {
      state.events.push(`delete:${key}`);
      await state.beforeDeleteMeta?.();
      if (state.failDeleteMeta || state.failDeleteMetaKey === key) throw new Error('storage unavailable');
      state.meta = state.meta.filter((row) => row.key !== key);
    }),
    enqueueOutbox: vi.fn(async (op: unknown, clientOpId: string, scope: string) => {
      state.outbox.push({ op, client_op_id: clientOpId, scope });
      return state.outbox.length;
    }),
    db: {
      outbox: { where: (field: string) => ({ equals: (value: string) => matching(state.outbox, field, value) }) },
      queryCache: { where: (field: string) => ({ startsWith: (value: string) => matching(state.queryCache, field, value, true) }) },
      meta: {
        where: (field: string) => ({ startsWith: (value: string) => matching(state.meta, field, value, true) }),
        delete: async (key: string) => { state.meta = state.meta.filter((row) => row.key !== key); },
      },
      transaction: async (...args: any[]) => {
        if (state.failScopedDelete) throw new Error('storage unavailable');
        return args[args.length - 1]();
      },
    },
  };
});

function client(): QueryClient & { clear: ReturnType<typeof vi.fn> } {
  return { clear: vi.fn() } as unknown as QueryClient & { clear: ReturnType<typeof vi.fn> };
}

function activeAuthBinding(token = state.authToken): string {
  return createHash('sha256').update(`${state.base.replace(/\/+$/, '')}\0${token ?? ''}`).digest('hex');
}

beforeEach(() => {
  vi.clearAllMocks();
  state.base = 'https://old.example/';
  state.generation = 1;
  state.authToken = 'token-1';
  state.native = true;
  state.webAccountId = null;
  state.meta.length = 0;
  state.outbox.length = 0;
  state.queryCache.length = 0;
  state.failDeleteMeta = false;
  state.failDeleteMetaKey = null;
  state.failSetMeta = false;
  state.failScopedDelete = false;
  state.afterGetMeta = null;
  state.beforeSetMeta = null;
  state.beforeDeleteMeta = null;
  state.events.length = 0;
  vi.resetModules();
});

describe('offline identity lifecycle', () => {
  it('verifies the web account before restoring cached data at startup', () => {
    const main = readFileSync(new URL('../main.tsx', import.meta.url), 'utf8');

    expect(main).toMatch(/if \(isNative\(\)\) \{[\s\S]*?await loadOfflineScope\(\)[\s\S]*?await restoreCache\(qc\)[\s\S]*?\} else \{[\s\S]*?api\.authState\(\)[\s\S]*?setWebAccountId\([\s\S]*?await loadOfflineScope\(\)/);
    expect(main).not.toMatch(/\n {2}await loadOfflineScope\(\)\.catch\(\(\) => null\);\s*await restoreCache\(qc\);/);
  });

  it('binds App activation and clears stale state on unauthorized or foreign identities', () => {
    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
    const startup = app.slice(app.indexOf('const auth = captureAuth();'), app.indexOf('\n  useEffect(() => {', app.indexOf('const auth = captureAuth();')));

    expect(startup).toMatch(/const accountId = u\.id;[\s\S]*?if \(accountId === undefined \|\| !Number\.isSafeInteger\(accountId\) \|\| accountId <= 0\)[\s\S]*?setWebAccountId\(accountId\);[\s\S]*?const boundAuth = captureAuth\(\);[\s\S]*?activateOfflineIdentity\(u, qc\)[\s\S]*?isAuthCurrent\(boundAuth\)/);
    expect(app).toContain('subscribeToOfflineIdentityChanges(invalidateCurrentIdentity)');
    expect(app).toMatch(/invalidateOfflineIdentity\(qc\);[\s\S]*?clearUser\(\);[\s\S]*?setAuthed\(false\);/);
  });

  it('wires Reset through identity-fenced reminder cancellation and local deletion', () => {
    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
    const reset = app.slice(app.indexOf('const doReset ='), app.indexOf('\n  const refreshAll =', app.indexOf('const doReset =')));

    expect(reset).toMatch(/const auth = captureAuth\(\);[\s\S]*?const identity = captureOfflineIdentity\(\);[\s\S]*?await cancelLocalReminders\(identity\);[\s\S]*?if \(!isCurrentOfflineIdentity\(identity\)\) return;[\s\S]*?const cleared = await deleteOfflineIdentity\(qc, identity\);/);
    expect(reset).toMatch(/if \(cleared === null\) return;[\s\S]*?if \(!cleared\) \{[\s\S]*?return;[\s\S]*?\}[\s\S]*?\}[\s\S]*?const cacheCleared = await attachmentsApi\.clearCache\(auth\);[\s\S]*?if \(!isAuthCurrent\(auth\)\) return;[\s\S]*?if \(!cacheCleared\) \{[\s\S]*?return;[\s\S]*?\}[\s\S]*?window\.location\.reload\(\);/);
    expect(app).not.toMatch(/db\.(?:queryCache|outbox|meta)\.clear\(/);
  });

  it('wires distinct outcomes for credential, revocation, and local cleanup failures', () => {
    const settings = readFileSync(new URL('../pages/Settings.tsx', import.meta.url), 'utf8');
    const logout = settings.slice(settings.indexOf('const logout ='), settings.indexOf('\n  const saveServer =', settings.indexOf('const logout =')));

    expect(logout).toContain('if (error instanceof CredentialPersistenceError)');
    expect(logout).toContain('The saved sign-in token could not be removed. You are still signed in; try again.');
    expect(logout).toMatch(/if \(error instanceof CredentialPersistenceError\)[\s\S]*?return;[\s\S]*?Could not sign out[\s\S]*?You are still signed in; try again\.[\s\S]*?return;/);
    expect(logout).toContain('Signed out, but some cached data, queued changes, or attachment files could not be removed from this device.');
    expect(logout).toMatch(/if \(error instanceof SignOutRevocationError\) \{\s*localDataCleared = error\.localDataCleared;\s*revocationFailed = true;/);
    expect(logout).toContain('You are signed out on this device, but the server session could not be revoked. Reset your password to revoke all sessions if needed.');
    expect(logout).toMatch(/if \(localDataCleared === null\) return;[\s\S]*?const signedOutAuth = \{ \.\.\.auth, generation: auth\.generation \+ 1, token: null, webAccountId: null \};[\s\S]*?const cacheCleared = await attachmentsApi\.clearCache\(signedOutAuth\);[\s\S]*?if \(!isAuthCurrent\(signedOutAuth\)\) return;[\s\S]*?clearUser\(\);[\s\S]*?onLogout\(/);
    expect(logout).toContain("'Server sign-out incomplete'");
  });

  it('catches background reminder reconciliation failures', () => {
    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

    expect(app).toContain('void syncLocalReminders(tasks.data).catch(() => {});');
  });

  it('rolls back reminder enable failures without an unhandled cleanup rejection', () => {
    const settings = readFileSync(new URL('../pages/Settings.tsx', import.meta.url), 'utf8');
    const toggle = settings.slice(settings.indexOf('const toggleOnDeviceReminders ='), settings.indexOf('\n  useEffect', settings.indexOf('const toggleOnDeviceReminders =')));

    expect(toggle).toMatch(/if \(result.kind === 'error'\) \{[\s\S]*?let rollbackFailed = false;[\s\S]*?if \(on && isCurrentOfflineIdentity\(identity\)\) \{[\s\S]*?try \{[\s\S]*?await settingsApi\.put\(\{ phone_reminders: false \}\);[\s\S]*?\} catch \{[\s\S]*?rollbackFailed = true;[\s\S]*?\}[\s\S]*?try \{[\s\S]*?await setLocalRemindersEnabled\(false, identity\);[\s\S]*?\} catch \{[\s\S]*?rollbackFailed = true;/);
    expect(toggle).toContain('Phone reminders could not be fully rolled back. Review Android alarms and try again.');
    expect(toggle).not.toContain('Your phone alarms stayed off.');
  });

  it('keeps the reminder toggle disabled through rollback and status refresh', () => {
    const settings = readFileSync(new URL('../pages/Settings.tsx', import.meta.url), 'utf8');
    const toggle = settings.slice(settings.indexOf('const toggleOnDeviceReminders ='), settings.indexOf('\n  useEffect', settings.indexOf('const toggleOnDeviceReminders =')));

    expect(toggle).toMatch(/setReminderBusy\(true\);[\s\S]*?try \{[\s\S]*?await setLocalRemindersEnabled\(false, identity\);[\s\S]*?await refreshReminderStatus\(\);[\s\S]*?\} finally \{\s*setReminderBusy\(false\);\s*\}/);
  });

  it('keeps the current session when server switching fails before revocation', () => {
    const settings = readFileSync(new URL('../pages/Settings.tsx', import.meta.url), 'utf8');
    const saveServer = settings.slice(settings.indexOf('const saveServer ='), settings.indexOf('\n  return (', settings.indexOf('const saveServer =')));

    expect(saveServer).toContain('const sessionRetained = captureAuth().token !== null;');
    expect(saveServer).toMatch(/err\.stage === 'revoke'\)[\s\S]*?sessionRetained[\s\S]*?Your current session is still signed in\./);
    expect(saveServer).toMatch(/await deactivateOfflineIdentity\(qc\);[\s\S]*?cacheCleared = await attachmentsApi\.clearCache\(\);/);
    expect(saveServer).toMatch(/if \(!sessionRetained && !\(err instanceof ServerSwitchError && err\.stage === 'probe'\)\) \{[\s\S]*?clearUser\(\);[\s\S]*?onLogout\(\);/);
  });

  it('scopes identity by normalized server and stable account id', async () => {
    const { offlineScope } = await import('./offline');
    const alice = { id: 7, username: 'alice', email: 'alice@example.com', timezone: 'UTC' };
    expect(offlineScope(alice)).toBe('https://old.example|id:7');
    state.base = 'https://new.example/';
    expect(offlineScope(alice)).toBe('https://new.example|id:7');
    expect(offlineScope({ ...alice, id: 8 })).not.toBe(offlineScope(alice));
  });

  it('activates and reloads the persisted identity', async () => {
    const { activateOfflineIdentity, currentOfflineScope } = await import('./offline');
    const qc = client();
    const alice = { id: 7, username: 'alice', email: 'alice@example.com', timezone: 'UTC' };

    await expect(activateOfflineIdentity(alice, qc)).resolves.toBe(true);
    expect(currentOfflineScope()).toBe('https://old.example|id:7');
    expect(state.meta).toContainEqual({ key: 'active_scope', value: 'https://old.example|id:7' });
    expect(state.meta).toContainEqual({ key: 'active_scope_auth', value: activeAuthBinding() });

    vi.resetModules();
    const reloaded = await import('./offline');
    await expect(reloaded.loadOfflineScope()).resolves.toBe('https://old.example|id:7');
  });

  it('does not let a delayed scope load overwrite a newer activation', async () => {
    state.meta.push(
      { key: 'active_scope', value: 'https://old.example|id:7' },
      { key: 'active_scope_auth', value: activeAuthBinding() },
    );
    let release!: () => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    state.afterGetMeta = async (key) => {
      if (key === 'active_scope') {
        markStarted();
        await new Promise<void>((resolve) => { release = resolve; });
      }
    };
    const { activateOfflineIdentity, currentOfflineScope, loadOfflineScope } = await import('./offline');

    const loading = loadOfflineScope();
    await started;
    const activation = activateOfflineIdentity({ id: 8, username: 'bob', email: '', timezone: 'UTC' }, client());
    release();
    await Promise.all([loading, activation]);

    expect(currentOfflineScope()).toBe('https://old.example|id:8');
    expect(state.meta).toContainEqual({ key: 'active_scope', value: 'https://old.example|id:8' });
  });

  it('does not reload a native scope under a different saved credential', async () => {
    state.meta.push(
      { key: 'active_scope', value: 'https://old.example|id:7' },
      { key: 'active_scope_auth', value: activeAuthBinding('old-token') },
    );
    state.authToken = 'new-token';
    const { currentOfflineScope, loadOfflineScope } = await import('./offline');

    await expect(loadOfflineScope()).resolves.toBeNull();

    expect(currentOfflineScope()).toBeNull();
    expect(state.meta).toEqual([]);
  });

  it('restores a web scope only after its account id is verified', async () => {
    state.native = false;
    state.webAccountId = 7;
    state.meta.push({ key: 'active_scope', value: 'https://old.example|id:7' });
    const { currentOfflineScope, loadOfflineScope } = await import('./offline');

    await expect(loadOfflineScope()).resolves.toBe('https://old.example|id:7');
    expect(currentOfflineScope()).toBe('https://old.example|id:7');

    state.meta.push({ key: 'active_scope', value: 'https://old.example|id:7' });
    state.webAccountId = 8;
    await expect(loadOfflineScope()).resolves.toBeNull();
    expect(currentOfflineScope()).toBeNull();
    expect(state.meta).toEqual([]);
  });

  it('refuses web activation until the verified account id is bound', async () => {
    state.native = false;
    const { activateOfflineIdentity, currentOfflineScope } = await import('./offline');
    const { setWebAccountId } = await import('./api');
    const alice = { id: 7, username: 'alice', email: '', timezone: 'UTC' };

    await expect(activateOfflineIdentity(alice, client())).resolves.toBe(false);
    expect(currentOfflineScope()).toBeNull();

    setWebAccountId(7);
    await expect(activateOfflineIdentity(alice, client())).resolves.toBe(true);
    expect(currentOfflineScope()).toBe('https://old.example|id:7');
  });

  it('invalidates local web state when another tab activates a different account', async () => {
    class FakeBroadcastChannel {
      static instances: FakeBroadcastChannel[] = [];
      onmessage: ((event: { data: unknown }) => void) | null = null;
      postMessage = vi.fn();
      addEventListener = vi.fn((type: string, listener: (event: { data: unknown }) => void) => {
        if (type === 'message') this.onmessage = listener;
      });
      removeEventListener = vi.fn((type: string) => {
        if (type === 'message') this.onmessage = null;
      });
      constructor() { FakeBroadcastChannel.instances.push(this); }
      emit(data: unknown) { this.onmessage?.({ data }); }
    }
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    state.native = false;
    const { activateOfflineIdentity, currentOfflineScope, invalidateOfflineIdentity, subscribeToOfflineIdentityChanges } = await import('./offline');
    const { setWebAccountId } = await import('./api');
    const qc = client();
    setWebAccountId(7);
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    qc.clear.mockClear();
    const stop = subscribeToOfflineIdentityChanges(() => invalidateOfflineIdentity(qc));
    const channel = FakeBroadcastChannel.instances[0];

    channel.emit({ type: 'activated', scope: 'https://old.example|id:8' });

    expect(currentOfflineScope()).toBeNull();
    expect(state.webAccountId).toBeNull();
    expect(qc.clear).toHaveBeenCalledTimes(1);
    expect(state.outbox).toEqual([]);
    expect(state.meta).toContainEqual({ key: 'active_scope', value: 'https://old.example|id:7' });
    stop();
    vi.unstubAllGlobals();
  });

  it('does not restore an active scope after its sign-out tombstone was persisted', async () => {
    state.authToken = null;
    state.meta.push(
      { key: 'active_scope', value: 'https://old.example|id:7' },
      { key: 'active_scope_auth', value: activeAuthBinding('old-token') },
      { key: 'signed_out_scope', value: 'https://old.example|id:7' },
    );
    const { currentOfflineScope, loadOfflineScope } = await import('./offline');

    await expect(loadOfflineScope()).resolves.toBeNull();

    expect(currentOfflineScope()).toBeNull();
    expect(state.meta.find((row) => row.key === 'active_scope')).toBeUndefined();
  });

  it('recovers a native scope when a failed sign-out left a tombstone but the same saved credential', async () => {
    const scope = 'https://old.example|id:7';
    state.meta.push(
      { key: 'active_scope', value: scope },
      { key: 'active_scope_auth', value: activeAuthBinding() },
      { key: 'signed_out_scope', value: scope },
    );
    state.outbox.push({ scope });
    const { currentOfflineScope, loadOfflineScope } = await import('./offline');

    await expect(loadOfflineScope()).resolves.toBe(scope);

    expect(currentOfflineScope()).toBe(scope);
    expect(state.meta).toContainEqual({ key: 'active_scope_auth', value: activeAuthBinding() });
    expect(state.outbox).toEqual([{ scope }]);
  });

  it('fails closed without the previous scope when replacement activation cannot be stored', async () => {
    const { activateOfflineIdentity, currentOfflineScope } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    state.authToken = 'token-2';
    state.generation += 1;
    state.failSetMeta = true;

    await expect(activateOfflineIdentity({ id: 8, username: 'bob', email: '', timezone: 'UTC' }, qc)).rejects.toThrow('storage unavailable');

    expect(currentOfflineScope()).toBeNull();
  });

  it('clears in-memory identity data when another account activates', async () => {
    const { activateOfflineIdentity, currentOfflineScope } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    qc.clear.mockClear();

    await activateOfflineIdentity({ id: 8, username: 'bob', email: '', timezone: 'UTC' }, qc);

    expect(qc.clear).toHaveBeenCalledTimes(1);
    expect(currentOfflineScope()).toBe('https://old.example|id:8');
  });

  it('does not persist an activation whose credentials changed while storage was pending', async () => {
    let release!: () => void;
    state.beforeSetMeta = () => new Promise<void>((resolve) => { release = resolve; });
    const { activateOfflineIdentity, currentOfflineScope } = await import('./offline');

    const pending = activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, client());
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    state.generation += 1;
    release();

    await expect(pending).resolves.toBe(false);
    expect(currentOfflineScope()).toBeNull();
    expect(state.meta.find((row) => row.key === 'active_scope')).toBeUndefined();
  });

  it('serializes identity writes so an older activation cannot overwrite a newer account', async () => {
    let release!: () => void;
    let writes = 0;
    state.beforeSetMeta = async () => {
      if (writes++ === 0) await new Promise<void>((resolve) => { release = resolve; });
    };
    const { activateOfflineIdentity, currentOfflineScope } = await import('./offline');
    const qc = client();

    const alice = activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    const bob = activateOfflineIdentity({ id: 8, username: 'bob', email: '', timezone: 'UTC' }, qc);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    release();

    await expect(alice).resolves.toBe(true);
    await expect(bob).resolves.toBe(true);
    expect(currentOfflineScope()).toBe('https://old.example|id:8');
    expect(state.meta).toEqual([
      { key: 'active_scope_auth', value: activeAuthBinding() },
      { key: 'active_scope', value: 'https://old.example|id:8' },
    ]);
  });

  it('deactivates for a server switch without deleting scoped work', async () => {
    const { activateOfflineIdentity, currentOfflineScope, deactivateOfflineIdentity } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    state.outbox.push({ scope: 'https://old.example|id:7' });
    state.queryCache.push({ key: 'https://old.example|id:7:tasks-cache' });

    await deactivateOfflineIdentity(qc);

    expect(currentOfflineScope()).toBeNull();
    expect(state.meta.find((row) => row.key === 'active_scope')).toBeUndefined();
    expect(state.outbox).toHaveLength(1);
    expect(state.queryCache).toHaveLength(1);
  });

  it('refuses to reload an active scope belonging to another server', async () => {
    state.meta.push({ key: 'active_scope', value: 'https://old.example|id:7' });
    state.outbox.push({ scope: 'https://old.example|id:7' });
    state.base = 'https://new.example/';
    const { currentOfflineScope, loadOfflineScope } = await import('./offline');

    await expect(loadOfflineScope()).resolves.toBeNull();

    expect(currentOfflineScope()).toBeNull();
    expect(state.meta).toEqual([]);
    expect(state.outbox).toHaveLength(1);
  });

  it('queues new work only for the active identity', async () => {
    const { activateOfflineIdentity, enqueueOfflineOp } = await import('./offline');
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, client());
    const op = { type: 'patch' as const, taskId: 3, payload: { title: 'Updated' } };

    await expect(enqueueOfflineOp(op, 'op-9')).resolves.toBe(1);

    expect(enqueueOutbox).toHaveBeenCalledWith(op, 'op-9', 'https://old.example|id:7');
    expect(state.outbox).toContainEqual({ op, client_op_id: 'op-9', scope: 'https://old.example|id:7' });
  });

  it('refuses to queue work without an active identity', async () => {
    const { enqueueOfflineOp } = await import('./offline');

    await expect(enqueueOfflineOp({ type: 'patch', taskId: 3, payload: {} }, 'op-9')).rejects.toThrow('No active offline identity.');

    expect(enqueueOutbox).not.toHaveBeenCalled();
  });

  it('rejects identities without a positive safe integer id', async () => {
    const { offlineScope } = await import('./offline');
    for (const id of [undefined, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => offlineScope({ id, username: 'alice', email: 'alice@example.com', timezone: 'UTC' }))
        .toThrow('A stable numeric account id is required.');
    }
  });

  it('rejects a persisted username scope even when it belongs to this server', async () => {
    state.meta.push({ key: 'active_scope', value: 'https://old.example|name:alice' });
    const { currentOfflineScope, loadOfflineScope } = await import('./offline');

    await expect(loadOfflineScope()).resolves.toBeNull();

    expect(currentOfflineScope()).toBeNull();
    expect(state.meta).toEqual([]);
  });

  it('does not let a stale Reset delete an identity that activates before its queued cleanup', async () => {
    const { activateOfflineIdentity, captureOfflineIdentity, currentOfflineScope, deleteOfflineIdentity } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    const expected = captureOfflineIdentity();
    state.outbox.push({ scope: expected!.scope });
    const bob = { id: 8, username: 'bob', email: '', timezone: 'UTC' };
    const activation = activateOfflineIdentity(bob, qc);
    const pending = deleteOfflineIdentity(qc, expected);
    await activation;

    await expect(pending).resolves.toBeNull();
    expect(currentOfflineScope()).toBe('https://old.example|id:8');
    expect(state.meta).toContainEqual({ key: 'active_scope', value: 'https://old.example|id:8' });
    expect(state.outbox).toEqual([expect.objectContaining({ scope: 'https://old.example|id:7' })]);
  });

  it('refuses to finish sign-out when the active identity marker cannot be removed', async () => {
    const { activateOfflineIdentity, currentOfflineScope, deleteOfflineIdentity } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    state.outbox.push({ scope: 'https://old.example|id:7' });
    state.failDeleteMeta = true;

    await expect(deleteOfflineIdentity(qc)).rejects.toThrow('storage unavailable');

    expect(currentOfflineScope()).toBe('https://old.example|id:7');
    expect(state.meta).toContainEqual({ key: 'active_scope', value: 'https://old.example|id:7' });
    expect(state.outbox).toHaveLength(1);
  });

  it('keeps the identity deactivated when scoped cleanup fails after marker removal', async () => {
    const { activateOfflineIdentity, currentOfflineScope, deleteOfflineIdentity } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    state.outbox.push({ scope: 'https://old.example|id:7' });
    state.failScopedDelete = true;

    await expect(deleteOfflineIdentity(qc)).resolves.toBe(false);

    expect(currentOfflineScope()).toBeNull();
    expect(state.meta.find((row) => row.key === 'active_scope')).toBeUndefined();
    expect(state.outbox).toHaveLength(1);
  });

  it('removes pending Reset data before reactivating the same identity', async () => {
    const { activateOfflineIdentity, currentOfflineScope, deleteOfflineIdentity, enqueueOfflineOp } = await import('./offline');
    const qc = client();
    const alice = { id: 7, username: 'alice', email: '', timezone: 'UTC' };
    await activateOfflineIdentity(alice, qc);
    const scope = 'https://old.example|id:7';
    await enqueueOfflineOp({ type: 'patch', taskId: 4, payload: { title: 'queued' } }, 'reset-residual');
    state.queryCache.push({ key: `${scope}:tasks` });
    state.failScopedDelete = true;
    await expect(deleteOfflineIdentity(qc)).resolves.toBe(false);

    state.failScopedDelete = false;
    await expect(activateOfflineIdentity(alice, qc)).resolves.toBe(true);

    expect(currentOfflineScope()).toBe(scope);
    expect(state.outbox).toEqual([]);
    expect(state.queryCache).toEqual([]);
    expect(state.meta.some((row) => row.key === `pending_identity_cleanup:${scope}`)).toBe(false);
  });

  it('does not reactivate while pending Reset cleanup is unavailable', async () => {
    const { activateOfflineIdentity, currentOfflineScope, deleteOfflineIdentity } = await import('./offline');
    const qc = client();
    const alice = { id: 7, username: 'alice', email: '', timezone: 'UTC' };
    await activateOfflineIdentity(alice, qc);
    state.failScopedDelete = true;
    await expect(deleteOfflineIdentity(qc)).resolves.toBe(false);

    await expect(activateOfflineIdentity(alice, qc)).rejects.toThrow('Pending offline data cleanup could not be completed.');

    expect(currentOfflineScope()).toBeNull();
    expect(state.meta.find((row) => row.key === 'active_scope')).toBeUndefined();
  });

  it('captures the active scope and credential generation for async work', async () => {
    const { activateOfflineIdentity, captureOfflineIdentity, isCurrentOfflineIdentity } = await import('./offline');
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, client());

    const snapshot = captureOfflineIdentity();
    expect(snapshot).toEqual({ scope: 'https://old.example|id:7', generation: 1 });
    expect(isCurrentOfflineIdentity(snapshot)).toBe(true);

    state.generation += 1;
    expect(isCurrentOfflineIdentity(snapshot)).toBe(false);
  });

  it('rejects async work after the active account changes', async () => {
    const { activateOfflineIdentity, captureOfflineIdentity, isCurrentOfflineIdentity } = await import('./offline');
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, client());
    const snapshot = captureOfflineIdentity();

    await activateOfflineIdentity({ id: 8, username: 'bob', email: '', timezone: 'UTC' }, client());

    expect(isCurrentOfflineIdentity(snapshot)).toBe(false);
  });

  it('has no current identity snapshot while signed out', async () => {
    const { captureOfflineIdentity, isCurrentOfflineIdentity } = await import('./offline');

    expect(captureOfflineIdentity()).toBeNull();
    expect(isCurrentOfflineIdentity(null)).toBe(false);
  });

  it('returns successful async work for the identity that started it', async () => {
    const { activateOfflineIdentity, runOfflineIdentityAction } = await import('./offline');
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, client());

    await expect(runOfflineIdentityAction(async () => 'saved')).resolves.toEqual({ kind: 'success', value: 'saved' });
  });

  it('discards successful async work after credentials change', async () => {
    const { activateOfflineIdentity, runOfflineIdentityAction } = await import('./offline');
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, client());

    const pending = runOfflineIdentityAction(async () => {
      state.generation += 1;
      return 'old account result';
    });

    await expect(pending).resolves.toEqual({ kind: 'stale' });
  });

  it('returns current async errors but suppresses stale ones', async () => {
    const { activateOfflineIdentity, runOfflineIdentityAction } = await import('./offline');
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, client());
    const error = new Error('save failed');

    await expect(runOfflineIdentityAction(async () => { throw error; })).resolves.toEqual({ kind: 'error', error });
    await expect(runOfflineIdentityAction(async () => {
      state.generation += 1;
      throw error;
    })).resolves.toEqual({ kind: 'stale' });
  });

  it('does not start async work without an active identity', async () => {
    const { runOfflineIdentityAction } = await import('./offline');
    const action = vi.fn(async () => 'saved');

    await expect(runOfflineIdentityAction(action)).resolves.toEqual({ kind: 'stale' });
    expect(action).not.toHaveBeenCalled();
  });

  it('revokes and completes logout when no offline identity is active', async () => {
    const { signOutOfflineIdentity } = await import('./offline');
    const qc = client();
    const revoke = vi.fn(async () => {
      state.generation += 1;
      state.authToken = null;
    });

    await expect(signOutOfflineIdentity(qc, revoke)).resolves.toBe(true);

    expect(revoke).toHaveBeenCalledTimes(1);
    expect(qc.clear).toHaveBeenCalledTimes(1);
  });

  it('still revokes the server session after a partial Reset removed the identity', async () => {
    const { activateOfflineIdentity, currentOfflineScope, deleteOfflineIdentity, signOutOfflineIdentity } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    await expect(deleteOfflineIdentity(qc)).resolves.toBe(true);
    expect(currentOfflineScope()).toBeNull();
    const revoke = vi.fn(async () => {
      state.generation += 1;
      state.authToken = null;
    });

    await expect(signOutOfflineIdentity(qc, revoke)).resolves.toBe(true);

    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it('cleans residual scoped data when logout follows a failed Reset deletion', async () => {
    const { activateOfflineIdentity, currentOfflineScope, deleteOfflineIdentity, enqueueOfflineOp, signOutOfflineIdentity } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    const scope = 'https://old.example|id:7';
    await enqueueOfflineOp({ type: 'patch', taskId: 4, payload: { title: 'queued' } }, 'reset-residual');
    state.queryCache.push({ key: `${scope}:tasks` });
    state.meta.push({ key: `${scope}:last_seen_seq`, value: '9' });
    state.failScopedDelete = true;

    await expect(deleteOfflineIdentity(qc)).resolves.toBe(false);
    expect(currentOfflineScope()).toBeNull();
    expect(state.outbox).toHaveLength(1);
    expect(state.queryCache).toHaveLength(1);

    state.failScopedDelete = false;
    const revoke = vi.fn(async () => {
      state.generation += 1;
      state.authToken = null;
    });
    await expect(signOutOfflineIdentity(qc, revoke)).resolves.toBe(true);

    expect(revoke).toHaveBeenCalledTimes(1);
    expect(state.outbox).toEqual([]);
    expect(state.queryCache).toEqual([]);
    expect(state.meta.some((row) => row.key.startsWith(`${scope}:`))).toBe(false);
  });

  it('finishes native logout locally but reports failed revocation after credentials were cleared', async () => {
    const { signOutOfflineIdentity } = await import('./offline');
    const failure = new Error('logout unavailable');
    const revoke = vi.fn(async () => {
      state.generation += 1;
      state.authToken = null;
      throw failure;
    });

    await expect(signOutOfflineIdentity(client(), revoke)).rejects.toMatchObject({
      name: 'SignOutRevocationError',
      cause: failure,
      localDataCleared: true,
    });

    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it('removes the active native identity but reports failed server revocation', async () => {
    const { activateOfflineIdentity, currentOfflineScope, signOutOfflineIdentity } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    qc.clear.mockClear();
    state.outbox.push({ scope: 'https://old.example|id:7' });
    const failure = new Error('logout unavailable');
    const revoke = vi.fn(async () => {
      state.generation += 1;
      state.authToken = null;
      throw failure;
    });

    await expect(signOutOfflineIdentity(qc, revoke)).rejects.toMatchObject({
      name: 'SignOutRevocationError',
      cause: failure,
      localDataCleared: true,
    });

    expect(currentOfflineScope()).toBeNull();
    expect(state.outbox).toEqual([]);
    expect(qc.clear).toHaveBeenCalledTimes(1);
  });

  it('reports both failed native revocation and incomplete scoped cleanup', async () => {
    const { activateOfflineIdentity, currentOfflineScope, signOutOfflineIdentity } = await import('./offline');
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, client());
    state.outbox.push({ scope: 'https://old.example|id:7' });
    state.failScopedDelete = true;
    const failure = new Error('logout unavailable');
    const revoke = vi.fn(async () => {
      state.generation += 1;
      state.authToken = null;
      throw failure;
    });

    await expect(signOutOfflineIdentity(client(), revoke)).rejects.toMatchObject({
      name: 'SignOutRevocationError',
      cause: failure,
      localDataCleared: false,
    });

    expect(currentOfflineScope()).toBeNull();
    expect(state.outbox).toHaveLength(1);
  });

  it('does not report an already-revoked native session as a revocation failure', async () => {
    const { activateOfflineIdentity, currentOfflineScope, signOutOfflineIdentity } = await import('./offline');
    const { ApiError } = await import('./api');
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, client());
    const revoke = vi.fn(async () => {
      state.generation += 1;
      state.authToken = null;
      throw new ApiError(401, 'unauthorized');
    });

    await expect(signOutOfflineIdentity(client(), revoke)).resolves.toBe(true);

    expect(currentOfflineScope()).toBeNull();
  });

  it('preserves a web session when no-identity revocation fails without clearing credentials', async () => {
    const { signOutOfflineIdentity } = await import('./offline');
    state.native = false;
    state.authToken = null;
    const failure = new Error('logout unavailable');
    const revoke = vi.fn(async () => { throw failure; });

    await expect(signOutOfflineIdentity(client(), revoke)).rejects.toBe(failure);

    expect(state.generation).toBe(1);
  });

  it('does not finish a no-identity logout when credentials change during revocation', async () => {
    const { signOutOfflineIdentity } = await import('./offline');
    const { AuthChangedError } = await import('./api');
    const qc = client();
    const revoke = vi.fn(async () => {
      state.generation += 1;
      throw new AuthChangedError('Credentials changed during logout.');
    });

    await expect(signOutOfflineIdentity(qc, revoke)).resolves.toBeNull();

    expect(revoke).toHaveBeenCalledTimes(1);
    expect(qc.clear).not.toHaveBeenCalled();
  });

  it('does not revoke a newer identity that activates before a no-identity sign-out', async () => {
    const { activateOfflineIdentity, currentOfflineScope, signOutOfflineIdentity } = await import('./offline');
    const activation = activateOfflineIdentity({ id: 8, username: 'bob', email: '', timezone: 'UTC' }, client());
    const revoke = vi.fn(async () => {});

    await expect(signOutOfflineIdentity(client(), revoke)).resolves.toBeNull();

    await activation;
    expect(currentOfflineScope()).toBe('https://old.example|id:8');
    expect(revoke).not.toHaveBeenCalled();
  });

  it('fences identity activation while a no-identity logout revocation is pending', async () => {
    const { activateOfflineIdentity, currentOfflineScope, signOutOfflineIdentity } = await import('./offline');
    let release!: () => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const revoke = vi.fn(async () => {
      markStarted();
      await new Promise<void>((resolve) => { release = resolve; });
      state.generation += 1;
      state.authToken = null;
    });
    const pending = signOutOfflineIdentity(client(), revoke);
    await started;
    const activation = activateOfflineIdentity({ id: 8, username: 'bob', email: '', timezone: 'UTC' }, client());
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();

    await expect(pending).resolves.toBe(true);
    await expect(activation).resolves.toBe(false);
    expect(currentOfflineScope()).toBeNull();
  });

  it('does not delete or revoke a newer identity that activates before a queued sign-out', async () => {
    const { activateOfflineIdentity, currentOfflineScope, signOutOfflineIdentity } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    state.beforeSetMeta = null;
    const bob = { id: 8, username: 'bob', email: '', timezone: 'UTC' };
    const activation = activateOfflineIdentity(bob, qc);
    const revoke = vi.fn(async () => {});
    const pending = signOutOfflineIdentity(qc, revoke);
    await Promise.resolve();
    state.outbox.push({ scope: 'https://old.example|id:8' });

    await expect(pending).resolves.toBeNull();

    await activation;
    expect(currentOfflineScope()).toBe('https://old.example|id:8');
    expect(state.meta).toContainEqual({ key: 'active_scope', value: 'https://old.example|id:8' });
    expect(state.outbox).toEqual([{ scope: 'https://old.example|id:8' }]);
    expect(revoke).not.toHaveBeenCalled();
  });

  it('captures the identity before waiting for reminder cancellation', async () => {
    let release!: () => void;
    const { activateOfflineIdentity, currentOfflineScope, signOutOfflineIdentity } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    const revoke = vi.fn(async () => {});
    const cancel = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));

    const pending = signOutOfflineIdentity(qc, revoke, cancel);
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
    await activateOfflineIdentity({ id: 8, username: 'bob', email: '', timezone: 'UTC' }, qc);
    release();

    await expect(pending).resolves.toBeNull();
    expect(currentOfflineScope()).toBe('https://old.example|id:8');
    expect(revoke).not.toHaveBeenCalled();
  });

  it('preserves the active identity when saved-token removal fails during sign-out', async () => {
    const { activateOfflineIdentity, currentOfflineScope, signOutOfflineIdentity } = await import('./offline');
    const { CredentialPersistenceError } = await import('./api');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    qc.clear.mockClear();
    state.outbox.push({ scope: 'https://old.example|id:7' });
    const revoke = vi.fn(async () => { throw new CredentialPersistenceError('storage unavailable'); });

    await expect(signOutOfflineIdentity(qc, revoke)).rejects.toMatchObject({ name: 'CredentialPersistenceError' });

    expect(currentOfflineScope()).toBe('https://old.example|id:7');
    expect(state.meta).toContainEqual({ key: 'active_scope', value: 'https://old.example|id:7' });
    expect(state.outbox).toHaveLength(1);
    expect(qc.clear).not.toHaveBeenCalled();
  });

  it('does not mask a credential persistence error when sign-out tombstone rollback also fails', async () => {
    const { activateOfflineIdentity, currentOfflineScope, signOutOfflineIdentity } = await import('./offline');
    const { CredentialPersistenceError } = await import('./api');
    const qc = client();
    const scope = 'https://old.example|id:7';
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    qc.clear.mockClear();
    state.outbox.push({ scope });
    state.queryCache.push({ key: `${scope}:tasks` });
    state.failDeleteMetaKey = 'signed_out_scope';
    const failure = new CredentialPersistenceError('storage unavailable');
    const revoke = vi.fn(async () => { throw failure; });

    await expect(signOutOfflineIdentity(qc, revoke)).rejects.toBe(failure);

    expect(currentOfflineScope()).toBe(scope);
    expect(state.meta).toContainEqual({ key: 'active_scope', value: scope });
    expect(state.meta).toContainEqual({ key: 'active_scope_auth', value: activeAuthBinding() });
    expect(state.meta).toContainEqual({ key: 'signed_out_scope', value: scope });
    expect(state.outbox).toEqual([{ scope }]);
    expect(state.queryCache).toEqual([{ key: `${scope}:tasks` }]);
    expect(qc.clear).not.toHaveBeenCalled();
  });

  it('preserves the active identity when a web session revocation fails', async () => {
    const { activateOfflineIdentity, currentOfflineScope, signOutOfflineIdentity } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    qc.clear.mockClear();
    state.outbox.push({ scope: 'https://old.example|id:7' });
    const failure = new Error('logout unavailable');
    const revoke = vi.fn(async () => { throw failure; });

    await expect(signOutOfflineIdentity(qc, revoke)).rejects.toBe(failure);

    expect(currentOfflineScope()).toBe('https://old.example|id:7');
    expect(state.meta).toContainEqual({ key: 'active_scope', value: 'https://old.example|id:7' });
    expect(state.meta.find((row) => row.key === 'signed_out_scope')).toBeUndefined();
    expect(state.outbox).toHaveLength(1);
    expect(qc.clear).not.toHaveBeenCalled();
  });

  it('preserves the active identity when reminder cancellation fails during sign-out', async () => {
    const { activateOfflineIdentity, currentOfflineScope, signOutOfflineIdentity } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    qc.clear.mockClear();
    state.outbox.push({ scope: 'https://old.example|id:7' });
    const failure = new Error('native cancellation unavailable');
    const revoke = vi.fn(async () => {});

    await expect(signOutOfflineIdentity(qc, revoke, async () => { throw failure; })).rejects.toBe(failure);

    expect(currentOfflineScope()).toBe('https://old.example|id:7');
    expect(state.meta).toContainEqual({ key: 'active_scope', value: 'https://old.example|id:7' });
    expect(state.outbox).toHaveLength(1);
    expect(qc.clear).not.toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();
  });

  it('keeps a signed-out identity non-restorable when active-marker deletion fails', async () => {
    const { activateOfflineIdentity, currentOfflineScope, signOutOfflineIdentity } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    state.failDeleteMetaKey = 'active_scope';
    const revoke = vi.fn(async () => {
      state.generation += 1;
      state.authToken = null;
    });

    await expect(signOutOfflineIdentity(qc, revoke)).resolves.toBe(false);

    expect(currentOfflineScope()).toBeNull();
    expect(state.meta).toContainEqual({ key: 'signed_out_scope', value: 'https://old.example|id:7' });
    vi.resetModules();
    const reloaded = await import('./offline');
    await expect(reloaded.loadOfflineScope()).resolves.toBeNull();
    expect(reloaded.currentOfflineScope()).toBeNull();
  });

  it('keeps a web identity non-restorable when logout cleanup loses both markers', async () => {
    const { activateOfflineIdentity, currentOfflineScope, signOutOfflineIdentity } = await import('./offline');
    const { setWebAccountId } = await import('./api');
    const qc = client();
    state.native = false;
    state.authToken = null;
    setWebAccountId(7);
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    const revoke = vi.fn(async () => {
      state.failSetMeta = true;
      state.failDeleteMeta = true;
      state.generation += 1;
    });

    await expect(signOutOfflineIdentity(qc, revoke)).resolves.toBe(false);

    expect(revoke).toHaveBeenCalledTimes(1);
    expect(currentOfflineScope()).toBeNull();
    expect(state.meta).toContainEqual({ key: 'active_scope', value: 'https://old.example|id:7' });
    expect(state.meta).toContainEqual({ key: 'signed_out_scope', value: 'https://old.example|id:7' });
    vi.resetModules();
    const reloaded = await import('./offline');
    await expect(reloaded.loadOfflineScope()).resolves.toBeNull();
    expect(reloaded.currentOfflineScope()).toBeNull();
  });

  it('does not delete local identity data when credentials change during revocation', async () => {
    const { activateOfflineIdentity, currentOfflineScope, signOutOfflineIdentity } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    qc.clear.mockClear();
    state.outbox.push({ scope: 'https://old.example|id:7' });
    const { AuthChangedError } = await import('./api');
    const revoke = vi.fn(async () => {
      state.generation += 1;
      throw new AuthChangedError('Credentials changed during logout.');
    });

    await expect(signOutOfflineIdentity(qc, revoke)).resolves.toBeNull();

    expect(currentOfflineScope()).toBe('https://old.example|id:7');
    expect(state.outbox).toHaveLength(1);
    expect(qc.clear).not.toHaveBeenCalled();
  });

  it('removes the active identity after the server session and saved token are cleared', async () => {
    const { activateOfflineIdentity, signOutOfflineIdentity } = await import('./offline');
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, client());
    state.events.length = 0;
    const revoke = vi.fn(async () => {
      state.events.push('revoke');
      state.generation += 1;
      state.authToken = null;
    });

    await expect(signOutOfflineIdentity(client(), revoke)).resolves.toBe(true);

    expect(state.events).toEqual([
      'revoke',
      'delete:active_scope',
      'delete:active_scope_auth',
      'delete:pending_identity_cleanup:https://old.example|id:7',
    ]);
    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it('reports residual marker cleanup after the session and saved token are cleared', async () => {
    const { activateOfflineIdentity, currentOfflineScope, signOutOfflineIdentity } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    state.failDeleteMeta = true;
    const revoke = vi.fn(async () => {
      state.generation += 1;
      state.authToken = null;
    });

    await expect(signOutOfflineIdentity(qc, revoke)).resolves.toBe(false);

    expect(revoke).toHaveBeenCalledTimes(1);
    expect(currentOfflineScope()).toBeNull();
    expect(state.meta).toContainEqual({ key: 'signed_out_scope', value: 'https://old.example|id:7' });
    expect(state.meta).toContainEqual({ key: 'active_scope', value: 'https://old.example|id:7' });
  });

  it('preserves the active identity and session when logout intent cannot be persisted', async () => {
    const { activateOfflineIdentity, currentOfflineScope, signOutOfflineIdentity } = await import('./offline');
    const qc = client();
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, qc);
    state.failSetMeta = true;
    const revoke = vi.fn(async () => {
      state.generation += 1;
      state.authToken = null;
    });

    await expect(signOutOfflineIdentity(qc, revoke)).rejects.toThrow('storage unavailable');

    expect(revoke).not.toHaveBeenCalled();
    expect(currentOfflineScope()).toBe('https://old.example|id:7');
    expect(state.meta.find((row) => row.key === 'signed_out_scope')).toBeUndefined();
    expect(state.meta).toContainEqual({ key: 'active_scope', value: 'https://old.example|id:7' });
    expect(state.meta).toContainEqual({ key: 'active_scope_auth', value: activeAuthBinding() });
  });

  it('revokes the session and reports residual data after marker removal succeeds', async () => {
    const { activateOfflineIdentity, signOutOfflineIdentity } = await import('./offline');
    await activateOfflineIdentity({ id: 7, username: 'alice', email: '', timezone: 'UTC' }, client());
    state.outbox.push({ scope: 'https://old.example|id:7' });
    state.failScopedDelete = true;
    state.events.length = 0;
    const revoke = vi.fn(async () => {
      state.events.push('revoke');
      state.generation += 1;
      state.authToken = null;
    });

    await expect(signOutOfflineIdentity(client(), revoke)).resolves.toBe(false);

    expect(state.events).toEqual(['revoke', 'delete:active_scope', 'delete:active_scope_auth']);
    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it('deletes only the active identity on explicit local sign-out', async () => {
    const { activateOfflineIdentity, currentOfflineScope, deleteOfflineIdentity } = await import('./offline');
    const qc = client();
    const alice = { id: 7, username: 'alice', email: '', timezone: 'UTC' };
    await activateOfflineIdentity(alice, qc);
    const aliceScope = currentOfflineScope()!;
    state.outbox.push({ scope: aliceScope }, { scope: 'https://old.example|id:8' });
    state.queryCache.push({ key: `${aliceScope}:tasks-cache` }, { key: 'https://old.example|id:8:tasks-cache' });
    state.meta.push({ key: `${aliceScope}:last_seen_seq`, value: '4' }, { key: 'https://old.example|id:8:last_seen_seq', value: '9' });

    await expect(deleteOfflineIdentity(qc)).resolves.toBe(true);

    expect(currentOfflineScope()).toBeNull();
    expect(state.outbox).toEqual([{ scope: 'https://old.example|id:8' }]);
    expect(state.queryCache).toEqual([{ key: 'https://old.example|id:8:tasks-cache' }]);
    expect(state.meta).toEqual([{ key: 'https://old.example|id:8:last_seen_seq', value: '9' }]);
  });
});
