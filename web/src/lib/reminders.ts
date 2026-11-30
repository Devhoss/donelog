import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';
import { isNative } from './native';
import { captureOfflineIdentity, enqueueOfflineOp, isCurrentOfflineIdentity } from './offline';
import type { OfflineIdentitySnapshot } from './offline';
import type { Task } from './types';

const LEGACY_ENABLED_KEY = 'donelog.local_reminders';
const STATE_KEY = 'donelog.local_reminders_state';
const CHANNEL_ID = 'donelog-reminders';
const MAX_SCHEDULED = 200;
const HORIZON_MS = 60 * 24 * 60 * 60 * 1000;
const GRACE_MS = 5_000;
const CATCH_UP_SPACING_MS = 1_000;

type ScheduledMap = Record<string, string>;

interface ReminderState {
  scope: string | null;
  scheduled: ScheduledMap;
  pending: ScheduledMap;
  cancelling: ScheduledMap;
  caughtUp: string[];
  handled: string[];
  catchUpTimes: Record<string, string>;
  registrations: Record<string, string>;
  exact?: ExactAlarmState;
  lastChecked?: string;
}

export type ExactAlarmState = 'on' | 'off' | 'unknown';

export interface LocalReminderStatus {
  registered: number;
  nextAt: string | null;
  exact: ExactAlarmState;
  lastChecked: string | null;
}

export interface PlannedReminder {
  id: number;
  taskId: number;
  title: string;
  body: string;
  at: string;
}

export function notificationId(taskId: number, scope = ''): number {
  let hash = 2_166_136_261;
  for (const char of scope) hash = Math.imul(hash ^ char.charCodeAt(0), 16_777_619);
  const n = ((Math.abs(Math.trunc(taskId)) ^ hash) >>> 0) % 2_147_483_647;
  return n === 0 ? 1 : n;
}

function describe(task: Task): string {
  const bits: string[] = [];
  if (task.due_at) bits.push(task.due_time ? `Due ${task.due_at} · ${task.due_time}` : `Due ${task.due_at}`);
  if (task.location) bits.push(task.location);
  if (!bits.length) bits.push('A task is waiting in DoneLog.');
  return bits.join(' · ');
}

function reminderKey(taskId: number, remindAt: string): string {
  return `${taskId}:${remindAt}`;
}

export function planReminders(tasks: Task[], now = Date.now(), limit = MAX_SCHEDULED): PlannedReminder[] {
  const out: PlannedReminder[] = [];
  for (const t of tasks) {
    if (t.status !== 'open' && t.status !== 'deferred') continue;
    if (!t.reminder_enabled || !t.remind_at) continue;
    const at = Date.parse(t.remind_at);
    if (!Number.isFinite(at) || at <= now + GRACE_MS || at > now + HORIZON_MS) continue;
    out.push({ id: notificationId(t.id), taskId: t.id, title: t.title || 'Reminder', body: describe(t), at: t.remind_at });
  }
  out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return out.slice(0, limit);
}

function planCatchUp(tasks: Task[], now: number, limit = MAX_SCHEDULED): PlannedReminder[] {
  return tasks
    .filter((task) => {
      if (task.status !== 'open' && task.status !== 'deferred') return false;
      if (!task.reminder_enabled || !task.remind_at) return false;
      const at = Date.parse(task.remind_at);
      return Number.isFinite(at) && at <= now + GRACE_MS;
    })
    .sort((a, b) => Date.parse(a.remind_at!) - Date.parse(b.remind_at!))
    .slice(0, limit)
    .map((task) => ({
      id: notificationId(task.id),
      taskId: task.id,
      title: task.title || 'Reminder',
      body: describe(task),
      at: task.remind_at!,
    }));
}

function emptyState(scope: string | null = null): ReminderState {
  return { scope, scheduled: {}, pending: {}, cancelling: {}, caughtUp: [], handled: [], catchUpTimes: {}, registrations: {} };
}

function reminderMap(value: unknown): ScheduledMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([id, key]) =>
    Number.isSafeInteger(Number(id)) && Number(id) > 0 && typeof key === 'string'));
}

function stringMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, item]) => typeof item === 'string'));
}

function scheduledAtMillis(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  return typeof value === 'string' ? Date.parse(value) : Number.NaN;
}

async function readState(): Promise<ReminderState> {
  const { value } = await Preferences.get({ key: STATE_KEY });
  if (!value) return emptyState();
  const parsed = JSON.parse(value) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid reminder state');
  if ('scheduled' in parsed && parsed.scheduled && typeof parsed.scheduled === 'object') {
    const state = parsed as Partial<ReminderState>;
    return {
      scope: typeof state.scope === 'string' || state.scope === null ? state.scope : null,
      scheduled: reminderMap(state.scheduled),
      pending: reminderMap(state.pending),
      cancelling: reminderMap(state.cancelling),
      caughtUp: Array.isArray(state.caughtUp) ? state.caughtUp.filter((key): key is string => typeof key === 'string') : [],
      handled: Array.isArray(state.handled) ? state.handled.filter((key): key is string => typeof key === 'string') : [],
      catchUpTimes: stringMap(state.catchUpTimes),
      registrations: stringMap(state.registrations),
      exact: state.exact === 'on' || state.exact === 'off' ? state.exact : 'unknown',
      lastChecked: typeof state.lastChecked === 'string' ? state.lastChecked : undefined,
    };
  }
  return { scope: null, scheduled: reminderMap(parsed), pending: {}, cancelling: {}, caughtUp: [], handled: [], catchUpTimes: {}, registrations: {} };
}

async function writeState(state: ReminderState, required = false): Promise<void> {
  try {
    await Preferences.setSync({ key: STATE_KEY, value: JSON.stringify(state) });
  } catch (error) {
    if (required) throw error;
    /* The native alarms remain authoritative until the next reconciliation. */
  }
}

const enabledPreferences = new Map<string, boolean>();

function enabledKey(scope: string): string {
  return `${LEGACY_ENABLED_KEY}:${scope}`;
}

export async function isLocalRemindersEnabled(expected: OfflineIdentitySnapshot | null = captureOfflineIdentity()): Promise<boolean> {
  if (!expected || !isCurrentOfflineIdentity(expected)) return false;
  const cached = enabledPreferences.get(expected.scope);
  if (cached !== undefined) return cached;
  try {
    const key = enabledKey(expected.scope);
    const { value } = await Preferences.get({ key });
    if (!isCurrentOfflineIdentity(expected)) return false;
    const enabled = value === null ? true : value === 'on';
    enabledPreferences.set(expected.scope, enabled);
    return enabled;
  } catch {
    return false;
  }
}

let reminderQueue: Promise<unknown> = Promise.resolve();
const inFlightIds = new Set<number>();
let needsAlarmVerification = true;

interface ReminderNotificationPayload {
  id?: unknown;
  extra?: { taskId?: unknown; scope?: unknown; remindAt?: unknown; registrationId?: unknown };
}

interface ReminderDeliveryReceipt {
  receiptId?: unknown;
  id?: unknown;
  taskId?: unknown;
  scope?: unknown;
  remindAt?: unknown;
  registrationId?: unknown;
  deliveredAt?: unknown;
}

interface PendingHandledNotification {
  notification: ReminderNotificationPayload;
  key?: string;
}

const pendingHandledNotifications = new Map<string, PendingHandledNotification>();

function serialize<T>(work: () => Promise<T>): Promise<T> {
  const result = reminderQueue.then(work, work);
  reminderQueue = result.catch(() => {});
  return result;
}

function pendingHandledKey(notification: ReminderNotificationPayload): string {
  return [notification?.id, notification?.extra?.scope, notification?.extra?.taskId, notification?.extra?.registrationId]
    .map((value) => typeof value === 'string' || typeof value === 'number' ? String(value) : '')
    .join('|');
}

function applyReminderHandled(
  state: ReminderState,
  notification: ReminderNotificationPayload,
  identity: OfflineIdentitySnapshot,
): { state: ReminderState; key: string } | null {
  const deliveredId = Number(notification?.id);
  const taskId = Number(notification?.extra?.taskId);
  const scope = notification?.extra?.scope;
  if (!Number.isSafeInteger(deliveredId) || deliveredId <= 0) return null;
  if (!Number.isSafeInteger(taskId) || taskId <= 0 || scope !== identity.scope) return null;
  const trackedKey = state.scheduled[String(deliveredId)]
    ?? state.pending[String(deliveredId)]
    ?? state.cancelling[String(deliveredId)];
  const remindAt = notification?.extra?.remindAt;
  const key = typeof remindAt === 'string' && Number.isFinite(Date.parse(remindAt))
    ? reminderKey(taskId, remindAt)
    : trackedKey;
  if (!key || !key.startsWith(`${taskId}:`)) return null;
  const registrationId = notification?.extra?.registrationId;
  const expectedRegistration = state.registrations[key];
  if (typeof registrationId === 'string' && expectedRegistration && registrationId !== expectedRegistration) return null;
  if (typeof registrationId !== 'string' && expectedRegistration) return null;

  const idKey = String(deliveredId);
  const alreadyHandled = state.handled.includes(key)
    && state.scheduled[idKey] !== key
    && state.pending[idKey] !== key
    && state.cancelling[idKey] !== key
    && !state.caughtUp.includes(key)
    && !state.catchUpTimes[key];
  if (alreadyHandled) return { state, key };

  const scheduled = { ...state.scheduled };
  const pending = { ...state.pending };
  const cancelling = { ...state.cancelling };
  if (scheduled[String(deliveredId)] === key) delete scheduled[String(deliveredId)];
  if (pending[String(deliveredId)] === key) delete pending[String(deliveredId)];
  if (cancelling[String(deliveredId)] === key) delete cancelling[String(deliveredId)];
  const catchUpTimes = { ...state.catchUpTimes };
  delete catchUpTimes[key];
  return {
    key,
    state: {
      ...state,
      scheduled,
      pending,
      cancelling,
      caughtUp: state.caughtUp.filter((item) => item !== key),
      handled: [...new Set([...state.handled, key])],
      catchUpTimes,
    },
  };
}

function applyPendingHandled(state: ReminderState, identity: OfflineIdentitySnapshot): ReminderState {
  let next = state;
  for (const pending of pendingHandledNotifications.values()) {
    const applied = applyReminderHandled(next, pending.notification, identity);
    if (!applied) continue;
    next = applied.state;
    pending.key = applied.key;
  }
  return next;
}

async function consumeDeliveryReceipts(
  state: ReminderState,
  identity: OfflineIdentitySnapshot,
  acknowledged: Set<string>,
): Promise<ReminderState> {
  if (typeof LocalNotifications.getDeliveryReceipts !== 'function') return state;
  let receipts: ReminderDeliveryReceipt[];
  try {
    const result = await LocalNotifications.getDeliveryReceipts();
    receipts = Array.isArray(result?.receipts) ? result.receipts : [];
  } catch (error) {
    if (!isCurrentOfflineIdentity(identity)) return state;
    throw error;
  }
  if (!isCurrentOfflineIdentity(identity)) return state;

  let next = applyPendingHandled(state, identity);
  for (const receipt of receipts) {
    if (typeof receipt?.receiptId !== 'string' || !receipt.receiptId) continue;
    const applied = applyReminderHandled(next, {
      id: receipt.id,
      extra: {
        taskId: receipt.taskId,
        scope: receipt.scope,
        remindAt: receipt.remindAt,
        registrationId: receipt.registrationId,
      },
    }, identity);
    if (!applied) continue;
    next = applied.state;
    acknowledged.add(receipt.receiptId);
  }
  if (next !== state) {
    if (!isCurrentOfflineIdentity(identity)) return state;
    await writeState(next, true);
    clearPersistedPendingHandled(next);
  }
  return next;
}

function clearPersistedPendingHandled(state: ReminderState): void {
  for (const [id, pending] of pendingHandledNotifications) {
    if (pending.key && state.handled.includes(pending.key)) pendingHandledNotifications.delete(id);
  }
}

async function cancelIds(ids: Iterable<number>, strict = false): Promise<void> {
  const unique = [...new Set(ids)].filter((id) => Number.isSafeInteger(id) && id > 0);
  if (!unique.length) return;
  try {
    await LocalNotifications.cancel({ notifications: unique.map((id) => ({ id })) });
  } catch (error) {
    if (strict) throw error;
    /* The alarm may already have fired or been removed by the OS. */
  }
}

function trackedIds(state: ReminderState): number[] {
  return [...new Set([
    ...Object.keys(state.scheduled),
    ...Object.keys(state.pending),
    ...Object.keys(state.cancelling),
  ].map(Number))].filter((id) => Number.isSafeInteger(id) && id > 0);
}

function cancellationIntent(state: ReminderState, ids: Iterable<number>): ReminderState {
  const scheduled = { ...state.scheduled };
  const pending = { ...state.pending };
  const cancelling = { ...state.cancelling };
  for (const id of new Set(ids)) {
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const key = cancelling[String(id)] ?? pending[String(id)] ?? scheduled[String(id)] ?? '';
    delete scheduled[String(id)];
    delete pending[String(id)];
    cancelling[String(id)] = key;
  }
  return { ...state, scheduled, pending, cancelling };
}

function cancellationComplete(state: ReminderState, ids: Iterable<number>): ReminderState {
  const scheduled = { ...state.scheduled };
  const pending = { ...state.pending };
  const cancelling = { ...state.cancelling };
  for (const id of new Set(ids)) {
    delete scheduled[String(id)];
    delete pending[String(id)];
    delete cancelling[String(id)];
  }
  return { ...state, scheduled, pending, cancelling };
}

async function cancelTracked(state: ReminderState, ids: Iterable<number>): Promise<ReminderState> {
  const unique = [...new Set(ids)].filter((id) => Number.isSafeInteger(id) && id > 0);
  if (!unique.length) return state;
  const intent = cancellationIntent(state, unique);
  await writeState(intent, true);
  await cancelIds(unique, true);
  const complete = cancellationComplete(intent, unique);
  await writeState(complete, true);
  return complete;
}

function canCancelIdentity(expected: OfflineIdentitySnapshot | null): expected is OfflineIdentitySnapshot {
  if (!expected) return false;
  return captureOfflineIdentity() === null || isCurrentOfflineIdentity(expected);
}

async function cancelAll(expected: OfflineIdentitySnapshot | null, strict = false): Promise<void> {
  if (!isNative() || !canCancelIdentity(expected)) return;
  const state = await readState();
  if (!canCancelIdentity(expected)) return;
  if (state.scope !== null && state.scope !== expected.scope) return;
  const ids = [...new Set([...trackedIds(state), ...inFlightIds])];
  if (ids.length) {
    const intent = cancellationIntent(state, ids);
    try {
      await writeState(intent, true);
    } catch (error) {
      if (strict) throw error;
      return;
    }
    if (!canCancelIdentity(expected)) return;
    try {
      await cancelIds(ids, true);
    } catch (error) {
      if (strict) throw error;
      return;
    }
    if (!canCancelIdentity(expected)) return;
  }
  await writeState(emptyState(expected.scope), strict);
}

export async function cancelLocalReminders(expected: OfflineIdentitySnapshot | null = captureOfflineIdentity()): Promise<void> {
  return serialize(() => cancelAll(expected, true));
}

export async function setLocalRemindersEnabled(on: boolean, expected: OfflineIdentitySnapshot | null = captureOfflineIdentity()): Promise<void> {
  return serialize(async () => {
    if (!expected || !isCurrentOfflineIdentity(expected)) return;
    await Preferences.set({ key: enabledKey(expected.scope), value: on ? 'on' : 'off' });
    if (!isCurrentOfflineIdentity(expected)) return;
    enabledPreferences.set(expected.scope, on);
    if (!on) await cancelAll(expected, true);
  });
}

export type ReminderPermission = 'granted' | 'denied' | 'prompt';

export async function reminderPermission(): Promise<ReminderPermission> {
  if (!isNative()) return 'denied';
  try {
    const p = await LocalNotifications.checkPermissions();
    if (p.display === 'granted') return 'granted';
    if (p.display === 'denied') return 'denied';
    return 'prompt';
  } catch {
    return 'prompt';
  }
}

export async function requestReminderPermission(): Promise<ReminderPermission> {
  if (!isNative()) return 'denied';
  try {
    const p = await LocalNotifications.requestPermissions();
    return p.display === 'granted' ? 'granted' : p.display === 'denied' ? 'denied' : 'prompt';
  } catch {
    return 'denied';
  }
}

async function exactAlarmSetting(): Promise<ExactAlarmState> {
  if (!isNative() || typeof LocalNotifications.checkExactNotificationSetting !== 'function') return 'unknown';
  try {
    const status = await LocalNotifications.checkExactNotificationSetting();
    return status.exact_alarm === 'granted' ? 'on' : 'off';
  } catch {
    return 'unknown';
  }
}

export async function openExactAlarmSettings(): Promise<ExactAlarmState> {
  if (!isNative() || typeof LocalNotifications.changeExactNotificationSetting !== 'function') return 'unknown';
  try {
    const status = await LocalNotifications.changeExactNotificationSetting();
    return status.exact_alarm === 'granted' ? 'on' : 'off';
  } catch {
    return 'unknown';
  }
}

async function readStatus(identity: OfflineIdentitySnapshot | null): Promise<LocalReminderStatus> {
  const empty = (): LocalReminderStatus => ({ registered: 0, nextAt: null, exact: 'unknown', lastChecked: null });
  if (!isNative() || !identity || !isCurrentOfflineIdentity(identity)) return empty();
  const state = await readState();
  if (state.scope !== identity.scope || !isCurrentOfflineIdentity(identity)) return empty();
  const [exact, pending] = await Promise.all([exactAlarmSetting(), LocalNotifications.getPending().catch(() => null)]);
  if (!isCurrentOfflineIdentity(identity)) return empty();
  const owned = new Set(trackedIds(state));
  const alarms = pending?.notifications.filter((notification) => owned.has(notification.id)) ?? [];
  const times = alarms.map((notification) => scheduledAtMillis(notification.schedule?.at))
    .filter((time) => Number.isFinite(time));
  const next = times.length ? new Date(Math.min(...times)).toISOString() : null;
  const lastChecked = new Date().toISOString();
  await writeState({ ...state, exact, lastChecked });
  return { registered: alarms.length, nextAt: next, exact, lastChecked };
}

export async function getLocalReminderStatus(): Promise<LocalReminderStatus> {
  const identity = captureOfflineIdentity();
  return serialize(() => readStatus(identity));
}

let channelReady = false;
let permissionAsked = false;

async function ensureChannel(): Promise<void> {
  if (channelReady) return;
  channelReady = true;
  try {
    await LocalNotifications.createChannel({
      id: CHANNEL_ID,
      name: 'Task reminders',
      description: 'Per-task reminders, scheduled on this phone.',
      importance: 4,
      visibility: 1,
      vibration: true,
      lights: true,
    });
  } catch {
    /* The channel may already exist. */
  }
}

async function acknowledge(taskId: number, remindAt: string, registrationId: string): Promise<void> {
  const clientOpId = `reminder-ack:${taskId}:${Math.trunc(Date.parse(remindAt) / 1000)}:${registrationId}`;
  await enqueueOfflineOp({
    type: 'reminder-ack',
    taskId,
    remindAt,
    clientOpId,
  }, clientOpId);
}

function newRegistrationId(): string {
  return crypto.randomUUID();
}

async function reconcile(tasks: Task[], now: number, identity: OfflineIdentitySnapshot): Promise<number> {
  const current = () => isCurrentOfflineIdentity(identity);
  if (!current()) return 0;
  let state = await readState();
  if (!current()) return 0;
  if (state.scope !== identity.scope) {
    const foreignIds = trackedIds(state);
    if (foreignIds.length) {
      state = await cancelTracked(state, foreignIds);
      if (!current()) return 0;
      await writeState(emptyState(identity.scope), true);
      if (!current()) return 0;
    }
    state = emptyState(identity.scope);
  }
  if (!(await isLocalRemindersEnabled(identity))) {
    if (current()) await cancelAll(identity);
    return 0;
  }
  if (!current()) return 0;
  let perm = await reminderPermission();
  if (!current()) return 0;
  if (perm === 'prompt' && !permissionAsked) {
    permissionAsked = true;
    perm = await requestReminderPermission();
    if (!current()) return 0;
  }
  if (perm !== 'granted') return 0;
  const exact = await exactAlarmSetting();
  if (!current()) return 0;
  await ensureChannel();
  if (!current()) return 0;
  state = applyPendingHandled(state, identity);
  const acknowledgedReceipts = new Set<string>();
  state = await consumeDeliveryReceipts(state, identity, acknowledgedReceipts);
  if (!current()) return 0;
  state = applyPendingHandled(state, identity);

  const planned = planReminders(tasks, now).map((reminder) => ({
    ...reminder,
    id: notificationId(reminder.taskId, identity.scope),
  }));
  const allOverdue = planCatchUp(tasks, now, tasks.length).map((reminder) => ({
    ...reminder,
    id: notificationId(reminder.taskId, identity.scope),
  }));
  const overdue = allOverdue.slice(0, MAX_SCHEDULED - planned.length);
  const cancellingIds = Object.keys(state.cancelling).map(Number);
  if (cancellingIds.length) {
    state = await cancelTracked(state, cancellingIds);
    if (!current()) return 0;
  }

  const desired: ScheduledMap = {};
  for (const reminder of planned) desired[String(reminder.id)] = reminderKey(reminder.taskId, reminder.at);
  const eligibleOverdue = new Set(allOverdue.map((reminder) => reminderKey(reminder.taskId, reminder.at)));
  const relevantReminderKeys = new Set(tasks
    .filter((task) => (task.status === 'open' || task.status === 'deferred') && task.reminder_enabled && task.remind_at)
    .map((task) => reminderKey(task.id, task.remind_at!)));
  let caughtUp = state.caughtUp.filter((key) => eligibleOverdue.has(key));
  let handled = state.handled.filter((key) => relevantReminderKeys.has(key));
  let freshCatchUp = overdue.filter((reminder) =>
    !caughtUp.includes(reminderKey(reminder.taskId, reminder.at))
    && !handled.includes(reminderKey(reminder.taskId, reminder.at)));
  let outstandingCatchUpKeys = new Set(caughtUp);
  const retainedKeys = new Set([
    ...Object.values(desired),
    ...handled,
    ...freshCatchUp.map((reminder) => reminderKey(reminder.taskId, reminder.at)),
    ...caughtUp,
  ]);
  const active = { ...state.scheduled, ...state.pending };
  const stale = [...new Set([...Object.keys(state.scheduled), ...Object.keys(state.pending)].map(Number))]
    .filter((id) => !retainedKeys.has(active[String(id)]));
  if (stale.length) {
    state = await cancelTracked(state, stale);
    if (!current()) return 0;
  }
  for (const [id, key] of Object.entries(state.scheduled)) {
    if (outstandingCatchUpKeys.has(key) || handled.includes(key)) desired[id] = key;
  }

  const pendingNative = Object.keys(desired).length
    ? await LocalNotifications.getPending()
    : { notifications: [] };
  if (!current()) return 0;
  const beforeReceiptRecheck = state;
  state = await consumeDeliveryReceipts(state, identity, acknowledgedReceipts);
  if (!current()) return 0;
  const deliveredDuringNativeRead = applyPendingHandled(state, identity);
  if (deliveredDuringNativeRead !== state) state = deliveredDuringNativeRead;
  if (state !== beforeReceiptRecheck) {
    caughtUp = state.caughtUp.filter((key) => eligibleOverdue.has(key));
    handled = state.handled.filter((key) => relevantReminderKeys.has(key));
    freshCatchUp = overdue.filter((reminder) =>
      !caughtUp.includes(reminderKey(reminder.taskId, reminder.at))
      && !handled.includes(reminderKey(reminder.taskId, reminder.at)));
    outstandingCatchUpKeys = new Set(caughtUp);
    for (const [id, key] of Object.entries(desired)) {
      if (handled.includes(key)) delete desired[id];
    }
  }
  if (acknowledgedReceipts.size && current()) {
    try {
      await LocalNotifications.clearDeliveryReceipts({ receiptIds: [...acknowledgedReceipts] });
    } catch {
      // Handled state is already durable; the next reconciliation retries this idempotently.
    }
  }
  const nativeTimes = new Map(pendingNative.notifications.map((notification) => [
    notification.id,
    scheduledAtMillis(notification.schedule?.at),
  ]));
  const trackedCatchUpReminders = allOverdue.filter((reminder) =>
    outstandingCatchUpKeys.has(reminderKey(reminder.taskId, reminder.at)));
  const expectedNativeTime = (reminder: (typeof overdue)[number]): number =>
    Date.parse(outstandingCatchUpKeys.has(reminderKey(reminder.taskId, reminder.at))
      ? state.catchUpTimes[reminderKey(reminder.taskId, reminder.at)]
      : reminder.at);
  const fresh = [...planned, ...trackedCatchUpReminders].filter((reminder) =>
    needsAlarmVerification
    || state.pending[String(reminder.id)] === desired[String(reminder.id)]
    || state.scheduled[String(reminder.id)] !== desired[String(reminder.id)]
    || nativeTimes.get(reminder.id) !== expectedNativeTime(reminder)
    || state.exact !== exact);
  const freshPlanned = fresh.filter((reminder) =>
    !outstandingCatchUpKeys.has(reminderKey(reminder.taskId, reminder.at)));
  const rearmedCatchUp = fresh.filter((reminder) =>
    outstandingCatchUpKeys.has(reminderKey(reminder.taskId, reminder.at)));
  const sources = [...fresh, ...freshCatchUp];
  const catchUpScheduleKeys = new Set([
    ...freshCatchUp.map((reminder) => reminderKey(reminder.taskId, reminder.at)),
    ...rearmedCatchUp.map((reminder) => reminderKey(reminder.taskId, reminder.at)),
  ]);
  const staggeredCatchUp = allOverdue
    .filter((reminder) => catchUpScheduleKeys.has(reminderKey(reminder.taskId, reminder.at)))
    .map((reminder, index) => {
      const key = reminderKey(reminder.taskId, reminder.at);
      const previousAt = Date.parse(state.catchUpTimes[key] ?? '');
      return {
        reminder,
        at: new Date(previousAt > now ? previousAt : now + index * CATCH_UP_SPACING_MS).toISOString(),
        remindAt: reminder.at,
      };
    });
  const toSchedule = [
    ...freshPlanned,
    ...staggeredCatchUp.map(({ reminder, at, remindAt }) => ({ ...reminder, at, remindAt })),
  ];
  const catchUpTimes = { ...state.catchUpTimes };
  for (const { reminder, at } of staggeredCatchUp) {
    catchUpTimes[reminderKey(reminder.taskId, reminder.at)] = at;
  }
  const checkedAt = new Date().toISOString();

  if (toSchedule.length) {
    const ids = toSchedule.map((reminder) => reminder.id);
    const registrations = { ...state.registrations };
    for (const reminder of sources) {
      const key = reminderKey(reminder.taskId, reminder.at);
      const retry = state.pending[String(reminder.id)] === key
        || state.scheduled[String(reminder.id)] === key
        || eligibleOverdue.has(key)
        ? registrations[key]
        : undefined;
      registrations[key] = retry ?? newRegistrationId();
    }
    const retainedRegistrationKeys = new Set([
      ...Object.values(desired),
      ...sources.map((reminder) => reminderKey(reminder.taskId, reminder.at)),
    ]);
    for (const key of Object.keys(registrations)) {
      if (!retainedRegistrationKeys.has(key)) delete registrations[key];
    }
    const retained = { ...state.scheduled };
    const pending = { ...state.pending };
    for (const reminder of sources) {
      delete retained[String(reminder.id)];
      pending[String(reminder.id)] = reminderKey(reminder.taskId, reminder.at);
    }
    state = { ...state, scope: identity.scope, scheduled: retained, pending, cancelling: {}, catchUpTimes, registrations, exact, lastChecked: checkedAt };
    await writeState(state, true);
    if (!current()) return 0;

    ids.forEach((id) => inFlightIds.add(id));
    try {
      await LocalNotifications.schedule({
        notifications: toSchedule.map((reminder) => {
          const remindAt = 'remindAt' in reminder && typeof reminder.remindAt === 'string' ? reminder.remindAt : reminder.at;
          return {
            id: reminder.id,
            title: reminder.title,
            body: reminder.body,
            channelId: CHANNEL_ID,
            smallIcon: 'ic_stat_donelog',
            iconColor: '#0A84FF',
            autoCancel: true,
            group: 'donelog',
            extra: {
              taskId: reminder.taskId,
              scope: identity.scope,
              remindAt,
              registrationId: registrations[reminderKey(reminder.taskId, remindAt)],
            },
            schedule: { at: new Date(reminder.at), allowWhileIdle: true },
          };
        }),
      });
    } catch (error) {
      await cancelTracked(state, ids);
      if (!current()) return 0;
      throw error;
    } finally {
      ids.forEach((id) => inFlightIds.delete(id));
    }
    if (!current()) {
      await cancelTracked(state, ids);
      return 0;
    }
    for (const reminder of sources) {
      try {
        await acknowledge(reminder.taskId, reminder.at, registrations[reminderKey(reminder.taskId, reminder.at)]);
      } catch (error) {
        await cancelTracked(state, ids);
        if (!current()) return 0;
        throw error;
      }
      if (!current()) {
        await cancelTracked(state, ids);
        return 0;
      }
    }
    for (const reminder of freshCatchUp) desired[String(reminder.id)] = reminderKey(reminder.taskId, reminder.at);
    caughtUp.push(...freshCatchUp.map((reminder) => reminderKey(reminder.taskId, reminder.at)));
  }

  const finalCatchUpKeys = new Set(caughtUp.filter((key) => !handled.includes(key)));
  const activeRegistrationKeys = new Set(Object.values(desired));
  const finalRegistrations = Object.fromEntries(Object.entries(state.registrations)
    .filter(([key]) => activeRegistrationKeys.has(key)));
  await writeState({
    scope: identity.scope,
    scheduled: desired,
    pending: {},
    cancelling: {},
    caughtUp: [...new Set(caughtUp)],
    handled: [...new Set(handled)],
    catchUpTimes: Object.fromEntries(Object.entries(catchUpTimes).filter(([key]) => finalCatchUpKeys.has(key))),
    registrations: finalRegistrations,
    exact,
    lastChecked: checkedAt,
  }, true);
  needsAlarmVerification = false;
  clearPersistedPendingHandled({
    ...state,
    handled: [...new Set(handled)],
  });
  if (!current()) return 0;
  return planned.length + freshCatchUp.length;
}

export async function syncLocalReminders(tasks: Task[], now = Date.now()): Promise<number> {
  if (!isNative()) return 0;
  const identity = captureOfflineIdentity();
  if (!identity) return 0;
  return serialize(() => reconcile(tasks, now, identity));
}

interface PendingOpenTask {
  id: number;
  scope: string;
}

let pendingOpenTask: PendingOpenTask | null = null;
let listenersReady = false;

async function markReminderHandled(notification: ReminderNotificationPayload | undefined): Promise<boolean> {
  if (!notification) return false;
  const identity = captureOfflineIdentity();
  if (!identity || !isCurrentOfflineIdentity(identity)) return false;

  return serialize(async () => {
    if (!isCurrentOfflineIdentity(identity)) return false;
    const state = await readState();
    if (state.scope !== identity.scope || !isCurrentOfflineIdentity(identity)) return false;
    const applied = applyReminderHandled(state, notification, identity);
    if (!applied) return false;
    if (applied.state !== state) await writeState(applied.state, true);
    return true;
  });
}

function queueReminderHandled(notification: ReminderNotificationPayload | undefined): void {
  if (!notification) return;
  const key = pendingHandledKey(notification);
  pendingHandledNotifications.set(key, { notification });
  void markReminderHandled(notification).then((applied) => {
    if (applied) pendingHandledNotifications.delete(key);
  }).catch(() => {});
}

export function takePendingOpenTask(expected: OfflineIdentitySnapshot | null = captureOfflineIdentity()): PendingOpenTask | null {
  const pending = pendingOpenTask;
  pendingOpenTask = null;
  if (!pending || !expected || !isCurrentOfflineIdentity(expected) || pending.scope !== expected.scope) return null;
  return pending;
}

export function initLocalNotifications(): void {
  if (!isNative() || listenersReady) return;
  listenersReady = true;
  void LocalNotifications.addListener('localNotificationReceived', (notification) => {
    queueReminderHandled(notification);
  }).catch(() => {
    listenersReady = false;
  });
  void LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
    queueReminderHandled(action.notification);
    const extra = action.notification?.extra as { taskId?: unknown; scope?: unknown } | undefined;
    const id = Number(extra?.taskId);
    const identity = captureOfflineIdentity();
    if (!Number.isSafeInteger(id) || id <= 0 || typeof extra?.scope !== 'string') return;
    if (!identity || !isCurrentOfflineIdentity(identity) || extra.scope !== identity.scope) return;
    pendingOpenTask = { id, scope: extra.scope };
    window.dispatchEvent(new CustomEvent('donelog:open-task', { detail: pendingOpenTask }));
  }).catch(() => {
    listenersReady = false;
  });
}
