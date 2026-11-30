import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => {
  type TableName = 'outbox' | 'legacyOutbox' | 'meta' | 'queryCache';
  type Row = Record<string, any>;
  type Upgrade = (transaction: { table: (name: string) => InstanceType<typeof Table> }) => Promise<void>;
  type Version = { version: number; schema: Record<string, string>; upgrade?: Upgrade };

  const rows: Record<TableName, Row[]> = { outbox: [], legacyOutbox: [], meta: [], queryCache: [] };
  const nextIds: Record<TableName, number> = { outbox: 1, legacyOutbox: 1, meta: 1, queryCache: 1 };
  const versions = new Map<number, Version>();
  let installedVersion = 0;
  let version = 0;
  let schema: Record<string, string> = {};
  let transactionDepth = 0;

  const snapshot = () => ({
    rows: Object.fromEntries(Object.entries(rows).map(([name, entries]) => [name, entries.map((row) => ({ ...row }))])) as Record<TableName, Row[]>,
    nextIds: { ...nextIds },
    installedVersion,
    version,
    schema: { ...schema },
  });
  const restore = (value: ReturnType<typeof snapshot>) => {
    for (const name of Object.keys(rows) as TableName[]) rows[name] = value.rows[name];
    Object.assign(nextIds, value.nextIds);
    installedVersion = value.installedVersion;
    version = value.version;
    schema = value.schema;
  };

  class Table {
    constructor(private name: TableName, private readyFor: () => Promise<void> = async () => {}) {}

    private async ready() {
      if (transactionDepth === 0) await this.readyFor();
    }

    private async matching(field: string, value: unknown, prefix = false): Promise<Row[]> {
      await this.ready();
      return rows[this.name].filter((row) => prefix ? String(row[field]).startsWith(String(value)) : row[field] === value);
    }

    async add(row: Row) {
      await this.ready();
      const next = { ...row };
      if (this.name === 'outbox' || this.name === 'legacyOutbox') {
        next.id ??= nextIds[this.name]++;
        if (rows[this.name].some((existing) => existing.id === next.id)) throw new Error('ConstraintError');
        nextIds[this.name] = Math.max(nextIds[this.name], next.id + 1);
      }
      rows[this.name].push(next);
      return next.id;
    }

    async put(row: Row) {
      await this.ready();
      const key = this.name === 'outbox' || this.name === 'legacyOutbox' ? row.id : row.key;
      const index = rows[this.name].findIndex((existing) => (this.name === 'outbox' || this.name === 'legacyOutbox' ? existing.id : existing.key) === key);
      if (index >= 0) rows[this.name][index] = { ...row };
      else return this.add(row);
    }

    async get(key: string | number) {
      await this.ready();
      return rows[this.name].find((row) => (this.name === 'outbox' || this.name === 'legacyOutbox' ? row.id : row.key) === key);
    }

    async delete(key: string | number) {
      await this.ready();
      rows[this.name] = rows[this.name].filter((row) => (this.name === 'outbox' || this.name === 'legacyOutbox' ? row.id : row.key) !== key);
    }

    async clear() {
      await this.ready();
      rows[this.name] = [];
    }

    async count() {
      await this.ready();
      return rows[this.name].length;
    }

    async toArray() {
      await this.ready();
      return rows[this.name].map((row) => ({ ...row }));
    }

    async bulkAdd(entries: Row[]) {
      const ids: number[] = [];
      for (const entry of entries) ids.push(await this.add(entry));
      return ids;
    }

    async bulkDelete(keys: Array<string | number>) {
      await this.ready();
      const selected = new Set(keys);
      const before = rows[this.name].length;
      rows[this.name] = rows[this.name].filter((row) => !selected.has(this.name === 'outbox' || this.name === 'legacyOutbox' ? row.id : row.key));
      return before - rows[this.name].length;
    }

    toCollection() {
      const table = this;
      return {
        sortBy: async (key: string) => (await table.toArray()).sort((a, b) => String(a[key]).localeCompare(String(b[key]))),
      };
    }

    where(field: string) {
      const table = this;
      const collection = (value: unknown, prefix = false) => ({
        delete: async () => {
          const found = await table.matching(field, value, prefix);
          rows[table.name] = rows[table.name].filter((row) => !found.includes(row));
        },
        count: async () => (await table.matching(field, value, prefix)).length,
        sortBy: async (key: string) => (await table.matching(field, value, prefix)).sort((a, b) => String(a[key]).localeCompare(String(b[key]))),
        toArray: async () => (await table.matching(field, value, prefix)).map((row) => ({ ...row })),
      });
      return {
        equals: (value: unknown) => collection(value),
        startsWith: (value: unknown) => collection(value, true),
      };
    }
  }

  return {
    rows,
    Table,
    snapshot,
    restore,
    reset: () => {
      for (const name of Object.keys(rows) as TableName[]) {
        rows[name] = [];
        nextIds[name] = 1;
      }
      installedVersion = Math.max(0, ...versions.keys());
      version = installedVersion;
      schema = versions.get(installedVersion)?.schema ?? {};
      transactionDepth = 0;
    },
    beginTransaction: () => { transactionDepth += 1; },
    endTransaction: () => { transactionDepth -= 1; },
    createTables: (definition: Record<string, string>) => {
      for (const name of Object.keys(definition) as TableName[]) rows[name] ??= [];
    },
    registerVersion: (definition: Version) => versions.set(definition.version, definition),
    setUpgrade: (number: number, upgrade: Upgrade) => {
      const definition = versions.get(number);
      if (definition) definition.upgrade = upgrade;
    },
    pendingVersions: () => [...versions.values()].filter((definition) => definition.version > installedVersion).sort((a, b) => a.version - b.version),
    latestVersion: () => Math.max(0, ...versions.keys()),
    get installedVersion() { return installedVersion; },
    set installedVersion(value: number) { installedVersion = value; },
    get version() { return version; },
    set version(value: number) { version = value; },
    get schema() { return schema; },
    set schema(value: Record<string, string>) { schema = value; },
  };
});

vi.mock('dexie', () => ({
  default: class {
    outbox!: InstanceType<typeof state.Table> | undefined;
    legacyOutbox!: InstanceType<typeof state.Table> | undefined;
    meta!: InstanceType<typeof state.Table> | undefined;
    queryCache!: InstanceType<typeof state.Table> | undefined;
    private opened = false;
    private opening: Promise<void> | null = null;

    constructor(_name: string) {
      const ready = () => this.ensureOpen();
      this.outbox = new state.Table('outbox', ready);
      this.legacyOutbox = new state.Table('legacyOutbox', ready);
      this.meta = new state.Table('meta', ready);
      this.queryCache = new state.Table('queryCache', ready);
    }

    version(number: number) {
      const database = this;
      return {
        stores: (definition: Record<string, string>) => {
          state.registerVersion({ version: number, schema: definition });
          const ready = () => database.ensureOpen();
          database.outbox = definition.outbox ? new state.Table('outbox', ready) : undefined;
          database.legacyOutbox = definition.legacyOutbox ? new state.Table('legacyOutbox', ready) : undefined;
          database.meta = definition.meta ? new state.Table('meta', ready) : undefined;
          database.queryCache = definition.queryCache ? new state.Table('queryCache', ready) : undefined;
          return database.version(number);
        },
        upgrade: (upgrade: (transaction: { table: (name: string) => InstanceType<typeof state.Table> }) => Promise<void>) => state.setUpgrade(number, upgrade),
      };
    }

    async open() {
      await this.ensureOpen();
    }

    private ensureOpen(): Promise<void> {
      if (this.opened) return Promise.resolve();
      if (this.opening) return this.opening;
      this.opening = (async () => {
        for (const definition of state.pendingVersions()) {
          const before = state.snapshot();
          state.beginTransaction();
          try {
            state.createTables(definition.schema);
            state.schema = definition.schema;
            state.version = definition.version;
            await definition.upgrade?.({ table: (name) => new state.Table(name as 'outbox' | 'legacyOutbox' | 'meta' | 'queryCache') });
            state.installedVersion = definition.version;
          } catch (error) {
            state.restore(before);
            throw error;
          } finally {
            state.endTransaction();
          }
        }
        this.opened = true;
      })();
      return this.opening.finally(() => { this.opening = null; });
    }

    async transaction(_mode: string, ...args: unknown[]) {
      const operation = args[args.length - 1] as (transaction: { table: (name: string) => InstanceType<typeof state.Table> }) => Promise<unknown>;
      const before = state.snapshot();
      state.beginTransaction();
      try {
        return await operation({ table: (name) => new state.Table(name as 'outbox' | 'legacyOutbox' | 'meta' | 'queryCache') });
      } catch (error) {
        state.restore(before);
        throw error;
      } finally {
        state.endTransaction();
      }
    }
  },
}));

import {
  DonelogDB,
  discardLegacyOutbox,
  enqueueOutbox,
  getLastSeq,
  legacyOutboxCount,
  listLegacyOutbox,
  listOutbox,
  outboxCount,
  recoverLegacyOutbox,
  removeOutbox,
  scopedKey,
  setLastSeq,
} from './db';

const SCOPE = 'https://server.example|id:7';

function queued(id: number, title: string) {
  return {
    id,
    client_op_id: `op-${id}`,
    op: { type: 'patch', taskId: id + 10, payload: { title } },
    created_at: `2026-01-0${id}T00:00:00.000Z`,
  };
}

async function upgrade(from: 1 | 2) {
  state.installedVersion = from;
  const upgraded = new DonelogDB();
  await upgraded.open();
  return upgraded;
}

beforeEach(() => {
  state.reset();
});

describe('legacy outbox upgrade', () => {
  it.each([1, 2] as const)('quarantines unscoped v%s rows without adopting the active account', async (from) => {
    const legacy = queued(1, 'Legacy work');
    const scoped = { ...queued(2, 'Scoped work'), scope: SCOPE };
    state.rows.outbox.push(legacy);
    if (from === 2) state.rows.outbox.push(scoped);
    state.rows.meta.push({ key: 'active_scope', value: SCOPE }, { key: 'active_scope_auth', value: 'saved-binding' });

    const upgraded = await upgrade(from);

    expect(await upgraded.outbox.toArray()).toEqual(from === 2 ? [scoped] : []);
    expect(upgraded.legacyOutbox).toBeDefined();
    expect(await upgraded.legacyOutbox.toArray()).toEqual([legacy]);
    expect(await upgraded.outbox.where('scope').equals(SCOPE).toArray()).toEqual(from === 2 ? [scoped] : []);
    expect(await upgraded.meta.toArray()).toEqual([
      { key: 'active_scope', value: SCOPE },
      { key: 'active_scope_auth', value: 'saved-binding' },
    ]);
  });

  it('keeps quarantined work out of active replay and returns content-free summaries', async () => {
    state.rows.legacyOutbox.push(queued(1, 'Legacy work'));

    await expect(listOutbox(SCOPE)).resolves.toEqual([]);
    await expect(outboxCount(SCOPE)).resolves.toBe(0);
    const summaries = await listLegacyOutbox();
    expect(summaries).toEqual([{ id: 1, type: 'patch' }]);
    expect(JSON.stringify(summaries)).not.toContain('Legacy work');
    expect(JSON.stringify(summaries)).not.toContain('taskId');
    expect(JSON.stringify(summaries)).not.toContain('client_op_id');
    await expect(legacyOutboxCount()).resolves.toBe(1);
  });

  it('recovers only selected rows into an explicit verified account scope', async () => {
    state.rows.legacyOutbox.push(queued(1, 'Keep quarantined'), queued(2, 'Recover'));
    state.rows.outbox.push({ ...queued(3, 'Already scoped'), scope: SCOPE });

    await expect(recoverLegacyOutbox(SCOPE, [2])).resolves.toBe(1);

    await expect(listOutbox(SCOPE)).resolves.toEqual([
      { ...queued(2, 'Recover'), scope: SCOPE },
      { ...queued(3, 'Already scoped'), scope: SCOPE },
    ]);
    await expect(listLegacyOutbox()).resolves.toEqual([{ id: 1, type: 'patch' }]);
    await expect(recoverLegacyOutbox(SCOPE, [2])).resolves.toBe(0);
  });

  it('recovers selected rows into a same-origin web account scope', async () => {
    state.rows.legacyOutbox.push(queued(1, 'Web recovery'));
    const scope = '|id:7';

    await expect(recoverLegacyOutbox(scope, [1])).resolves.toBe(1);

    await expect(listOutbox(scope)).resolves.toEqual([{ ...queued(1, 'Web recovery'), scope }]);
    await expect(listLegacyOutbox()).resolves.toEqual([]);
  });

  it('rejects unverified or malformed account scopes without moving quarantined work', async () => {
    state.rows.legacyOutbox.push(queued(1, 'Legacy work'));

    for (const scope of ['', 'https://server.example|name:alice', 'https://server.example|id:0', 'https://server.example|id:9007199254740992']) {
      await expect(recoverLegacyOutbox(scope, [1])).rejects.toThrow();
    }

    await expect(listLegacyOutbox()).resolves.toEqual([{ id: 1, type: 'patch' }]);
    await expect(listOutbox(SCOPE)).resolves.toEqual([]);
  });

  it('discards only explicitly selected quarantined rows', async () => {
    state.rows.legacyOutbox.push(queued(1, 'Keep'), queued(2, 'Discard'));
    state.rows.outbox.push({ ...queued(3, 'Active'), scope: SCOPE });

    await expect(discardLegacyOutbox([2])).resolves.toBe(1);

    await expect(listLegacyOutbox()).resolves.toEqual([{ id: 1, type: 'patch' }]);
    await expect(listOutbox(SCOPE)).resolves.toEqual([{ ...queued(3, 'Active'), scope: SCOPE }]);
    await expect(discardLegacyOutbox([])).resolves.toBe(0);
  });
});

describe('identity-scoped offline storage', () => {
  it('lists and counts only the requested identity scope', async () => {
    await enqueueOutbox({ type: 'patch', taskId: 1, payload: {} }, 'a-1', 'scope-a');
    await enqueueOutbox({ type: 'patch', taskId: 2, payload: {} }, 'b-1', 'scope-b');

    await expect(listOutbox('scope-a')).resolves.toMatchObject([{ client_op_id: 'a-1', scope: 'scope-a' }]);
    await expect(outboxCount('scope-a')).resolves.toBe(1);
    await expect(outboxCount('scope-b')).resolves.toBe(1);
  });

  it('does not remove an entry through another identity scope', async () => {
    const id = await enqueueOutbox({ type: 'patch', taskId: 1, payload: {} }, 'a-1', 'scope-a');

    await removeOutbox(id, 'scope-b');
    await expect(outboxCount('scope-a')).resolves.toBe(1);
    await removeOutbox(id, 'scope-a');
    await expect(outboxCount('scope-a')).resolves.toBe(0);
  });

  it('keeps sync cursors independent per identity', async () => {
    await setLastSeq(12, 'scope-a');
    await setLastSeq(34, 'scope-b');

    await expect(getLastSeq('scope-a')).resolves.toBe(12);
    await expect(getLastSeq('scope-b')).resolves.toBe(34);
    expect(scopedKey('scope-a', 'last_seen_seq')).not.toBe(scopedKey('scope-b', 'last_seen_seq'));
  });
});
