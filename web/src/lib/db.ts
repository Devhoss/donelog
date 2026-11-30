import Dexie, { type Table } from 'dexie';

export const ACTIVE_SCOPE_KEY = 'active_scope';
export const ACTIVE_AUTH_KEY = 'active_scope_auth';
export const SIGNED_OUT_SCOPE_KEY = 'signed_out_scope';
export const PENDING_CLEANUP_PREFIX = 'pending_identity_cleanup:';

export type OutboxOp =
  | { type: 'create-task'; input: Record<string, unknown> }
  | { type: 'transition'; action: 'complete' | 'abandon' | 'defer' | 'reopen' | 'skip'; taskId: number; payload: Record<string, unknown> }
  | { type: 'patch'; taskId: number; payload: Record<string, unknown> }
  | { type: 'reminder-ack'; taskId: number; remindAt: string; clientOpId: string };

export interface OutboxEntry {
  id?: number;
  scope: string;
  client_op_id: string;
  op: OutboxOp;
  created_at: string;
}

export type LegacyOutboxEntry = Omit<OutboxEntry, 'scope'>;

export interface LegacyOutboxSummary {
  id: number;
  type: OutboxOp['type'];
}

export class DonelogDB extends Dexie {
  outbox!: Table<OutboxEntry, number>;
  legacyOutbox!: Table<LegacyOutboxEntry, number>;
  meta!: Table<{ key: string; value: string }, string>;
  queryCache!: Table<{ key: string; state: string; updated_at: string }, string>;

  constructor() {
    super('donelog');
    this.version(1).stores({
      outbox: '++id, client_op_id, created_at',
      meta: 'key',
      queryCache: 'key',
    });
    this.version(2).stores({
      outbox: '++id, scope, client_op_id, created_at',
      meta: 'key',
      queryCache: 'key',
    });
    this.version(3).stores({
      outbox: '++id, scope, client_op_id, created_at',
      legacyOutbox: '++id, client_op_id, created_at',
      meta: 'key',
      queryCache: 'key',
    }).upgrade(async (transaction) => {
      const outbox = transaction.table<OutboxEntry, number>('outbox');
      const legacy = (await outbox.toArray()).filter((entry) => typeof entry.scope !== 'string' || entry.scope.length === 0);
      if (!legacy.length) return;
      await transaction.table<LegacyOutboxEntry, number>('legacyOutbox').bulkAdd(legacy.map((entry) => ({
        id: entry.id,
        client_op_id: entry.client_op_id,
        op: entry.op,
        created_at: entry.created_at,
      })));
      await outbox.bulkDelete(legacy.map((entry) => entry.id!));
    });
  }
}

export const db = new DonelogDB();

export function scopedKey(scope: string, key: string): string {
  return `${scope}:${key}`;
}

export async function enqueueOutbox(op: OutboxOp, clientOpId: string, scope: string): Promise<number> {
  return db.outbox.add({ scope, client_op_id: clientOpId, op, created_at: new Date().toISOString() });
}

export async function listOutbox(scope: string): Promise<OutboxEntry[]> {
  return db.outbox.where('scope').equals(scope).sortBy('created_at');
}

export async function removeOutbox(id: number, scope: string): Promise<void> {
  await db.transaction('rw', db.outbox, async () => {
    const entry = await db.outbox.get(id);
    if (entry?.scope === scope) await db.outbox.delete(id);
  });
}

export async function outboxCount(scope: string | null): Promise<number> {
  if (!scope) return 0;
  return db.outbox.where('scope').equals(scope).count();
}

export async function listLegacyOutbox(): Promise<LegacyOutboxSummary[]> {
  const entries = await db.legacyOutbox.toCollection().sortBy('created_at');
  return entries.map((entry) => ({ id: entry.id!, type: entry.op.type }));
}

export async function legacyOutboxCount(): Promise<number> {
  return db.legacyOutbox.count();
}

function selectedLegacyIds(ids: readonly number[]): Set<number> {
  const selected = new Set(ids);
  if ([...selected].some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new Error('Legacy outbox ids must be positive safe integers.');
  }
  return selected;
}

export function accountIdFromScope(scope: string): number | null {
  const match = /^(.*)\|id:([1-9]\d*)$/.exec(scope);
  if (!match) return null;
  const accountId = Number(match[2]);
  return Number.isSafeInteger(accountId) ? accountId : null;
}

// Legacy rows carry no ownership proof; recovery requires a verified account and an explicit user selection.
export async function recoverLegacyOutbox(scope: string, ids: readonly number[]): Promise<number> {
  if (accountIdFromScope(scope) === null) throw new Error('A verified account scope is required.');
  const selected = selectedLegacyIds(ids);
  if (!selected.size) return 0;
  return db.transaction('rw', db.outbox, db.legacyOutbox, async () => {
    const entries = (await db.legacyOutbox.toArray()).filter((entry) => selected.has(entry.id!));
    if (!entries.length) return 0;
    await db.outbox.bulkAdd(entries.map((entry) => ({ ...entry, scope })));
    await db.legacyOutbox.bulkDelete(entries.map((entry) => entry.id!));
    return entries.length;
  });
}

export async function discardLegacyOutbox(ids: readonly number[]): Promise<number> {
  const selected = selectedLegacyIds(ids);
  if (!selected.size) return 0;
  return db.transaction('rw', db.legacyOutbox, async () => {
    const entries = (await db.legacyOutbox.toArray()).filter((entry) => selected.has(entry.id!));
    if (!entries.length) return 0;
    await db.legacyOutbox.bulkDelete(entries.map((entry) => entry.id!));
    return entries.length;
  });
}

export async function getMeta(key: string): Promise<string | undefined> {
  const row = await db.meta.get(key);
  return row?.value;
}

export async function setMeta(key: string, value: string): Promise<void> {
  await db.meta.put({ key, value });
}

export async function deleteMeta(key: string): Promise<void> {
  await db.meta.delete(key);
}

export async function getLastSeq(scope: string): Promise<number> {
  const v = await getMeta(scopedKey(scope, 'last_seen_seq'));
  const n = v ? parseInt(v, 10) : 0;
  return Number.isFinite(n) ? n : 0;
}

export async function setLastSeq(seq: number, scope: string): Promise<void> {
  await setMeta(scopedKey(scope, 'last_seen_seq'), String(seq));
}
