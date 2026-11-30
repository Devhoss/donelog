import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from './types';

const state = vi.hoisted(() => ({
  identity: null as null | { scope: string; generation: number },
  preferences: new Map<string, string>(),
  beforeReadState: null as (() => Promise<void>) | null,
  beforeReadPreference: null as (() => Promise<void>) | null,
  beforeSetPreference: null as (() => Promise<void>) | null,
  beforeSetStateSync: null as ((value: string) => void | Promise<void>) | null,
  synchronousStateWrites: 0,
  failSetState: false,
  failReceiptRead: false,
  deliveryReceipts: [] as Array<{
    receiptId: string;
    id: number;
    taskId: number;
    scope: string;
    remindAt: string;
    registrationId: string;
    deliveredAt: string;
  }>,
  pending: [] as Array<{ id: number; schedule?: { at?: Date } }>,
  notificationListener: null as null | ((action: { notification?: { id?: number; extra?: { taskId?: unknown; scope?: unknown; remindAt?: unknown; registrationId?: unknown } } }) => void),
  receivedListener: null as null | ((notification: { id?: number; extra?: { taskId?: unknown; scope?: unknown; remindAt?: unknown; registrationId?: unknown } }) => void),
  enqueueOfflineOp: vi.fn(async (_op: unknown, _clientOpId: string) => 1),
  notifications: {
    checkPermissions: vi.fn(async () => ({ display: 'granted' })),
    requestPermissions: vi.fn(async () => ({ display: 'granted' })),
    createChannel: vi.fn(async () => {}),
    cancel: vi.fn(async (_options: { notifications: Array<{ id: number }> }) => {}),
    schedule: vi.fn(async (_options: { notifications: Array<{ id: number; title: string; body: string; extra: { taskId: number; scope?: string; remindAt?: string; registrationId?: string }; schedule: { at: Date } }> }) => {}),
    getPending: vi.fn(async () => ({ notifications: [] as Array<{ id: number; schedule?: { at?: Date | string } }> })),
    getDeliveryReceipts: vi.fn(async () => ({ receipts: [] as Array<{
      receiptId: string;
      id: number;
      taskId: number;
      scope: string;
      remindAt: string;
      registrationId: string;
      deliveredAt: string;
    }> })),
    clearDeliveryReceipts: vi.fn(async (_options: { receiptIds: string[] }) => {}),
    checkExactNotificationSetting: vi.fn(async () => ({ exact_alarm: 'granted' })),
    changeExactNotificationSetting: vi.fn(async () => ({ exact_alarm: 'granted' })),
    addListener: vi.fn(async (event: string, listener: (action: { id?: number; extra?: { taskId?: unknown; scope?: unknown }; notification?: { id?: number; extra?: { taskId?: unknown; scope?: unknown } } }) => void) => {
      if (event === 'localNotificationActionPerformed') state.notificationListener = listener;
      if (event === 'localNotificationReceived') state.receivedListener = listener;
      return { remove: async () => {} };
    }),
  },
}));

vi.mock('./native', () => ({ isNative: () => true }));
vi.mock('./offline', () => ({
  captureOfflineIdentity: () => state.identity ? { ...state.identity } : null,
  isCurrentOfflineIdentity: (identity: { scope: string; generation: number } | null) =>
    identity !== null && state.identity?.scope === identity.scope && state.identity.generation === identity.generation,
  enqueueOfflineOp: state.enqueueOfflineOp,
}));
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: state.notifications }));
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async ({ key }: { key: string }) => {
      if (key === 'donelog.local_reminders_state') await state.beforeReadState?.();
      if (key.startsWith('donelog.local_reminders') && key !== 'donelog.local_reminders_state') await state.beforeReadPreference?.();
      return { value: state.preferences.get(key) ?? null };
    }),
    set: vi.fn(async ({ key, value }: { key: string; value: string }) => {
      if (key === 'donelog.local_reminders_state') {
        if (state.failSetState) throw new Error('storage unavailable');
      }
      if (key.startsWith('donelog.local_reminders') && key !== 'donelog.local_reminders_state') await state.beforeSetPreference?.();
      state.preferences.set(key, value);
    }),
    setSync: vi.fn(async ({ key, value }: { key: string; value: string }) => {
      if (key === 'donelog.local_reminders_state') {
        state.synchronousStateWrites += 1;
        await state.beforeSetStateSync?.(value);
        if (state.failSetState) throw new Error('storage unavailable');
      }
      state.preferences.set(key, value);
    }),
    remove: vi.fn(async ({ key }: { key: string }) => { state.preferences.delete(key); }),
  },
}));

function task(id: number, remindAt: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title: `Task ${id}`,
    status: 'open',
    notes: '',
    priority: 'none',
    recurrence: 'none',
    reminder_enabled: true,
    remind_at: remindAt,
    seq: id,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function enabledKey(scope: string): string {
  return `donelog.local_reminders:${scope}`;
}

async function loadReminders() {
  return import('./reminders');
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  state.identity = { scope: 'https://mock.example|id:1', generation: 1 };
  state.preferences.clear();
  state.beforeReadState = null;
  state.beforeReadPreference = null;
  state.beforeSetPreference = null;
  state.beforeSetStateSync = null;
  state.synchronousStateWrites = 0;
  state.failSetState = false;
  state.failReceiptRead = false;
  state.deliveryReceipts.length = 0;
  state.pending.length = 0;
  state.notificationListener = null;
  state.receivedListener = null;
  state.enqueueOfflineOp.mockResolvedValue(1);
  state.notifications.checkPermissions.mockResolvedValue({ display: 'granted' });
  state.notifications.requestPermissions.mockResolvedValue({ display: 'granted' });
  state.notifications.cancel.mockImplementation(async ({ notifications }) => {
    const cancelled = new Set(notifications.map((notification) => notification.id));
    state.pending = state.pending.filter((notification) => !cancelled.has(notification.id));
  });
  state.notifications.schedule.mockImplementation(async ({ notifications }) => {
    for (const notification of notifications) {
      const pending = {
        id: notification.id,
        schedule: { at: new Date(notification.schedule.at) },
      };
      const index = state.pending.findIndex((item) => item.id === notification.id);
      if (index < 0) state.pending.push(pending);
      else state.pending[index] = pending;
    }
  });
  state.notifications.getPending.mockImplementation(async () => ({
    notifications: state.pending.map((notification) => ({
      id: notification.id,
      schedule: notification.schedule?.at
        ? { at: new Date(notification.schedule.at) }
        : undefined,
    })),
  }));
  state.notifications.getDeliveryReceipts.mockImplementation(async () => {
    if (state.failReceiptRead) throw new Error('receipt storage unavailable');
    return { receipts: [...state.deliveryReceipts] };
  });
  state.notifications.clearDeliveryReceipts.mockImplementation(async ({ receiptIds }) => {
    const cleared = new Set(receiptIds);
    state.deliveryReceipts = state.deliveryReceipts.filter((receipt) => !cleared.has(receipt.receiptId));
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('reminder planning', () => {
  it('keeps only enabled open reminders in the 60-day window, nearest first', async () => {
    const { planReminders } = await loadReminders();
    const now = Date.parse('2026-11-24T00:00:00Z');
    const tasks = [
      task(1, '2026-11-24T00:00:03Z'),
      task(2, '2027-02-01T00:00:00Z'),
      task(3, '2026-11-25T00:00:00Z'),
      task(4, '2026-11-26T00:00:00Z', { status: 'done' }),
      task(5, '2026-11-27T00:00:00Z', { reminder_enabled: false }),
      task(6, '2026-11-24T00:00:06Z'),
    ];

    expect(planReminders(tasks, now).map((item) => item.taskId)).toEqual([6, 3]);
  });

  it('caps the rolling alarm window at 200 tasks', async () => {
    const { planReminders } = await loadReminders();
    const now = Date.parse('2026-11-24T00:00:00Z');
    const tasks = Array.from({ length: 205 }, (_, index) =>
      task(index + 1, new Date(now + (index + 1) * 60_000).toISOString()));

    expect(planReminders(tasks, now)).toHaveLength(200);
  });
});

describe('identity-safe reminder reconciliation', () => {
  it('does not schedule when the identity changes during the permission check', async () => {
    const permission = deferred<{ display: string }>();
    state.notifications.checkPermissions.mockReturnValueOnce(permission.promise);
    const { syncLocalReminders } = await loadReminders();

    const pending = syncLocalReminders([task(1, '2026-11-25T00:00:00Z')], Date.parse('2026-11-24T00:00:00Z'));
    await vi.waitFor(() => expect(state.notifications.checkPermissions).toHaveBeenCalledTimes(1));
    state.identity = null;
    permission.resolve({ display: 'granted' });

    await expect(pending).resolves.toBe(0);
    expect(state.notifications.schedule).not.toHaveBeenCalled();
    expect(state.preferences.has('donelog.local_reminders_state')).toBe(false);
  });

  it('cancels alarms registered by a sync that became stale before scheduling finished', async () => {
    const scheduled = deferred<void>();
    state.notifications.schedule.mockReturnValueOnce(scheduled.promise);
    const { notificationId, syncLocalReminders } = await loadReminders();

    const pending = syncLocalReminders([task(7, '2026-11-25T00:00:00Z')], Date.parse('2026-11-24T00:00:00Z'));
    await vi.waitFor(() => expect(state.notifications.schedule).toHaveBeenCalledTimes(1));
    state.identity = { scope: 'https://mock.example|id:2', generation: 2 };
    scheduled.resolve();

    await expect(pending).resolves.toBe(0);
    expect(state.notifications.cancel).toHaveBeenCalledWith({ notifications: [{ id: notificationId(7, 'https://mock.example|id:1') }] });
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).scheduled).toEqual({});
    expect(state.enqueueOfflineOp).not.toHaveBeenCalled();
  });

  it('serializes reconciliations so an older task list cannot overwrite a newer one', async () => {
    const firstSchedule = deferred<void>();
    state.notifications.schedule.mockReturnValueOnce(firstSchedule.promise);
    const { notificationId, syncLocalReminders } = await loadReminders();
    const now = Date.parse('2026-11-24T00:00:00Z');

    const first = syncLocalReminders([task(1, '2026-11-25T00:00:00Z')], now);
    await vi.waitFor(() => expect(state.notifications.schedule).toHaveBeenCalledTimes(1));
    const second = syncLocalReminders([task(2, '2026-11-26T00:00:00Z')], now);
    await Promise.resolve();
    expect(state.notifications.schedule).toHaveBeenCalledTimes(1);

    firstSchedule.resolve();
    await expect(first).resolves.toBe(1);
    await expect(second).resolves.toBe(1);
    expect(state.notifications.schedule).toHaveBeenCalledTimes(2);
    expect(state.notifications.cancel).toHaveBeenCalledWith({ notifications: [{ id: notificationId(1, 'https://mock.example|id:1') }] });
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scope: 'https://mock.example|id:1',
      scheduled: { [notificationId(2, 'https://mock.example|id:1')]: '2:2026-11-26T00:00:00Z' },
    });
  });

  it('cancels stored and in-flight alarms when the signed-out identity is cleared', async () => {
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope: 'https://mock.example|id:1',
      scheduled: { '3': '3:2026-11-25T00:00:00Z' },
      caughtUp: [],
    }));
    const scheduled = deferred<void>();
    state.notifications.schedule.mockReturnValueOnce(scheduled.promise);
    const { cancelLocalReminders, notificationId, syncLocalReminders } = await loadReminders();

    const pending = syncLocalReminders([task(7, '2026-11-26T00:00:00Z')], Date.parse('2026-11-24T00:00:00Z'));
    await vi.waitFor(() => expect(state.notifications.schedule).toHaveBeenCalledTimes(1));
    const cancellation = cancelLocalReminders();
    state.identity = null;
    scheduled.resolve();

    await expect(pending).resolves.toBe(0);
    await expect(cancellation).resolves.toBeUndefined();
    const cancelled = state.notifications.cancel.mock.calls.flatMap(([input]) => input.notifications.map((item: { id: number }) => item.id));
    expect(cancelled).toEqual(expect.arrayContaining([3, notificationId(7, 'https://mock.example|id:1')]));
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({ scheduled: {}, caughtUp: [] });
  });

  it('cancels stored alarms when sign-out clears the identity before queued cleanup starts', async () => {
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope: 'https://mock.example|id:1',
      scheduled: { '3': '3:2026-11-25T00:00:00Z' },
      caughtUp: [],
    }));
    const { cancelLocalReminders } = await loadReminders();

    const cancellation = cancelLocalReminders();
    state.identity = null;

    await expect(cancellation).resolves.toBeUndefined();
    expect(state.notifications.cancel).toHaveBeenCalledWith({ notifications: [{ id: 3 }] });
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scheduled: {},
      pending: {},
      cancelling: {},
    });
  });

  it('persists pending alarm ids before native scheduling begins', async () => {
    let trackedDuringSchedule: { scheduled?: Record<string, string>; pending?: Record<string, string> } | undefined;
    state.notifications.schedule.mockImplementationOnce(async () => {
      trackedDuringSchedule = JSON.parse(state.preferences.get('donelog.local_reminders_state')!);
    });
    const { notificationId, syncLocalReminders } = await loadReminders();
    const remindAt = '2026-11-25T00:00:00Z';

    await expect(syncLocalReminders([task(13, remindAt)], Date.parse('2026-11-24T00:00:00Z'))).resolves.toBe(1);

    expect(trackedDuringSchedule?.scheduled).toEqual({});
    expect(trackedDuringSchedule?.pending).toEqual({
      [notificationId(13, 'https://mock.example|id:1')]: `13:${remindAt}`,
    });
  });

  it('does not schedule alarms when pending ids cannot be persisted', async () => {
    state.failSetState = true;
    const { syncLocalReminders } = await loadReminders();

    await expect(syncLocalReminders([task(14, '2026-11-25T00:00:00Z')], Date.parse('2026-11-24T00:00:00Z'))).rejects.toThrow('storage unavailable');

    expect(state.notifications.schedule).not.toHaveBeenCalled();
    expect(state.enqueueOfflineOp).not.toHaveBeenCalled();
  });

  it('fails closed without replacing tracked alarms when reminder state cannot be read', async () => {
    const scope = 'https://mock.example|id:1';
    const stored = JSON.stringify({
      scope,
      scheduled: { '42': '7:2026-11-25T00:00:00Z' },
      registrations: { '7:2026-11-25T00:00:00Z': 'registration-1' },
    });
    state.preferences.set('donelog.local_reminders_state', stored);
    state.beforeReadState = async () => { throw new Error('state storage unavailable'); };
    const { syncLocalReminders } = await loadReminders();

    await expect(syncLocalReminders([task(7, '2026-11-25T00:00:00Z')], Date.parse('2026-11-24T00:00:00Z'))).rejects.toThrow('state storage unavailable');

    expect(state.notifications.cancel).not.toHaveBeenCalled();
    expect(state.notifications.schedule).not.toHaveBeenCalled();
    expect(state.preferences.get('donelog.local_reminders_state')).toBe(stored);
  });

  it('fails closed without overwriting malformed reminder state', async () => {
    const scope = 'https://mock.example|id:1';
    const stored = JSON.stringify({
      scope,
      scheduled: { '42': '7:2026-11-25T00:00:00Z' },
      registrations: { '7:2026-11-25T00:00:00Z': 'registration-1' },
    });
    state.preferences.set('donelog.local_reminders_state', stored);
    state.beforeReadState = async () => { state.preferences.set('donelog.local_reminders_state', '{truncated'); };
    const { syncLocalReminders } = await loadReminders();

    await expect(syncLocalReminders([task(7, '2026-11-25T00:00:00Z')], Date.parse('2026-11-24T00:00:00Z'))).rejects.toThrow();

    expect(state.notifications.cancel).not.toHaveBeenCalled();
    expect(state.notifications.schedule).not.toHaveBeenCalled();
    expect(state.preferences.get('donelog.local_reminders_state')).toBe('{truncated');
  });

  it('queues an idempotent acknowledgement only after an alarm is registered', async () => {
    const { syncLocalReminders } = await loadReminders();
    const remindAt = '2026-11-25T00:00:00Z';

    await expect(syncLocalReminders([task(9, remindAt)], Date.parse('2026-11-24T00:00:00Z'))).resolves.toBe(1);
    const [op, clientOpId] = state.enqueueOfflineOp.mock.calls[0] as unknown as [{ clientOpId: string }, string];
    expect(clientOpId).toBe(op.clientOpId);
    expect(clientOpId).toMatch(/^reminder-ack:9:\d+:[a-f0-9-]{36}$/);
    expect(op).toMatchObject({ type: 'reminder-ack', taskId: 9, remindAt });
    await syncLocalReminders([task(9, remindAt)], Date.parse('2026-11-24T00:00:00Z'));
    expect(state.enqueueOfflineOp).toHaveBeenCalledTimes(1);
  });

  it('re-registers a persisted alarm that is missing from native pending notifications', async () => {
    const { notificationId, syncLocalReminders } = await loadReminders();
    const remindAt = '2026-11-25T00:00:00Z';
    const tasks = [task(9, remindAt)];
    const now = Date.parse('2026-11-24T00:00:00Z');

    await expect(syncLocalReminders(tasks, now)).resolves.toBe(1);
    state.pending.length = 0;
    await expect(syncLocalReminders(tasks, now)).resolves.toBe(1);

    expect(state.notifications.schedule).toHaveBeenCalledTimes(2);
    expect(state.pending).toEqual([{
      id: notificationId(9, 'https://mock.example|id:1'),
      schedule: { at: new Date(remindAt) },
    }]);
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).scheduled).toEqual({
      [notificationId(9, 'https://mock.example|id:1')]: `9:${remindAt}`,
    });
  });

  it('re-verifies matching tracked alarms after an app restart without changing registration ids', async () => {
    const scope = 'https://mock.example|id:1';
    const remindAt = '2026-11-25T00:00:00Z';
    const key = `9:${remindAt}`;
    const registrationId = 'existing-registration';
    const { notificationId, syncLocalReminders } = await loadReminders();
    const alarmId = notificationId(9, scope);
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope,
      scheduled: { [alarmId]: key },
      pending: {},
      cancelling: {},
      caughtUp: [],
      registrations: { [key]: registrationId },
      exact: 'on',
    }));
    state.pending.push({ id: alarmId, schedule: { at: new Date(remindAt) } });
    const tasks = [task(9, remindAt)];
    const now = Date.parse('2026-11-24T00:00:00Z');

    await expect(syncLocalReminders(tasks, now)).resolves.toBe(1);

    expect(state.notifications.schedule).toHaveBeenCalledTimes(1);
    expect(state.notifications.schedule).toHaveBeenCalledWith({
      notifications: [expect.objectContaining({
        id: alarmId,
        extra: expect.objectContaining({ registrationId }),
        schedule: { at: new Date(remindAt), allowWhileIdle: true },
      })],
    });
    expect(state.enqueueOfflineOp).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'reminder-ack', taskId: 9, remindAt }),
      `reminder-ack:9:${Math.trunc(Date.parse(remindAt) / 1000)}:${registrationId}`,
    );

    await expect(syncLocalReminders(tasks, now)).resolves.toBe(1);
    expect(state.notifications.schedule).toHaveBeenCalledTimes(1);
    expect(state.enqueueOfflineOp).toHaveBeenCalledTimes(1);
  });

  it('replaces a native alarm whose scheduled time no longer matches the reminder', async () => {
    const { notificationId, syncLocalReminders } = await loadReminders();
    const remindAt = '2026-11-25T00:00:00Z';
    const tasks = [task(9, remindAt)];
    const now = Date.parse('2026-11-24T00:00:00Z');

    await expect(syncLocalReminders(tasks, now)).resolves.toBe(1);
    state.pending[0].schedule = { at: new Date('2026-11-25T01:00:00Z') };
    await expect(syncLocalReminders(tasks, now)).resolves.toBe(1);

    expect(state.notifications.schedule).toHaveBeenCalledTimes(2);
    expect(state.pending).toEqual([{
      id: notificationId(9, 'https://mock.example|id:1'),
      schedule: { at: new Date(remindAt) },
    }]);
  });

  it('re-registers matching alarms when exact-alarm permission is restored', async () => {
    state.notifications.checkExactNotificationSetting.mockResolvedValueOnce({ exact_alarm: 'denied' });
    const { syncLocalReminders } = await loadReminders();
    const tasks = [task(9, '2026-11-25T00:00:00Z')];
    const now = Date.parse('2026-11-24T00:00:00Z');

    await expect(syncLocalReminders(tasks, now)).resolves.toBe(1);
    state.notifications.checkExactNotificationSetting.mockResolvedValueOnce({ exact_alarm: 'granted' });
    await expect(syncLocalReminders(tasks, now)).resolves.toBe(1);

    expect(state.notifications.schedule).toHaveBeenCalledTimes(2);
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).exact).toBe('on');
  });

  it('re-registers unknown-state alarms when exact capability becomes available', async () => {
    const scope = 'https://mock.example|id:1';
    const remindAt = '2026-11-25T00:00:00Z';
    const { notificationId, syncLocalReminders } = await loadReminders();
    const alarmId = notificationId(9, scope);
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope,
      scheduled: { [alarmId]: `9:${remindAt}` },
      caughtUp: [],
      registrations: {},
      exact: 'unknown',
    }));
    state.pending.push({ id: alarmId, schedule: { at: new Date(remindAt) } });

    await expect(syncLocalReminders([task(9, remindAt)], Date.parse('2026-11-24T00:00:00Z'))).resolves.toBe(1);

    expect(state.notifications.schedule).toHaveBeenCalledTimes(1);
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).exact).toBe('on');
  });

  it('reconciles new reminders when an existing native alarm date is a string', async () => {
    const scope = 'https://mock.example|id:1';
    const existingAt = '2026-11-25T00:00:00Z';
    const nextAt = '2026-11-26T00:00:00Z';
    const { notificationId, syncLocalReminders } = await loadReminders();
    const existingId = notificationId(9, scope);
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope,
      scheduled: { [existingId]: `9:${existingAt}` },
      pending: {},
      cancelling: {},
      caughtUp: [],
      catchUpTimes: {},
      registrations: {},
      exact: 'on',
    }));
    const now = Date.parse('2026-11-24T00:00:00Z');
    state.pending.push({ id: existingId, schedule: { at: new Date(existingAt) } });
    await syncLocalReminders([task(9, existingAt)], now);
    state.notifications.schedule.mockClear();
    state.notifications.getPending.mockResolvedValueOnce({ notifications: [
      { id: existingId, schedule: { at: new Date(existingAt).toString() } },
    ] });

    await expect(syncLocalReminders(
      [task(9, existingAt), task(10, nextAt)],
      now,
    )).resolves.toBe(2);

    expect(state.notifications.schedule).toHaveBeenCalledTimes(1);
    expect(state.notifications.schedule).toHaveBeenCalledWith({
      notifications: [expect.objectContaining({
        id: notificationId(10, scope),
        schedule: { at: new Date(nextAt), allowWhileIdle: true },
      })],
    });
  });

  it('retries a matching pending registration with its existing acknowledgement id', async () => {
    const scope = 'https://mock.example|id:1';
    const remindAt = '2026-11-25T00:00:00Z';
    const key = `18:${remindAt}`;
    const registrationId = 'existing-registration';
    const { notificationId, syncLocalReminders } = await loadReminders();
    const alarmId = String(notificationId(18, scope));
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope,
      scheduled: {},
      pending: { [alarmId]: key },
      cancelling: {},
      caughtUp: [],
      registrations: { [key]: registrationId },
    }));
    state.notifications.schedule.mockImplementationOnce(async () => {
      expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
        scheduled: {},
        pending: { [alarmId]: key },
      });
    });

    await expect(syncLocalReminders([task(18, remindAt)], Date.parse('2026-11-24T00:00:00Z'))).resolves.toBe(1);
    expect(state.notifications.schedule).toHaveBeenCalledTimes(1);
    expect(state.enqueueOfflineOp).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'reminder-ack', taskId: 18, remindAt, clientOpId: `reminder-ack:18:${Math.trunc(Date.parse(remindAt) / 1000)}:${registrationId}` }),
      `reminder-ack:18:${Math.trunc(Date.parse(remindAt) / 1000)}:${registrationId}`,
    );
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scheduled: { [alarmId]: key },
      pending: {},
      cancelling: {},
      registrations: {},
    });
  });

  it('uses a fresh acknowledgement registration after reminders are disabled and re-enabled', async () => {
    const { setLocalRemindersEnabled, syncLocalReminders } = await loadReminders();
    const tasks = [task(9, '2026-11-25T00:00:00Z')];
    const now = Date.parse('2026-11-24T00:00:00Z');
    await syncLocalReminders(tasks, now);
    const first = state.enqueueOfflineOp.mock.calls[0][1] as string;

    await setLocalRemindersEnabled(false);
    await setLocalRemindersEnabled(true);
    await syncLocalReminders(tasks, now);

    expect(state.enqueueOfflineOp).toHaveBeenCalledTimes(2);
    expect(state.enqueueOfflineOp.mock.calls[1][1]).not.toBe(first);
  });

  it('preserves reminder state owned by another identity when current cleanup runs', async () => {
    const foreignScope = 'https://mock.example|id:2';
    const foreignState = {
      scope: foreignScope,
      scheduled: { '7': '7:2026-11-26T00:00:00Z' },
      caughtUp: [],
      registrations: {},
    };
    state.preferences.set('donelog.local_reminders_state', JSON.stringify(foreignState));
    state.identity = { scope: 'https://mock.example|id:1', generation: 2 };
    const { cancelLocalReminders } = await loadReminders();

    await cancelLocalReminders();

    expect(state.notifications.cancel).not.toHaveBeenCalled();
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toEqual(foreignState);
  });

  it('cancels foreign-account alarms when the current account has reminders disabled', async () => {
    const foreignScope = 'https://mock.example|id:2';
    const currentScope = 'https://mock.example|id:1';
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope: foreignScope,
      scheduled: { '7': '7:2026-11-26T00:00:00Z' },
      caughtUp: [],
    }));
    state.preferences.set(enabledKey(currentScope), 'off');
    state.identity = { scope: currentScope, generation: 2 };
    const { syncLocalReminders } = await loadReminders();

    await expect(syncLocalReminders([], Date.parse('2026-11-24T00:00:00Z'))).resolves.toBe(0);

    expect(state.notifications.cancel).toHaveBeenCalledWith({ notifications: [{ id: 7 }] });
    expect(state.notifications.schedule).not.toHaveBeenCalled();
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).scheduled).toEqual({});
  });

  it('cancels foreign-account alarms when notification permission is denied', async () => {
    const foreignScope = 'https://mock.example|id:2';
    const currentScope = 'https://mock.example|id:1';
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope: foreignScope,
      scheduled: { '7': '7:2026-11-26T00:00:00Z' },
      caughtUp: [],
    }));
    state.identity = { scope: currentScope, generation: 2 };
    state.notifications.checkPermissions.mockResolvedValueOnce({ display: 'denied' });
    const { syncLocalReminders } = await loadReminders();

    await expect(syncLocalReminders([], Date.parse('2026-11-24T00:00:00Z'))).resolves.toBe(0);

    expect(state.notifications.cancel).toHaveBeenCalledWith({ notifications: [{ id: 7 }] });
    expect(state.notifications.schedule).not.toHaveBeenCalled();
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).scheduled).toEqual({});
  });

  it('retains another identity alarm ids when reconciliation cannot cancel them', async () => {
    const foreignScope = 'https://mock.example|id:2';
    const foreignState = {
      scope: foreignScope,
      scheduled: { '7': '7:2026-11-26T00:00:00Z' },
      caughtUp: [],
      registrations: {},
    };
    const failure = new Error('native cancellation unavailable');
    state.preferences.set('donelog.local_reminders_state', JSON.stringify(foreignState));
    state.notifications.cancel.mockRejectedValueOnce(failure);
    const { syncLocalReminders } = await loadReminders();

    await expect(syncLocalReminders([task(13, '2026-11-25T00:00:00Z')], Date.parse('2026-11-24T00:00:00Z'))).rejects.toBe(failure);

    expect(state.notifications.schedule).not.toHaveBeenCalled();
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scope: foreignScope,
      scheduled: {},
      pending: {},
      cancelling: { '7': '7:2026-11-26T00:00:00Z' },
      caughtUp: [],
      registrations: {},
    });
  });

  it('does not cancel a newer identity when an older sign-out cancellation runs late', async () => {
    const identity = { scope: 'https://mock.example|id:1', generation: 1 };
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope: 'https://mock.example|id:2',
      scheduled: { '7': '7:2026-11-26T00:00:00Z' },
      caughtUp: [],
      registrations: {},
    }));
    const { cancelLocalReminders } = await loadReminders();
    state.identity = { scope: 'https://mock.example|id:2', generation: 2 };

    await cancelLocalReminders(identity);

    expect(state.notifications.cancel).not.toHaveBeenCalled();
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).scheduled).toEqual({ '7': '7:2026-11-26T00:00:00Z' });
  });

  it('does not cancel a newer identity when cancellation reads state after an account change', async () => {
    let release!: () => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    state.beforeReadState = async () => {
      markStarted();
      await new Promise<void>((resolve) => { release = resolve; });
    };
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope: 'https://mock.example|id:2',
      scheduled: { '7': '7:2026-11-26T00:00:00Z' },
      caughtUp: [],
      registrations: {},
    }));
    const { cancelLocalReminders } = await loadReminders();

    const pending = cancelLocalReminders();
    await started;
    state.identity = { scope: 'https://mock.example|id:2', generation: 2 };
    release();

    await expect(pending).resolves.toBeUndefined();
    expect(state.notifications.cancel).not.toHaveBeenCalled();
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).scheduled).toEqual({ '7': '7:2026-11-26T00:00:00Z' });
  });

  it('does not cancel a newer identity when disabling reminders crosses an account change', async () => {
    let release!: () => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    state.beforeSetPreference = async () => {
      markStarted();
      await new Promise<void>((resolve) => { release = resolve; });
    };
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope: 'https://mock.example|id:2',
      scheduled: { '7': '7:2026-11-26T00:00:00Z' },
      caughtUp: [],
      registrations: {},
    }));
    const { setLocalRemindersEnabled } = await loadReminders();

    const pending = setLocalRemindersEnabled(false);
    await started;
    state.identity = { scope: 'https://mock.example|id:2', generation: 2 };
    release();

    await expect(pending).resolves.toBeUndefined();
    expect(state.notifications.cancel).not.toHaveBeenCalled();
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).scheduled).toEqual({ '7': '7:2026-11-26T00:00:00Z' });
  });

  it('keeps a stale reminder toggle scoped to the identity that started it', async () => {
    let release!: () => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    state.beforeSetPreference = async () => {
      markStarted();
      await new Promise<void>((resolve) => { release = resolve; });
    };
    const oldScope = 'https://mock.example|id:1';
    const newScope = 'https://mock.example|id:2';
    state.preferences.set(enabledKey(newScope), 'on');
    const { isLocalRemindersEnabled, setLocalRemindersEnabled } = await loadReminders();

    const pending = setLocalRemindersEnabled(false);
    await started;
    state.identity = { scope: newScope, generation: 2 };
    release();
    await pending;

    expect(state.preferences.get(enabledKey(oldScope))).toBe('off');
    expect(state.preferences.get(enabledKey(newScope))).toBe('on');
    await expect(isLocalRemindersEnabled()).resolves.toBe(true);
    expect(state.notifications.cancel).not.toHaveBeenCalled();
  });

  it('keeps phone-reminder preferences separate across accounts', async () => {
    const { isLocalRemindersEnabled, setLocalRemindersEnabled } = await loadReminders();
    await setLocalRemindersEnabled(false);
    state.identity = { scope: 'https://mock.example|id:2', generation: 2 };

    await expect(isLocalRemindersEnabled()).resolves.toBe(true);

    await setLocalRemindersEnabled(false);
    expect(state.preferences.get(enabledKey('https://mock.example|id:2'))).toBe('off');
  });

  it('does not apply the unscoped legacy reminder preference to an account', async () => {
    state.preferences.set('donelog.local_reminders', 'off');
    const { isLocalRemindersEnabled } = await loadReminders();

    await expect(isLocalRemindersEnabled()).resolves.toBe(true);
  });

  it('treats an unreadable reminder preference as disabled', async () => {
    state.beforeReadPreference = async () => { throw new Error('preference storage unavailable'); };
    const { isLocalRemindersEnabled, syncLocalReminders } = await loadReminders();

    await expect(isLocalRemindersEnabled()).resolves.toBe(false);
    await expect(syncLocalReminders(
      [task(19, '2026-11-25T00:00:00Z')],
      Date.parse('2026-11-24T00:00:00Z'),
    )).resolves.toBe(0);
    expect(state.notifications.schedule).not.toHaveBeenCalled();
  });

  it('rejects disabling reminders when the preference cannot be persisted', async () => {
    const scope = 'https://mock.example|id:1';
    const remindAt = '2026-11-25T00:00:00Z';
    const storedState = {
      scope,
      scheduled: { '3': `3:${remindAt}` },
      caughtUp: [],
      registrations: {},
    };
    const failure = new Error('preference storage unavailable');
    state.preferences.set('donelog.local_reminders_state', JSON.stringify(storedState));
    state.beforeSetPreference = async () => { throw failure; };
    const { isLocalRemindersEnabled, setLocalRemindersEnabled } = await loadReminders();

    await expect(setLocalRemindersEnabled(false)).rejects.toBe(failure);

    expect(state.preferences.has(enabledKey(scope))).toBe(false);
    expect(state.notifications.cancel).not.toHaveBeenCalled();
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toEqual(storedState);
    await expect(isLocalRemindersEnabled()).resolves.toBe(true);
  });

  it('does not enable reminders in memory when the preference cannot be persisted', async () => {
    const scope = 'https://mock.example|id:1';
    state.preferences.set(enabledKey(scope), 'off');
    state.beforeSetPreference = async () => { throw new Error('preference storage unavailable'); };
    const { isLocalRemindersEnabled, setLocalRemindersEnabled, syncLocalReminders } = await loadReminders();
    await expect(isLocalRemindersEnabled()).resolves.toBe(false);

    await expect(setLocalRemindersEnabled(true)).rejects.toThrow('preference storage unavailable');
    await expect(isLocalRemindersEnabled()).resolves.toBe(false);
    await expect(syncLocalReminders(
      [task(20, '2026-11-25T00:00:00Z')],
      Date.parse('2026-11-24T00:00:00Z'),
    )).resolves.toBe(0);
    expect(state.notifications.schedule).not.toHaveBeenCalled();
  });

  it('cancels a reconciliation that was already scheduling when reminders are disabled', async () => {
    const scheduled = deferred<void>();
    state.notifications.schedule.mockReturnValueOnce(scheduled.promise);
    const { notificationId, setLocalRemindersEnabled, syncLocalReminders } = await loadReminders();

    const pending = syncLocalReminders([task(8, '2026-11-25T00:00:00Z')], Date.parse('2026-11-24T00:00:00Z'));
    await vi.waitFor(() => expect(state.notifications.schedule).toHaveBeenCalledTimes(1));
    const disabling = setLocalRemindersEnabled(false);
    scheduled.resolve();

    await expect(pending).resolves.toBe(1);
    await disabling;
    expect(state.notifications.cancel).toHaveBeenCalledWith({ notifications: [{ id: notificationId(8, 'https://mock.example|id:1') }] });
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).scheduled).toEqual({});
  });

  it('retains stale alarm ids when their cancellation fails before rescheduling', async () => {
    const storedState = {
      scope: 'https://mock.example|id:1',
      scheduled: { '999': '999:2026-11-25T00:00:00Z' },
      caughtUp: [],
      registrations: {},
    };
    const failure = new Error('native cancellation unavailable');
    state.preferences.set('donelog.local_reminders_state', JSON.stringify(storedState));
    state.notifications.cancel.mockRejectedValueOnce(failure);
    const { syncLocalReminders } = await loadReminders();

    await expect(syncLocalReminders([task(5, '2026-11-26T00:00:00Z')], Date.parse('2026-11-24T00:00:00Z'))).rejects.toBe(failure);

    expect(state.notifications.schedule).not.toHaveBeenCalled();
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scope: storedState.scope,
      scheduled: {},
      pending: {},
      cancelling: { '999': '999:2026-11-25T00:00:00Z' },
      caughtUp: [],
      registrations: {},
    });
  });

  it('cancels a newly registered alarm and retries when its acknowledgement cannot be queued', async () => {
    state.enqueueOfflineOp.mockRejectedValueOnce(new Error('storage unavailable'));
    const { notificationId, syncLocalReminders } = await loadReminders();
    const tasks = [task(10, '2026-11-25T00:00:00Z')];
    const now = Date.parse('2026-11-24T00:00:00Z');

    await expect(syncLocalReminders(tasks, now)).rejects.toThrow('storage unavailable');
    expect(state.notifications.cancel).toHaveBeenCalledWith({ notifications: [{ id: notificationId(10, 'https://mock.example|id:1') }] });
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).scheduled).toEqual({});

    await expect(syncLocalReminders(tasks, now)).resolves.toBe(1);
    expect(state.notifications.schedule).toHaveBeenCalledTimes(2);
    expect(state.enqueueOfflineOp).toHaveBeenCalledTimes(2);
  });

  it('retries an alarm when acknowledgement and its rollback cancellation both fail', async () => {
    const cancellationFailure = new Error('native cancellation unavailable');
    state.enqueueOfflineOp.mockRejectedValueOnce(new Error('ack storage unavailable'));
    state.notifications.cancel.mockRejectedValueOnce(cancellationFailure);
    const { notificationId, syncLocalReminders } = await loadReminders();
    const tasks = [task(15, '2026-11-25T00:00:00Z')];
    const now = Date.parse('2026-11-24T00:00:00Z');
    const id = notificationId(15, 'https://mock.example|id:1');
    const key = '15:2026-11-25T00:00:00Z';

    await expect(syncLocalReminders(tasks, now)).rejects.toBe(cancellationFailure);
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scheduled: {},
      pending: {},
      cancelling: { [id]: key },
    });

    await expect(syncLocalReminders(tasks, now)).resolves.toBe(1);
    expect(state.notifications.schedule).toHaveBeenCalledTimes(2);
    expect(state.enqueueOfflineOp).toHaveBeenCalledTimes(2);
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scheduled: { [id]: key },
      pending: {},
      cancelling: {},
    });
  });

  it('retries an alarm when registration and its rollback cancellation both fail', async () => {
    const cancellationFailure = new Error('native cancellation unavailable');
    state.notifications.schedule.mockRejectedValueOnce(new Error('native registration unavailable'));
    state.notifications.cancel.mockRejectedValueOnce(cancellationFailure);
    const { notificationId, syncLocalReminders } = await loadReminders();
    const tasks = [task(16, '2026-11-25T00:00:00Z')];
    const now = Date.parse('2026-11-24T00:00:00Z');
    const id = notificationId(16, 'https://mock.example|id:1');
    const key = '16:2026-11-25T00:00:00Z';

    await expect(syncLocalReminders(tasks, now)).rejects.toBe(cancellationFailure);
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scheduled: {},
      pending: {},
      cancelling: { [id]: key },
    });

    await expect(syncLocalReminders(tasks, now)).resolves.toBe(1);
    expect(state.notifications.schedule).toHaveBeenCalledTimes(2);
    expect(state.enqueueOfflineOp).toHaveBeenCalledTimes(1);
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scheduled: { [id]: key },
      pending: {},
      cancelling: {},
    });
  });

  it('retries cancellation intent when cleanup succeeds but its state cannot be persisted', async () => {
    const storageFailure = new Error('cleanup state unavailable');
    state.enqueueOfflineOp.mockRejectedValueOnce(new Error('ack storage unavailable'));
    state.beforeSetStateSync = (value) => {
      const next = JSON.parse(value) as { scheduled?: Record<string, string>; pending?: Record<string, string>; cancelling?: Record<string, string> };
      if (!Object.keys(next.scheduled ?? {}).length && !Object.keys(next.pending ?? {}).length && !Object.keys(next.cancelling ?? {}).length) {
        throw storageFailure;
      }
    };
    const { notificationId, syncLocalReminders } = await loadReminders();
    const tasks = [task(17, '2026-11-25T00:00:00Z')];
    const now = Date.parse('2026-11-24T00:00:00Z');
    const id = notificationId(17, 'https://mock.example|id:1');
    const key = '17:2026-11-25T00:00:00Z';

    await expect(syncLocalReminders(tasks, now)).rejects.toBe(storageFailure);
    expect(state.notifications.cancel).toHaveBeenCalledWith({ notifications: [{ id }] });
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scheduled: {},
      pending: {},
      cancelling: { [id]: key },
    });

    state.beforeSetStateSync = null;
    await expect(syncLocalReminders(tasks, now)).resolves.toBe(1);
    expect(state.notifications.schedule).toHaveBeenCalledTimes(2);
    expect(state.enqueueOfflineOp).toHaveBeenCalledTimes(2);
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scheduled: { [id]: key },
      pending: {},
      cancelling: {},
    });
  });
});

describe('reminder notification identity', () => {
  it('namespaces notification ids by offline identity', async () => {
    const { notificationId } = await loadReminders();

    expect(notificationId(7, 'https://mock.example|id:1')).not.toBe(notificationId(7, 'https://mock.example|id:2'));
    expect(notificationId(7, 'https://mock.example|id:1')).toBe(notificationId(7, 'https://mock.example|id:1'));
  });

  it('rejects a notification action from another account', async () => {
    const dispatch = vi.fn();
    vi.stubGlobal('window', { dispatchEvent: dispatch });
    const { initLocalNotifications, takePendingOpenTask } = await loadReminders();
    initLocalNotifications();
    await vi.waitFor(() => expect(state.notificationListener).toBeTypeOf('function'));
    state.identity = { scope: 'https://mock.example|id:2', generation: 2 };

    state.notificationListener!({ notification: { extra: { taskId: 7, scope: 'https://mock.example|id:1' } } });

    expect(dispatch).not.toHaveBeenCalled();
    expect(takePendingOpenTask()).toBeNull();
  });

  it('opens a notification action only for its matching active identity', async () => {
    const dispatch = vi.fn();
    vi.stubGlobal('window', { dispatchEvent: dispatch });
    const { initLocalNotifications, takePendingOpenTask } = await loadReminders();
    initLocalNotifications();
    await vi.waitFor(() => expect(state.notificationListener).toBeTypeOf('function'));
    const scope = 'https://mock.example|id:1';

    state.notificationListener!({ notification: { extra: { taskId: 7, scope } } });

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(takePendingOpenTask()).toEqual({ id: 7, scope });
    expect(takePendingOpenTask()).toBeNull();
  });

  it('persists the registration identity attached to each native reminder', async () => {
    const scope = 'https://mock.example|id:1';
    const remindAt = '2026-11-25T00:00:00Z';
    const { syncLocalReminders } = await loadReminders();

    await syncLocalReminders([task(7, remindAt)], Date.parse('2026-11-24T00:00:00Z'));

    const notification = state.notifications.schedule.mock.calls[0][0].notifications[0];
    expect(notification.extra).toEqual({ taskId: 7, scope, remindAt, registrationId: expect.any(String) });
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).registrations).toEqual({
      [`7:${remindAt}`]: notification.extra.registrationId,
    });
  });

  it('ignores a delayed legacy event after the same notification id is reused', async () => {
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    const scope = 'https://mock.example|id:1';
    const oldAt = '2026-11-25T00:00:00Z';
    const newAt = '2026-11-26T00:00:00Z';
    const now = Date.parse('2026-11-24T00:00:00Z');
    const { initLocalNotifications, notificationId, syncLocalReminders } = await loadReminders();
    await syncLocalReminders([task(7, oldAt)], now);
    await syncLocalReminders([task(7, newAt)], now);
    initLocalNotifications();
    await vi.waitFor(() => expect(state.receivedListener).toBeTypeOf('function'));

    state.receivedListener!({ id: notificationId(7, scope), extra: { taskId: 7, scope } });
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });

    const stored = JSON.parse(state.preferences.get('donelog.local_reminders_state')!);
    expect(stored.handled).not.toContain(`7:${newAt}`);
    expect(stored.scheduled).toEqual({ [notificationId(7, scope)]: `7:${newAt}` });
  });

  it('does not re-arm a fired and dismissed reminder from its native delivery receipt', async () => {
    const scope = 'https://mock.example|id:1';
    const remindAt = '2026-11-23T10:00:00Z';
    const registrationId = 'registration-1';
    const { notificationId, syncLocalReminders } = await loadReminders();
    const id = notificationId(7, scope);
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope,
      scheduled: { [id]: `7:${remindAt}` },
      pending: {},
      cancelling: {},
      caughtUp: [],
      handled: [],
      catchUpTimes: {},
      registrations: { [`7:${remindAt}`]: registrationId },
      exact: 'on',
    }));
    state.deliveryReceipts.push({
      receiptId: `${id}:${registrationId}`,
      id,
      taskId: 7,
      scope,
      remindAt,
      registrationId,
      deliveredAt: '2026-11-23T10:00:01Z',
    });

    await expect(syncLocalReminders([task(7, remindAt)], Date.parse('2026-11-24T00:00:00Z'))).resolves.toBe(0);

    expect(state.notifications.schedule).not.toHaveBeenCalled();
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).handled).toContain(`7:${remindAt}`);
    expect(state.deliveryReceipts).toEqual([]);
  });

  it('does not re-register tracked reminders when native receipt evidence cannot be read', async () => {
    const scope = 'https://mock.example|id:1';
    const remindAt = '2026-11-23T10:00:00Z';
    state.failReceiptRead = true;
    const { notificationId, syncLocalReminders } = await loadReminders();
    const id = notificationId(7, scope);
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope,
      scheduled: { [id]: `7:${remindAt}` },
      registrations: { [`7:${remindAt}`]: 'registration-1' },
      exact: 'on',
    }));
    state.pending.push({ id, schedule: { at: new Date(remindAt) } });

    await expect(syncLocalReminders([task(7, remindAt)], Date.parse('2026-11-24T00:00:00Z'))).rejects.toThrow('receipt storage unavailable');

    expect(state.notifications.schedule).not.toHaveBeenCalled();
    expect(state.notifications.cancel).not.toHaveBeenCalled();
    expect(state.deliveryReceipts).toEqual([]);
  });

  it('consumes a native delivery receipt that arrives during reconciliation', async () => {
    const scope = 'https://mock.example|id:1';
    const remindAt = '2026-11-23T10:00:00Z';
    const registrationId = 'registration-1';
    const receiptRead = deferred<{ receipts: typeof state.deliveryReceipts }>();
    state.notifications.getDeliveryReceipts.mockReturnValueOnce(receiptRead.promise);
    const { notificationId, syncLocalReminders } = await loadReminders();
    const id = notificationId(7, scope);
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope,
      scheduled: { [id]: `7:${remindAt}` },
      registrations: { [`7:${remindAt}`]: registrationId },
      exact: 'on',
    }));

    const syncing = syncLocalReminders([task(7, remindAt)], Date.parse('2026-11-24T00:00:00Z'));
    await vi.waitFor(() => expect(state.notifications.getDeliveryReceipts).toHaveBeenCalledTimes(1));
    state.deliveryReceipts.push({
      receiptId: `${id}:${registrationId}`,
      id,
      taskId: 7,
      scope,
      remindAt,
      registrationId,
      deliveredAt: '2026-11-23T10:00:01Z',
    });
    receiptRead.resolve({ receipts: [...state.deliveryReceipts] });

    await expect(syncing).resolves.toBe(0);
    expect(state.notifications.schedule).not.toHaveBeenCalled();
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).handled).toContain(`7:${remindAt}`);
    expect(state.deliveryReceipts).toEqual([]);
  });

  it('rechecks native receipts after reading pending alarms before re-registering', async () => {
    const scope = 'https://mock.example|id:1';
    const remindAt = '2026-11-23T10:00:00Z';
    const registrationId = 'registration-1';
    const { notificationId, syncLocalReminders } = await loadReminders();
    const id = notificationId(7, scope);
    const receipt = {
      receiptId: `${id}:${registrationId}`,
      id,
      taskId: 7,
      scope,
      remindAt,
      registrationId,
      deliveredAt: '2026-11-23T10:00:01Z',
    };
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope,
      scheduled: { [id]: `7:${remindAt}` },
      registrations: { [`7:${remindAt}`]: registrationId },
      exact: 'on',
    }));
    state.notifications.getDeliveryReceipts
      .mockResolvedValueOnce({ receipts: [] })
      .mockResolvedValueOnce({ receipts: [receipt] });
    state.notifications.getPending.mockImplementationOnce(async () => {
      state.deliveryReceipts.push(receipt);
      return { notifications: [] };
    });

    await expect(syncLocalReminders([task(7, remindAt)], Date.parse('2026-11-24T00:00:00Z'))).resolves.toBe(0);

    expect(state.notifications.getDeliveryReceipts).toHaveBeenCalledTimes(2);
    expect(state.notifications.schedule).not.toHaveBeenCalled();
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).handled).toContain(`7:${remindAt}`);
    expect(state.deliveryReceipts).toEqual([]);
  });

  it('commits handled state synchronously before clearing its native receipt', async () => {
    const scope = 'https://mock.example|id:1';
    const remindAt = '2026-11-23T10:00:00Z';
    const registrationId = 'registration-1';
    const durableWrite = deferred<void>();
    state.beforeSetStateSync = () => durableWrite.promise;
    const { notificationId, syncLocalReminders } = await loadReminders();
    const id = notificationId(7, scope);
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope,
      scheduled: { [id]: `7:${remindAt}` },
      registrations: { [`7:${remindAt}`]: registrationId },
      exact: 'on',
    }));
    state.deliveryReceipts.push({
      receiptId: `${id}:${registrationId}`,
      id,
      taskId: 7,
      scope,
      remindAt,
      registrationId,
      deliveredAt: '2026-11-23T10:00:01Z',
    });

    const syncing = syncLocalReminders([task(7, remindAt)], Date.parse('2026-11-24T00:00:00Z'));
    await vi.waitFor(() => expect(state.synchronousStateWrites).toBe(1));
    expect(state.notifications.clearDeliveryReceipts).not.toHaveBeenCalled();
    durableWrite.resolve();

    await expect(syncing).resolves.toBe(0);
    expect(state.notifications.clearDeliveryReceipts).toHaveBeenCalledTimes(1);
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).handled).toContain(`7:${remindAt}`);
  });

  it('does not accept a native delivery receipt from a stale registration', async () => {
    const scope = 'https://mock.example|id:1';
    const remindAt = '2026-11-23T10:00:00Z';
    const { notificationId, syncLocalReminders } = await loadReminders();
    const id = notificationId(7, scope);
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope,
      scheduled: { [id]: `7:${remindAt}` },
      registrations: { [`7:${remindAt}`]: 'registration-2' },
      exact: 'on',
    }));
    state.deliveryReceipts.push({
      receiptId: `${id}:registration-1`,
      id,
      taskId: 7,
      scope,
      remindAt,
      registrationId: 'registration-1',
      deliveredAt: '2026-11-23T10:00:01Z',
    });

    await expect(syncLocalReminders([task(7, remindAt)], Date.parse('2026-11-24T00:00:00Z'))).resolves.toBe(1);

    expect(state.notifications.schedule).toHaveBeenCalledTimes(1);
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).handled).not.toContain(`7:${remindAt}`);
    expect(state.notifications.clearDeliveryReceipts).not.toHaveBeenCalled();
    expect(state.deliveryReceipts).toHaveLength(1);
  });

  it('retries native delivery receipt clearing after handled state is durable', async () => {
    const scope = 'https://mock.example|id:1';
    const remindAt = '2026-11-23T10:00:00Z';
    const registrationId = 'registration-1';
    state.notifications.clearDeliveryReceipts.mockRejectedValueOnce(new Error('receipt storage unavailable'));
    const { notificationId, syncLocalReminders } = await loadReminders();
    const id = notificationId(7, scope);
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope,
      scheduled: { [id]: `7:${remindAt}` },
      registrations: { [`7:${remindAt}`]: registrationId },
      exact: 'on',
    }));
    state.deliveryReceipts.push({
      receiptId: `${id}:${registrationId}`,
      id,
      taskId: 7,
      scope,
      remindAt,
      registrationId,
      deliveredAt: '2026-11-23T10:00:01Z',
    });
    const now = Date.parse('2026-11-24T00:00:00Z');

    await expect(syncLocalReminders([task(7, remindAt)], now)).resolves.toBe(0);
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).handled).toContain(`7:${remindAt}`);
    expect(state.deliveryReceipts).toHaveLength(1);

    await expect(syncLocalReminders([task(7, remindAt)], now)).resolves.toBe(0);
    expect(state.notifications.schedule).not.toHaveBeenCalled();
    expect(state.notifications.clearDeliveryReceipts).toHaveBeenCalledTimes(2);
    expect(state.deliveryReceipts).toEqual([]);
  });

  it('does not clear a native delivery receipt before handled state is durable', async () => {
    const scope = 'https://mock.example|id:1';
    const remindAt = '2026-11-23T10:00:00Z';
    const registrationId = 'registration-1';
    state.failSetState = true;
    const { notificationId, syncLocalReminders } = await loadReminders();
    const id = notificationId(7, scope);
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope,
      scheduled: { [id]: `7:${remindAt}` },
      registrations: { [`7:${remindAt}`]: registrationId },
      exact: 'on',
    }));
    state.deliveryReceipts.push({
      receiptId: `${id}:${registrationId}`,
      id,
      taskId: 7,
      scope,
      remindAt,
      registrationId,
      deliveredAt: '2026-11-23T10:00:01Z',
    });

    await expect(syncLocalReminders([task(7, remindAt)], Date.parse('2026-11-24T00:00:00Z'))).rejects.toThrow('storage unavailable');
    expect(state.notifications.clearDeliveryReceipts).not.toHaveBeenCalled();
    expect(state.notifications.schedule).not.toHaveBeenCalled();
    expect(state.deliveryReceipts).toHaveLength(1);
  });

  it('does not re-arm a fired reminder after reload', async () => {
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    const { initLocalNotifications, notificationId, syncLocalReminders } = await loadReminders();
    initLocalNotifications();
    await vi.waitFor(() => expect(state.receivedListener).toBeTypeOf('function'));
    const scope = 'https://mock.example|id:1';
    const remindAt = '2026-11-24T00:01:00Z';
    const now = Date.parse('2026-11-24T00:00:00Z');
    await syncLocalReminders([task(7, remindAt)], now);
    const id = notificationId(7, scope);
    state.pending = state.pending.filter((notification) => notification.id !== id);

    const registrationId = JSON.parse(state.preferences.get('donelog.local_reminders_state')!).registrations[`7:${remindAt}`];
    state.receivedListener!({ id, extra: { taskId: 7, scope, remindAt, registrationId } });

    await vi.waitFor(() => expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).handled).toContain(`7:${remindAt}`));
    await expect(syncLocalReminders([task(7, remindAt)], now + 120_000)).resolves.toBe(0);
    expect(state.notifications.schedule).toHaveBeenCalledTimes(1);
  });

  it('does not re-arm a tapped reminder when the receive event was missed', async () => {
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    const scope = 'https://mock.example|id:1';
    const remindAt = '2026-11-24T00:01:00Z';
    const { initLocalNotifications, notificationId, syncLocalReminders } = await loadReminders();
    const id = notificationId(7, scope);
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope,
      scheduled: { [id]: `7:${remindAt}` },
      caughtUp: [],
    }));
    initLocalNotifications();
    await vi.waitFor(() => expect(state.notificationListener).toBeTypeOf('function'));

    state.notificationListener!({ notification: { id, extra: { taskId: 7, scope } } });

    await vi.waitFor(() => expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).handled).toContain(`7:${remindAt}`));
    await expect(syncLocalReminders([task(7, remindAt)], Date.parse('2026-11-24T00:02:00Z'))).resolves.toBe(0);
    expect(state.notifications.schedule).not.toHaveBeenCalled();
  });
});

describe('reminder device status', () => {
  it('reports pending owned alarms, the next alarm, exact state, and last check', async () => {
    const { getLocalReminderStatus, notificationId, syncLocalReminders } = await loadReminders();
    const remindAt = '2026-11-25T00:00:00Z';
    await syncLocalReminders([task(4, remindAt)], Date.parse('2026-11-24T00:00:00Z'));
    state.notifications.getPending.mockResolvedValueOnce({ notifications: [{ id: notificationId(4, 'https://mock.example|id:1'), schedule: { at: new Date(remindAt) } }, { id: 999 }] });

    await expect(getLocalReminderStatus()).resolves.toMatchObject({
      registered: 1,
      nextAt: new Date(remindAt).toISOString(),
      exact: 'on',
    });
    const status = await getLocalReminderStatus();
    expect(Date.parse(status.lastChecked!)).not.toBeNaN();
    expect(state.notifications.checkExactNotificationSetting).toHaveBeenCalled();
  });

  it('reports the next alarm when the native bridge returns a date string', async () => {
    const { getLocalReminderStatus } = await loadReminders();
    const remindAt = '2026-12-22T09:00:00.000Z';
    state.notifications.getPending.mockResolvedValueOnce({ notifications: [
      { id: 101, schedule: { at: 'Tue Dec 22 11:00:00 GMT+02:00 2026' } },
    ] });
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope: 'https://mock.example|id:1',
      scheduled: { '101': `1:${remindAt}` },
      caughtUp: [],
      registrations: {},
    }));

    await expect(getLocalReminderStatus()).resolves.toMatchObject({
      registered: 1,
      nextAt: remindAt,
    });
  });

  it('reports pending and cancelling owned alarms in device status', async () => {
    const scope = 'https://mock.example|id:1';
    const scheduledAt = '2026-11-25T00:00:00Z';
    const pendingAt = '2026-11-26T00:00:00Z';
    const cancellingAt = '2026-11-27T00:00:00Z';
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope,
      scheduled: { '101': `1:${scheduledAt}` },
      pending: { '102': `2:${pendingAt}` },
      cancelling: { '103': `3:${cancellingAt}` },
      caughtUp: [],
      registrations: {},
    }));
    state.notifications.getPending.mockResolvedValueOnce({ notifications: [
      { id: 101, schedule: { at: new Date(scheduledAt) } },
      { id: 102, schedule: { at: new Date(pendingAt) } },
      { id: 103, schedule: { at: new Date(cancellingAt) } },
      { id: 999 },
    ] });
    const { getLocalReminderStatus } = await loadReminders();

    await expect(getLocalReminderStatus()).resolves.toMatchObject({
      registered: 3,
      nextAt: new Date(scheduledAt).toISOString(),
    });
  });

  it('opens Android exact-alarm settings and reports the returned state', async () => {
    state.notifications.changeExactNotificationSetting.mockResolvedValueOnce({ exact_alarm: 'denied' });
    const { openExactAlarmSettings } = await loadReminders();

    await expect(openExactAlarmSettings()).resolves.toBe('off');
    expect(state.notifications.changeExactNotificationSetting).toHaveBeenCalledTimes(1);
  });

  it('does not expose another identity alarm state', async () => {
    const { getLocalReminderStatus } = await loadReminders();
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope: 'https://mock.example|id:2',
      scheduled: { '4': '4:2026-11-25T00:00:00Z' },
      caughtUp: [],
    }));

    await expect(getLocalReminderStatus()).resolves.toMatchObject({ registered: 0, nextAt: null });
    expect(state.notifications.getPending).not.toHaveBeenCalled();
  });
});

describe('reminder failure handling', () => {
  it('cleans up a failed registration without acknowledging it or storing it', async () => {
    state.notifications.schedule.mockRejectedValueOnce(new Error('native failure'));
    const { notificationId, syncLocalReminders } = await loadReminders();

    await expect(syncLocalReminders([task(5, '2026-11-25T00:00:00Z')], Date.parse('2026-11-24T00:00:00Z'))).rejects.toThrow('native failure');
    expect(state.enqueueOfflineOp).not.toHaveBeenCalled();
    expect(state.notifications.cancel).toHaveBeenCalledWith({ notifications: [{ id: notificationId(5, 'https://mock.example|id:1') }] });
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).scheduled).toEqual({});
  });

  it('cancels alarms when phone reminders are disabled', async () => {
    const { notificationId, setLocalRemindersEnabled, syncLocalReminders } = await loadReminders();
    await syncLocalReminders([task(6, '2026-11-25T00:00:00Z')], Date.parse('2026-11-24T00:00:00Z'));

    await setLocalRemindersEnabled(false);

    expect(state.notifications.cancel).toHaveBeenCalledWith({ notifications: [{ id: notificationId(6, 'https://mock.example|id:1') }] });
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).scheduled).toEqual({});
    await expect(syncLocalReminders([task(6, '2026-11-25T00:00:00Z')])).resolves.toBe(0);
    expect(state.notifications.schedule).toHaveBeenCalledTimes(1);
  });

  it('rejects explicit cleanup and retains alarm ids when native cancellation fails', async () => {
    const failure = new Error('native cancellation unavailable');
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope: 'https://mock.example|id:1',
      scheduled: { '3': '3:2026-11-25T00:00:00Z' },
      caughtUp: [],
      registrations: {},
    }));
    state.notifications.cancel.mockRejectedValueOnce(failure);
    const { cancelLocalReminders } = await loadReminders();

    await expect(cancelLocalReminders()).rejects.toBe(failure);

    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scheduled: {},
      pending: {},
      cancelling: { '3': '3:2026-11-25T00:00:00Z' },
    });
  });

  it('persists cancellation intent before native cleanup begins', async () => {
    const key = '3:2026-11-25T00:00:00Z';
    let trackedDuringCancel: { scheduled?: Record<string, string>; pending?: Record<string, string>; cancelling?: Record<string, string> } | undefined;
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope: 'https://mock.example|id:1',
      scheduled: { '3': key },
      pending: {},
      cancelling: {},
      caughtUp: [],
      registrations: {},
    }));
    state.notifications.cancel.mockImplementationOnce(async () => {
      trackedDuringCancel = JSON.parse(state.preferences.get('donelog.local_reminders_state')!);
    });
    const { cancelLocalReminders } = await loadReminders();

    await cancelLocalReminders();

    expect(trackedDuringCancel).toMatchObject({ scheduled: {}, pending: {}, cancelling: { '3': key } });
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scheduled: {},
      pending: {},
      cancelling: {},
    });
  });

  it('rejects cleanup and retains alarm ids when cancellation state cannot be persisted', async () => {
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope: 'https://mock.example|id:1',
      scheduled: { '3': '3:2026-11-25T00:00:00Z' },
      caughtUp: [],
      registrations: {},
    }));
    state.failSetState = true;
    const { cancelLocalReminders } = await loadReminders();

    await expect(cancelLocalReminders()).rejects.toThrow('storage unavailable');

    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).scheduled).toEqual({ '3': '3:2026-11-25T00:00:00Z' });
  });

  it('rejects disabling reminders and retains alarm ids when cancellation fails', async () => {
    const failure = new Error('native cancellation unavailable');
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope: 'https://mock.example|id:1',
      scheduled: { '3': '3:2026-11-25T00:00:00Z' },
      caughtUp: [],
      registrations: {},
    }));
    state.notifications.cancel.mockRejectedValueOnce(failure);
    const { setLocalRemindersEnabled } = await loadReminders();

    await expect(setLocalRemindersEnabled(false)).rejects.toBe(failure);

    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scheduled: {},
      pending: {},
      cancelling: { '3': '3:2026-11-25T00:00:00Z' },
    });
  });
});

describe('overdue reminder catch-up', () => {
  it('retains a delivered overdue reminder when future alarms consume the catch-up window', async () => {
    const scope = 'https://mock.example|id:1';
    const overdue = task(7, '2026-11-23T10:00:00Z');
    const future = Array.from({ length: 200 }, (_, index) =>
      task(index + 1_000, new Date(Date.parse('2026-11-25T00:00:00Z') + index * 60_000).toISOString()));
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope,
      scheduled: {},
      pending: {},
      cancelling: {},
      caughtUp: [],
      handled: ['7:2026-11-23T10:00:00Z'],
      catchUpTimes: {},
      registrations: {},
      exact: 'on',
    }));
    const { syncLocalReminders } = await loadReminders();

    await syncLocalReminders([...future, overdue], Date.parse('2026-11-24T00:00:00Z'));
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).handled).toEqual([
      '7:2026-11-23T10:00:00Z',
    ]);

    const scheduleCount = state.notifications.schedule.mock.calls.length;
    await expect(syncLocalReminders([overdue], Date.parse('2026-11-24T00:01:00Z'))).resolves.toBe(0);
    expect(state.notifications.schedule).toHaveBeenCalledTimes(scheduleCount);
  });

  it('retains outstanding catch-up alarms when future reminders fill the scheduling window', async () => {
    const { notificationId, syncLocalReminders } = await loadReminders();
    const now = Date.parse('2026-11-24T00:00:00Z');
    const overdue = task(7, '2026-11-23T10:00:00Z');
    const future = Array.from({ length: 200 }, (_, index) =>
      task(index + 1_000, new Date(Date.parse('2026-11-25T00:00:00Z') + index * 60_000).toISOString()));

    await expect(syncLocalReminders([overdue], now)).resolves.toBe(1);
    state.notifications.cancel.mockClear();
    await expect(syncLocalReminders([...future, overdue], now + 1_500)).resolves.toBe(200);

    expect(state.notifications.cancel).not.toHaveBeenCalled();
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scheduled: {
        [notificationId(7, 'https://mock.example|id:1')]: '7:2026-11-23T10:00:00Z',
      },
      caughtUp: ['7:2026-11-23T10:00:00Z'],
    });

    const scheduleCount = state.notifications.schedule.mock.calls.length;
    const registrationId = JSON.parse(state.preferences.get('donelog.local_reminders_state')!).registrations['7:2026-11-23T10:00:00Z'];
    state.pending = state.pending.filter((notification) => notification.id !== notificationId(7, 'https://mock.example|id:1'));
    await expect(syncLocalReminders([...future, overdue], now + 2_500)).resolves.toBe(200);

    expect(state.notifications.schedule).toHaveBeenCalledTimes(scheduleCount + 1);
    expect(state.notifications.schedule.mock.calls.at(-1)?.[0].notifications).toEqual([
      expect.objectContaining({
        id: notificationId(7, 'https://mock.example|id:1'),
        extra: expect.objectContaining({ registrationId }),
      }),
    ]);
  });

  it('does not queue duplicate catch-up when the reminder arrives during reconciliation', async () => {
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    const scope = 'https://mock.example|id:1';
    const overdueAt = '2026-11-23T10:00:00Z';
    const futureAt = '2026-11-25T00:00:00Z';
    const now = Date.parse('2026-11-24T00:00:00Z');
    const { initLocalNotifications, notificationId, syncLocalReminders } = await loadReminders();
    const overdueId = notificationId(7, scope);
    const futureId = notificationId(8, scope);
    state.preferences.set('donelog.local_reminders_state', JSON.stringify({
      scope,
      scheduled: { [overdueId]: `7:${overdueAt}` },
      pending: {},
      cancelling: {},
      caughtUp: [],
      handled: [],
      catchUpTimes: {},
      registrations: {},
      exact: 'on',
    }));
    const nativeRead = deferred<{ notifications: Array<{ id: number; schedule?: { at?: Date | string } }> }>();
    state.notifications.getPending.mockReturnValueOnce(nativeRead.promise);
    initLocalNotifications();
    await vi.waitFor(() => expect(state.receivedListener).toBeTypeOf('function'));

    const syncing = syncLocalReminders([task(7, overdueAt), task(8, futureAt)], now);
    await vi.waitFor(() => expect(state.notifications.getPending).toHaveBeenCalledTimes(1));
    state.receivedListener!({ id: overdueId, extra: { taskId: 7, scope } });
    nativeRead.resolve({ notifications: [] });

    await expect(syncing).resolves.toBe(1);
    const scheduledIds = state.notifications.schedule.mock.calls
      .flatMap(([input]) => input.notifications.map((notification) => notification.id));
    expect(scheduledIds).toEqual([futureId]);
    expect(state.pending.map((notification) => notification.id)).toEqual([futureId]);
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).handled).toContain(`7:${overdueAt}`);
  });

  it('keeps a catch-up delivered while the native schedule call is in flight', async () => {
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    const acknowledgement = deferred<number>();
    state.enqueueOfflineOp.mockReturnValueOnce(acknowledgement.promise);
    state.notifications.schedule.mockImplementationOnce(async ({ notifications }) => {
      for (const notification of notifications) {
        state.receivedListener?.({
          id: notification.id,
          extra: {
            taskId: notification.extra.taskId,
            scope: notification.extra.scope,
            remindAt: notification.extra.remindAt,
            registrationId: notification.extra.registrationId,
          },
        });
      }
    });
    const { initLocalNotifications, syncLocalReminders } = await loadReminders();
    initLocalNotifications();
    await vi.waitFor(() => expect(state.receivedListener).toBeTypeOf('function'));
    const overdue = task(22, '2026-11-23T10:00:00Z');
    const now = Date.parse('2026-11-24T00:00:00Z');

    const syncing = syncLocalReminders([overdue], now);
    await vi.waitFor(() => expect(state.enqueueOfflineOp).toHaveBeenCalledTimes(1));
    acknowledgement.resolve(1);
    await expect(syncing).resolves.toBe(1);
    await vi.waitFor(() => expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).handled).toContain(
      '22:2026-11-23T10:00:00Z',
    ));
    await expect(syncLocalReminders([overdue], now + 60_000)).resolves.toBe(0);
    expect(state.notifications.schedule).toHaveBeenCalledTimes(1);
  });

  it('keeps an immediately delivered catch-up handled when acknowledgement rollback runs', async () => {
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    state.enqueueOfflineOp.mockRejectedValueOnce(new Error('storage unavailable'));
    state.notifications.schedule.mockImplementationOnce(async ({ notifications }) => {
      for (const notification of notifications) {
        state.pending.push({ id: notification.id, schedule: { at: new Date(notification.schedule.at) } });
        state.receivedListener?.({
          id: notification.id,
          extra: {
            taskId: notification.extra.taskId,
            scope: notification.extra.scope,
            remindAt: notification.extra.remindAt,
            registrationId: notification.extra.registrationId,
          },
        });
      }
    });
    const { initLocalNotifications, syncLocalReminders } = await loadReminders();
    initLocalNotifications();
    await vi.waitFor(() => expect(state.receivedListener).toBeTypeOf('function'));
    const overdue = task(21, '2026-11-23T10:00:00Z');
    const now = Date.parse('2026-11-24T00:00:00Z');

    await expect(syncLocalReminders([overdue], now)).rejects.toThrow('storage unavailable');
    await vi.waitFor(() => expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).handled).toContain(
      '21:2026-11-23T10:00:00Z',
    ));
    await expect(syncLocalReminders([overdue], now + 60_000)).resolves.toBe(0);
    expect(state.notifications.schedule).toHaveBeenCalledTimes(1);
  });

  it('reuses a catch-up registration after acknowledgement rollback and accepts its delayed receipt', async () => {
    state.enqueueOfflineOp.mockRejectedValueOnce(new Error('storage unavailable'));
    const { notificationId, syncLocalReminders } = await loadReminders();
    const now = Date.parse('2026-11-24T00:00:00Z');
    const overdue = task(23, '2026-11-23T10:00:00Z');
    const id = notificationId(23, 'https://mock.example|id:1');
    const key = '23:2026-11-23T10:00:00Z';

    await expect(syncLocalReminders([overdue], now)).rejects.toThrow('storage unavailable');
    const registrationId = state.notifications.schedule.mock.calls[0][0].notifications[0].extra.registrationId!;
    await expect(syncLocalReminders([overdue], now + 1_000)).resolves.toBe(1);

    expect(state.notifications.schedule.mock.calls[1][0].notifications[0].extra.registrationId).toBe(registrationId);
    state.pending = state.pending.filter((notification) => notification.id !== id);
    state.deliveryReceipts.push({
      receiptId: `${id}:${registrationId}`,
      id,
      taskId: 23,
      scope: 'https://mock.example|id:1',
      remindAt: '2026-11-23T10:00:00Z',
      registrationId,
      deliveredAt: new Date(now + 2_000).toISOString(),
    });

    await expect(syncLocalReminders([overdue], now + 2_000)).resolves.toBe(0);

    expect(state.notifications.schedule).toHaveBeenCalledTimes(2);
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).handled).toContain(key);
    expect(state.deliveryReceipts).toEqual([]);
  });

  it('fires an overdue reminder immediately once instead of rescheduling it on every sync', async () => {
    const { notificationId, syncLocalReminders } = await loadReminders();
    const now = Date.parse('2026-11-24T00:00:00Z');
    const overdue = task(11, '2026-11-23T10:00:00Z');

    await expect(syncLocalReminders([overdue], now)).resolves.toBe(1);
    await expect(syncLocalReminders([overdue], now + 60_000)).resolves.toBe(0);

    expect(state.notifications.schedule).toHaveBeenCalledTimes(1);
    const notification = state.notifications.schedule.mock.calls[0][0].notifications[0];
    expect(notification).toMatchObject({
      id: notificationId(11, 'https://mock.example|id:1'),
      title: 'Task 11',
      extra: { taskId: 11, scope: 'https://mock.example|id:1' },
    });
    expect(Date.parse(notification.schedule.at.toISOString())).toBe(now);
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!).caughtUp).toEqual(['11:2026-11-23T10:00:00Z']);
  });

  it('keeps elapsed staggered catch-up alarms outstanding until delivery', async () => {
    const { notificationId, syncLocalReminders } = await loadReminders();
    const now = Date.parse('2026-11-24T00:00:00Z');
    const overdue = [
      task(11, '2026-11-23T10:00:00Z'),
      task(12, '2026-11-23T11:00:00Z'),
    ];

    await expect(syncLocalReminders(overdue, now)).resolves.toBe(2);
    state.notifications.cancel.mockClear();
    await expect(syncLocalReminders(overdue, now + 500)).resolves.toBe(0);
    await expect(syncLocalReminders(overdue, now + 1_500)).resolves.toBe(0);

    expect(state.notifications.cancel).not.toHaveBeenCalled();
    expect(state.notifications.schedule).toHaveBeenCalledTimes(1);
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scheduled: {
        [notificationId(11, 'https://mock.example|id:1')]: '11:2026-11-23T10:00:00Z',
        [notificationId(12, 'https://mock.example|id:1')]: '12:2026-11-23T11:00:00Z',
      },
      caughtUp: ['11:2026-11-23T10:00:00Z', '12:2026-11-23T11:00:00Z'],
      catchUpTimes: {
        '11:2026-11-23T10:00:00Z': new Date(now).toISOString(),
        '12:2026-11-23T11:00:00Z': new Date(now + 1_000).toISOString(),
      },
    });
  });

  it('re-registers a waiting catch-up alarm that the OS dropped', async () => {
    const { notificationId, syncLocalReminders } = await loadReminders();
    const now = Date.parse('2026-11-24T00:00:00Z');
    const overdue = [
      task(11, '2026-11-23T10:00:00Z'),
      task(12, '2026-11-23T11:00:00Z'),
    ];

    await expect(syncLocalReminders(overdue, now)).resolves.toBe(2);
    state.pending.splice(1, 1);
    await expect(syncLocalReminders(overdue, now + 500)).resolves.toBe(0);

    expect(state.notifications.schedule).toHaveBeenCalledTimes(2);
    expect(state.pending).toContainEqual({
      id: notificationId(12, 'https://mock.example|id:1'),
      schedule: { at: new Date(now + 1_000) },
    });
  });

  it('re-arms an elapsed catch-up alarm the OS dropped with its existing registration', async () => {
    const { notificationId, syncLocalReminders } = await loadReminders();
    const now = Date.parse('2026-11-24T00:00:00Z');
    const overdue = [
      task(11, '2026-11-23T10:00:00Z'),
      task(12, '2026-11-23T11:00:00Z'),
    ];

    await expect(syncLocalReminders(overdue, now)).resolves.toBe(2);
    const id = notificationId(11, 'https://mock.example|id:1');
    const key = '11:2026-11-23T10:00:00Z';
    const registrationId = JSON.parse(state.preferences.get('donelog.local_reminders_state')!).registrations[key];
    const acknowledgementId = state.enqueueOfflineOp.mock.calls[0][1];
    state.pending.splice(0, 1);

    await expect(syncLocalReminders(overdue, now + 1_500)).resolves.toBe(0);

    expect(state.notifications.schedule).toHaveBeenCalledTimes(2);
    expect(state.notifications.schedule.mock.calls[1][0].notifications).toEqual([
      expect.objectContaining({
        id,
        extra: expect.objectContaining({ registrationId }),
        schedule: { at: new Date(now + 1_500), allowWhileIdle: true },
      }),
    ]);
    expect(state.enqueueOfflineOp.mock.calls.at(-1)?.[1]).toBe(acknowledgementId);
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scheduled: { [id]: key },
      caughtUp: ['11:2026-11-23T10:00:00Z', '12:2026-11-23T11:00:00Z'],
      catchUpTimes: { [key]: new Date(now + 1_500).toISOString() },
      registrations: { [key]: registrationId },
    });
  });

  it('consumes delayed catch-up delivery evidence instead of re-arming the reminder', async () => {
    const { notificationId, syncLocalReminders } = await loadReminders();
    const now = Date.parse('2026-11-24T00:00:00Z');
    const overdue = [
      task(11, '2026-11-23T10:00:00Z'),
      task(12, '2026-11-23T11:00:00Z'),
    ];

    await expect(syncLocalReminders(overdue, now)).resolves.toBe(2);
    const id = notificationId(11, 'https://mock.example|id:1');
    const key = '11:2026-11-23T10:00:00Z';
    const registrationId = JSON.parse(state.preferences.get('donelog.local_reminders_state')!).registrations[key];
    state.pending.splice(0, 1);
    state.deliveryReceipts.push({
      receiptId: `${id}:${registrationId}`,
      id,
      taskId: 11,
      scope: 'https://mock.example|id:1',
      remindAt: '2026-11-23T10:00:00Z',
      registrationId,
      deliveredAt: new Date(now + 1_500).toISOString(),
    });

    await expect(syncLocalReminders(overdue, now + 1_500)).resolves.toBe(0);

    expect(state.notifications.schedule).toHaveBeenCalledTimes(1);
    expect(state.notifications.cancel).not.toHaveBeenCalled();
    expect(JSON.parse(state.preferences.get('donelog.local_reminders_state')!)).toMatchObject({
      scheduled: { [notificationId(12, 'https://mock.example|id:1')]: '12:2026-11-23T11:00:00Z' },
      caughtUp: ['12:2026-11-23T11:00:00Z'],
      handled: [key],
    });
    expect(state.deliveryReceipts).toEqual([]);
  });

  it('does not catch up closed tasks or disabled reminders', async () => {
    const { syncLocalReminders } = await loadReminders();
    const now = Date.parse('2026-11-24T00:00:00Z');

    await expect(syncLocalReminders([
      task(1, '2026-11-23T10:00:00Z', { status: 'done' }),
      task(2, '2026-11-23T10:00:00Z', { reminder_enabled: false }),
    ], now)).resolves.toBe(0);
    expect(state.notifications.schedule).not.toHaveBeenCalled();
  });

  it('tracks catch-up alarms so logout cancellation includes them', async () => {
    const { cancelLocalReminders, notificationId, syncLocalReminders } = await loadReminders();
    await syncLocalReminders([task(12, '2026-11-23T10:00:00Z')], Date.parse('2026-11-24T00:00:00Z'));
    state.notifications.cancel.mockClear();

    await cancelLocalReminders();

    expect(state.notifications.cancel).toHaveBeenCalledWith({ notifications: [{ id: notificationId(12, 'https://mock.example|id:1') }] });
  });
});
