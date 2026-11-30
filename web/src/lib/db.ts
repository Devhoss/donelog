import Dexie, { type Table } from 'dexie';

export type OutboxOp =
  | { type: 'create-task'; input: Record<string, unknown> }
  | { type: 'transition'; action: 'complete' | 'abandon' | 'defer' | 'reopen' | 'skip'; taskId: number; payload: Record<string, unknown> }
  | { type: 'patch'; taskId: number; payload: Record<string, unknown> };

export interface OutboxEntry {
  id?: number;
  client_op_id: string;
  op: OutboxOp;
  created_at: string;
}

export class DonelogDB extends Dexie {
  outbox!: Table<OutboxEntry, number>;
  meta!: Table<{ key: string; value: string }, string>;
  queryCache!: Table<{ key: string; state: string; updated_at: string }, string>;

  constructor() {
    super('donelog');
    this.version(1).stores({
      outbox: '++id, client_op_id, created_at',
      meta: 'key',
      queryCache: 'key',
    });
  }
}

export const db = new DonelogDB();

export async function enqueueOutbox(op: OutboxOp, clientOpId: string): Promise<number> {
  return db.outbox.add({ client_op_id: clientOpId, op, created_at: new Date().toISOString() });
}

export async function listOutbox(): Promise<OutboxEntry[]> {
  return db.outbox.toCollection().sortBy('created_at');
}

export async function removeOutbox(id: number): Promise<void> {
  await db.outbox.delete(id);
}

export async function outboxCount(): Promise<number> {
  return db.outbox.count();
}

export async function getMeta(key: string): Promise<string | undefined> {
  const row = await db.meta.get(key);
  return row?.value;
}

export async function setMeta(key: string, value: string): Promise<void> {
  await db.meta.put({ key, value });
}

export async function getLastSeq(): Promise<number> {
  const v = await getMeta('last_seen_seq');
  const n = v ? parseInt(v, 10) : 0;
  return Number.isFinite(n) ? n : 0;
}

export async function setLastSeq(seq: number): Promise<void> {
  await setMeta('last_seen_seq', String(seq));
}
