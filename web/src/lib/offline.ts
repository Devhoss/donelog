import type { QueryClient } from '@tanstack/react-query';
import { ApiError, AuthChangedError, CredentialPersistenceError, captureAuth, getApiBase, setWebAccountId } from './api';
import type { User } from './auth';
import { ACTIVE_AUTH_KEY, ACTIVE_SCOPE_KEY, PENDING_CLEANUP_PREFIX, SIGNED_OUT_SCOPE_KEY, db, deleteMeta, enqueueOutbox, getMeta, setMeta, type OutboxOp } from './db';

let activeScope: string | null = null;
let identityWrites: Promise<unknown> = Promise.resolve();
let identityChannel: BroadcastChannel | null = null;

function offlineIdentityChannel(): BroadcastChannel | null {
  if (captureAuth().native || typeof BroadcastChannel === 'undefined') return null;
  if (!identityChannel) {
    try {
      identityChannel = new BroadcastChannel('donelog-web-identity');
    } catch {
      return null;
    }
  }
  return identityChannel;
}

function publishIdentityChange(type: 'activated' | 'deactivated', scope: string): void {
  try {
    offlineIdentityChannel()?.postMessage({ type, scope });
  } catch {
    // Server-side account binding still fails closed when tab messaging is unavailable.
  }
}

export function subscribeToOfflineIdentityChanges(listener: (scope: string) => void): () => void {
  const channel = offlineIdentityChannel();
  if (!channel) return () => {};
  const onMessage = (event: MessageEvent) => {
    const data = event.data as { type?: unknown; scope?: unknown } | null;
    if ((data?.type !== 'activated' && data?.type !== 'deactivated') || typeof data.scope !== 'string' || !activeScope) return;
    if (data.type === 'activated' && data.scope === activeScope) return;
    if (data.type === 'deactivated' && data.scope !== activeScope) return;
    listener(data.scope);
  };
  channel.addEventListener('message', onMessage);
  return () => channel.removeEventListener('message', onMessage);
}

export function invalidateOfflineIdentity(client: QueryClient): void {
  client.clear();
  activeScope = null;
  setWebAccountId(null);
}

function queueIdentityWrite<T>(operation: () => Promise<T>): Promise<T> {
  const result = identityWrites.then(operation, operation);
  identityWrites = result.catch(() => {});
  return result;
}

function identityAuthCurrent(auth: ReturnType<typeof captureAuth>, origin: string): boolean {
  const current = captureAuth();
  return current.generation === auth.generation
    && current.token === auth.token
    && (auth.native || current.webAccountId === auth.webAccountId)
    && getApiBase().replace(/\/+$/, '') === origin;
}

async function activeAuthBinding(auth: ReturnType<typeof captureAuth>, origin: string): Promise<string> {
  if (auth.native && !auth.token) throw new Error('A saved native credential is required for offline access.');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${origin}\0${auth.token ?? ''}`));
  if (!identityAuthCurrent(auth, origin)) throw new AuthChangedError('Credentials changed during offline identity activation.');
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function clearScopeMarkers(): Promise<void> {
  await Promise.all([deleteMeta(ACTIVE_SCOPE_KEY), deleteMeta(ACTIVE_AUTH_KEY)]);
}

export function currentOfflineScope(): string | null {
  return activeScope;
}

export interface OfflineIdentitySnapshot {
  scope: string;
  generation: number;
}

export function captureOfflineIdentity(): OfflineIdentitySnapshot | null {
  if (!activeScope) return null;
  return { scope: activeScope, generation: captureAuth().generation };
}

export function isCurrentOfflineIdentity(snapshot: OfflineIdentitySnapshot | null): boolean {
  return snapshot !== null && activeScope === snapshot.scope && captureAuth().generation === snapshot.generation;
}

export type OfflineIdentityActionResult<T> =
  | { kind: 'success'; value: T }
  | { kind: 'error'; error: unknown }
  | { kind: 'stale' };

export async function runOfflineIdentityAction<T>(action: () => Promise<T>): Promise<OfflineIdentityActionResult<T>> {
  const identity = captureOfflineIdentity();
  if (!identity) return { kind: 'stale' };
  try {
    const value = await action();
    return isCurrentOfflineIdentity(identity) ? { kind: 'success', value } : { kind: 'stale' };
  } catch (error) {
    return isCurrentOfflineIdentity(identity) ? { kind: 'error', error } : { kind: 'stale' };
  }
}

export function offlineScope(user: User): string {
  if (!Number.isSafeInteger(user.id) || (user.id ?? 0) <= 0) throw new Error('A stable numeric account id is required.');
  const origin = getApiBase().replace(/\/+$/, '');
  return `${origin}|id:${user.id}`;
}

export async function loadOfflineScope(): Promise<string | null> {
  return queueIdentityWrite(async () => {
    const auth = captureAuth();
    const origin = getApiBase().replace(/\/+$/, '');
    const stored = (await getMeta(ACTIVE_SCOPE_KEY)) ?? null;
    const signedOut = (await getMeta(SIGNED_OUT_SCOPE_KEY)) ?? null;
    const prefix = `${origin}|`;
    const account = stored?.startsWith(prefix) ? stored.slice(prefix.length) : '';
    // A native tombstone is authoritative only after the saved credential is
    // gone. If token removal and marker rollback both failed, recover the same
    // scope provisionally; its auth binding and server checks still fence it.
    const recoverableNativeSignOut = auth.native && Boolean(auth.token) && stored !== null && signedOut === stored;
    let valid = /^id:[1-9]\d*$/.test(account) && Number.isSafeInteger(Number(account.slice(3))) && (signedOut !== stored || recoverableNativeSignOut);
    if (valid && auth.native) {
      const binding = await getMeta(ACTIVE_AUTH_KEY);
      valid = Boolean(auth.token) && Boolean(binding) && binding === await activeAuthBinding(auth, origin);
    } else if (valid) {
      valid = auth.webAccountId !== null && Number(account.slice(3)) === auth.webAccountId;
    }
    if (!identityAuthCurrent(auth, origin)) {
      activeScope = null;
      return null;
    }
    activeScope = valid ? stored : null;
    if (stored && !valid) await clearScopeMarkers().catch(() => {});
    return activeScope;
  });
}

export function enqueueOfflineOp(op: OutboxOp, clientOpId: string): Promise<number> {
  const scope = activeScope;
  if (!scope) return Promise.reject(new Error('No active offline identity.'));
  return enqueueOutbox(op, clientOpId, scope);
}

export function activateOfflineIdentity(user: User, client: QueryClient): Promise<boolean> {
  const auth = captureAuth();
  const origin = getApiBase().replace(/\/+$/, '');
  const next = offlineScope(user);
  return queueIdentityWrite(async () => {
    if (!identityAuthCurrent(auth, origin)) return false;
    if (!auth.native && auth.webAccountId !== user.id) return false;
    if (!await deletePendingCleanups()) throw new Error('Pending offline data cleanup could not be completed.');
    if (!identityAuthCurrent(auth, origin)) return false;
    const previous = activeScope;
    if (previous !== next) client.clear();
    activeScope = null;
    try {
      const binding = await activeAuthBinding(auth, origin);
      await deleteMeta(SIGNED_OUT_SCOPE_KEY);
      if (!identityAuthCurrent(auth, origin)) throw new AuthChangedError('Credentials changed during offline identity activation.');
      if (auth.native) await setMeta(ACTIVE_AUTH_KEY, binding);
      if (!identityAuthCurrent(auth, origin)) throw new AuthChangedError('Credentials changed during offline identity activation.');
      await setMeta(ACTIVE_SCOPE_KEY, next);
      if (!identityAuthCurrent(auth, origin)) throw new AuthChangedError('Credentials changed during offline identity activation.');
      activeScope = next;
      if (!auth.native) publishIdentityChange('activated', next);
      return previous !== next;
    } catch (error) {
      activeScope = null;
      await clearScopeMarkers().catch(() => {});
      if (!identityAuthCurrent(auth, origin)) return false;
      throw error;
    }
  });
}

export function deactivateOfflineIdentity(client: QueryClient): Promise<void> {
  return queueIdentityWrite(async () => {
    const scope = activeScope;
    client.clear();
    activeScope = null;
    setWebAccountId(null);
    if (scope) publishIdentityChange('deactivated', scope);
    if (scope) await setMeta(SIGNED_OUT_SCOPE_KEY, scope);
    await clearScopeMarkers();
  });
}

function pendingCleanupKey(scope: string): string {
  return `${PENDING_CLEANUP_PREFIX}${scope}`;
}

async function deleteScopedData(scope: string): Promise<boolean> {
  try {
    await db.transaction('rw', db.outbox, db.queryCache, db.meta, async () => {
      await db.outbox.where('scope').equals(scope).delete();
      await db.queryCache.where('key').startsWith(`${scope}:`).delete();
      await db.meta.where('key').startsWith(`${scope}:`).delete();
    });
    return true;
  } catch {
    return false;
  }
}

async function deletePendingCleanups(): Promise<boolean> {
  let pending: Array<{ key: string; value: string }>;
  try {
    pending = await db.meta.where('key').startsWith(PENDING_CLEANUP_PREFIX).toArray();
  } catch {
    return false;
  }
  for (const row of pending) {
    if (!await deleteScopedData(row.value)) return false;
    try {
      await deleteMeta(row.key);
    } catch {
      return false;
    }
  }
  return true;
}

async function deleteActiveIdentity(client: QueryClient, signedOut = false): Promise<boolean> {
  const scope = activeScope;
  let removed = true;
  if (scope) {
    try {
      await setMeta(pendingCleanupKey(scope), scope);
    } catch (error) {
      if (!signedOut) throw error;
      removed = false;
    }
  }
  client.clear();
  if (signedOut) {
    activeScope = null;
    if (scope) {
      try {
        await setMeta(SIGNED_OUT_SCOPE_KEY, scope);
      } catch {
        removed = false;
      }
    }
  }
  try {
    await deleteMeta(ACTIVE_SCOPE_KEY);
  } catch (error) {
    if (!signedOut) throw error;
    removed = false;
  }
  activeScope = null;
  if (scope) publishIdentityChange('deactivated', scope);
  try {
    await deleteMeta(ACTIVE_AUTH_KEY);
  } catch {
    removed = false;
  }
  if (!scope) return removed;
  if (!await deleteScopedData(scope)) return false;
  try {
    await deleteMeta(pendingCleanupKey(scope));
  } catch {
    return false;
  }
  return removed;
}

export class SignOutRevocationError extends Error {
  constructor(readonly localDataCleared: boolean, cause: unknown) {
    super('The server session could not be revoked.', { cause });
    this.name = 'SignOutRevocationError';
  }
}

function isLoggedOutAuthCurrent(auth: ReturnType<typeof captureAuth>, origin: string): boolean {
  const current = captureAuth();
  return current.generation === auth.generation + 1
    && current.token === null
    && getApiBase().replace(/\/+$/, '') === origin;
}

function isLoggedOutIdentityCurrent(identity: OfflineIdentitySnapshot): boolean {
  const auth = captureAuth();
  const separator = identity.scope.indexOf('|id:');
  const origin = separator >= 0 ? identity.scope.slice(0, separator) : '';
  return activeScope === identity.scope
    && isLoggedOutAuthCurrent({ ...auth, generation: identity.generation }, origin);
}

export async function signOutOfflineIdentity(
  client: QueryClient,
  revokeSession: () => Promise<unknown>,
  cancelReminders?: (identity: OfflineIdentitySnapshot) => Promise<void>,
): Promise<boolean | null> {
  const auth = captureAuth();
  const origin = getApiBase().replace(/\/+$/, '');
  const identity = captureOfflineIdentity();
  if (!identity) {
    return queueIdentityWrite(async () => {
      if (!identityAuthCurrent(auth, origin) || activeScope !== null) return null;
      let revocationFailed = false;
      let revocationError: unknown;
      try {
        await revokeSession();
      } catch (error) {
        if (error instanceof AuthChangedError) return null;
        if (error instanceof CredentialPersistenceError) throw error;
        if (!isLoggedOutAuthCurrent(auth, origin)) throw error;
        revocationFailed = !(error instanceof ApiError && error.status === 401);
        revocationError = error;
      }
      if (!isLoggedOutAuthCurrent(auth, origin) || activeScope !== null) return null;
      const cleared = await deleteActiveIdentity(client, true) ? await deletePendingCleanups() : false;
      if (revocationFailed) throw new SignOutRevocationError(cleared, revocationError);
      return cleared;
    });
  }
  try {
    await cancelReminders?.(identity);
  } catch (error) {
    if (!isCurrentOfflineIdentity(identity)) return null;
    throw error;
  }
  return queueIdentityWrite(async () => {
    if (!isCurrentOfflineIdentity(identity)) return null;
    await setMeta(SIGNED_OUT_SCOPE_KEY, identity.scope);
    let revocationFailed = false;
    let revocationError: unknown;
    try {
      await revokeSession();
    } catch (error) {
      if (error instanceof AuthChangedError || error instanceof CredentialPersistenceError || !isLoggedOutIdentityCurrent(identity)) {
        try {
          await deleteMeta(SIGNED_OUT_SCOPE_KEY);
        } catch (rollbackError) {
          // Token removal is the primary failure. A leftover tombstone is
          // recoverable at startup only for the same still-saved native credential.
          if (error instanceof CredentialPersistenceError) throw error;
          throw rollbackError;
        }
        if (error instanceof AuthChangedError) return null;
        throw error;
      }
      revocationFailed = !(error instanceof ApiError && error.status === 401);
      revocationError = error;
    }
    if (!isLoggedOutIdentityCurrent(identity)) return null;
    const cleared = await deleteActiveIdentity(client, true) ? await deletePendingCleanups() : false;
    if (revocationFailed) throw new SignOutRevocationError(cleared, revocationError);
    return cleared;
  });
}

export function deleteOfflineIdentity(client: QueryClient, expected: OfflineIdentitySnapshot | null = captureOfflineIdentity()): Promise<boolean | null> {
  return queueIdentityWrite(async () => {
    if (!expected || !isCurrentOfflineIdentity(expected)) return null;
    return deleteActiveIdentity(client);
  });
}
