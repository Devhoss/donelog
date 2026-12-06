import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ACCENT_HEX, ACCENT_NAMES, THEMES, accentForTheme, hueOnTheme } from '../lib/contrast';
import { useTheme } from '../lib/settings';
import { ApiError, CredentialPersistenceError, ServerSwitchError, api, captureAuth, getApiBase, isAuthCurrent, switchNativeServer } from '../lib/api';
import { normalizeUser } from '../lib/auth';
import { forgetAvatar, useAvatarPhoto } from '../lib/avatar';
import { isNative, normalizeServerUrl } from '../lib/native';
import type { ThemeName } from '../lib/types';
import { ExportModal, Toasts, useToasts } from '../components/ExportModal';
import { SettingsApiError, WEEK_START_OPTIONS, settingsApi, validateTelegram, type LiveSettings } from '../lib/settings-api';
import { attachmentsApi } from '../lib/attachments';
import { deactivateOfflineIdentity, captureOfflineIdentity, currentOfflineScope, isCurrentOfflineIdentity, runOfflineIdentityAction, SignOutRevocationError, signOutOfflineIdentity } from '../lib/offline';
import { accountIdFromScope, discardLegacyOutbox, listLegacyOutbox, recoverLegacyOutbox, type LegacyOutboxSummary } from '../lib/db';
import { syncNow } from '../lib/sync';
import { useUser } from '../lib/user';
import { COMMON_TIMEZONES, fmtUserTime, resolveTimezone, todayInZone } from '../lib/timezone';
import { fmtClock, setTimeFormat as applyTimeFormat, useTimeFormat } from '../lib/timefmt';
import {
  cancelLocalReminders,
  getLocalReminderStatus,
  isLocalRemindersEnabled,
  openExactAlarmSettings,
  reminderPermission,
  requestReminderPermission,
  setLocalRemindersEnabled,
  syncLocalReminders,
  type LocalReminderStatus,
  type ReminderPermission,
} from '../lib/reminders';

const THEME_CARDS: [ThemeName, string, string][] = [
  ['near-black', 'Near-black', 'black base'],
  ['charcoal', 'Charcoal', 'softer grey'],
  ['paper', 'Paper', 'off-white'],
];

function Card({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="scard">
      <h3>{title}</h3>
      <div className="hint">{hint}</div>
      {children}
    </section>
  );
}

function Switch({ on, label, onChange, disabled = false }: { on: boolean; label: string; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      className="switch"
      disabled={disabled}
      aria-checked={on}
      aria-pressed={on}
      aria-label={label}
      onClick={() => onChange(!on)}
    />
  );
}

function legacyChangeLabel(entry: LegacyOutboxSummary): string {
  if (entry.type === 'create-task') return 'Create task · content hidden';
  if (entry.type === 'transition') return 'Task action · content hidden';
  if (entry.type === 'patch') return 'Edit task · content hidden';
  return 'Reminder acknowledgement · content hidden';
}

function LegacyOutboxRecovery({ qc, push }: { qc: ReturnType<typeof useQueryClient>; push: (tone: 'ok' | 'warn' | 'danger' | 'info', title: string, body?: string) => void }) {
  const [entries, setEntries] = useState<LegacyOutboxSummary[]>([]);
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [verifiedScope, setVerifiedScope] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRecover, setConfirmRecover] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const result = await runOfflineIdentityAction(async () => {
      const rows = await listLegacyOutbox();
      if (!rows.length) return { rows, scope: null };
      const scope = currentOfflineScope();
      if (!scope) throw new Error('No active offline identity.');
      const me = await api.getMe();
      const id = me.user?.id;
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || accountIdFromScope(scope) !== id) throw new Error('Account mismatch.');
      return { rows, scope };
    });
    if (result.kind === 'stale') return;
    if (result.kind === 'error') {
      setEntries([]);
      setSelected(new Set());
      setVerifiedScope(null);
      setError('Could not verify this account. Connect to the current server and try again.');
      setLoading(false);
      return;
    }
    setEntries(result.value.rows);
    setSelected(new Set());
    setVerifiedScope(result.value.scope);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedIds = [...selected];
  const allSelected = entries.length > 0 && selected.size === entries.length;
  const toggle = (id: number) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const recover = async () => {
    if (!verifiedScope || !selectedIds.length || busy) return;
    setBusy(true);
    setError(null);
    setConfirmRecover(false);
    try {
      const result = await runOfflineIdentityAction(async () => {
        const scope = currentOfflineScope();
        if (scope !== verifiedScope) throw new Error('Account mismatch.');
        const me = await api.getMe();
        const id = me.user?.id;
        if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || accountIdFromScope(scope) !== id) throw new Error('Account mismatch.');
        const recovered = await recoverLegacyOutbox(scope, selectedIds);
        if (currentOfflineScope() !== scope) throw new Error('Account mismatch.');
        return recovered;
      });
      if (result.kind === 'stale') return;
      if (result.kind === 'error') {
        setError('Could not verify this account. Nothing was recovered.');
        return;
      }
      await load();
      push('ok', 'Offline changes recovered', `${result.value} ${result.value === 1 ? 'change is' : 'changes are'} queued for this account.`);
      if (result.value > 0) await syncNow(qc);
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    if (!verifiedScope || !selectedIds.length || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await runOfflineIdentityAction(async () => {
        const scope = currentOfflineScope();
        if (scope !== verifiedScope) throw new Error('Account mismatch.');
        const me = await api.getMe();
        const id = me.user?.id;
        if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || accountIdFromScope(scope) !== id) throw new Error('Account mismatch.');
        const discarded = await discardLegacyOutbox(selectedIds);
        if (currentOfflineScope() !== scope) throw new Error('Account mismatch.');
        return discarded;
      });
      if (result.kind === 'stale') return;
      if (result.kind === 'error') {
        setConfirmDiscard(false);
        setError('Could not verify this account. Nothing was discarded.');
        return;
      }
      setConfirmDiscard(false);
      await load();
      push('ok', 'Offline changes discarded', `${result.value} selected ${result.value === 1 ? 'change was' : 'changes were'} removed from this device.`);
    } finally {
      setBusy(false);
    }
  };

  if (loading) return null;
  if (!entries.length && !error) return null;
  return (
    <Card title="Older offline changes" hint="saved before account isolation · review before anything is replayed">
      <p style={{ color: 'var(--dim)', fontSize: 13.5, margin: '0 0 12px', lineHeight: 1.5 }}>
        Contents stay hidden because these changes have no account ownership proof. Nothing is replayed automatically. Recover only changes you created and explicitly intend to transfer into this account, or discard them permanently from this device.
      </p>
      {error && (
        <>
          <p role="alert" style={{ color: 'var(--danger)', fontSize: 12.5, margin: '0 0 12px', lineHeight: 1.5 }}>{error}</p>
          <button className="btn" onClick={() => void load()}>Try again</button>
        </>
      )}
      {verifiedScope && entries.length > 0 && (
        <>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--dim)', marginBottom: 8 }}>
            <input
              type="checkbox"
              aria-label="Select all changes"
              checked={allSelected}
              onChange={() => setSelected(allSelected ? new Set() : new Set(entries.map((entry) => entry.id!)))}
              disabled={busy}
            />
            Select all {entries.length} {entries.length === 1 ? 'change' : 'changes'}
          </label>
          <div className="list">
            {entries.map((entry) => (
              <label key={entry.id} className="row" style={{ cursor: busy ? 'default' : 'pointer', alignItems: 'flex-start' }}>
                <input
                  type="checkbox"
                  aria-label={`Select change ${entry.id}`}
                  checked={selected.has(entry.id!)}
                  onChange={() => toggle(entry.id!)}
                  disabled={busy}
                  style={{ marginTop: 3, flex: 'none' }}
                />
                <div className="body">
                  <b style={{ display: 'block', fontSize: 13.5, fontWeight: 500, lineHeight: 1.4, overflowWrap: 'anywhere' }}>{legacyChangeLabel(entry)}</b>
                </div>
              </label>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
            <button className="btn primary" disabled={!selectedIds.length || busy} onClick={() => setConfirmRecover(true)}>
              {busy ? 'Working…' : 'Recover selected'}
            </button>
            <button className="btn danger" disabled={!selectedIds.length || busy} onClick={() => setConfirmDiscard(true)}>Discard selected</button>
          </div>
          {confirmRecover && (
            <div className="legacy-confirm" role="alertdialog" aria-label="Confirm recover">
              <p>Transfer {selected.size} selected {selected.size === 1 ? 'change' : 'changes'} into this account and replay their hidden contents? Continue only if you created them.</p>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button className="btn ghost" disabled={busy} onClick={() => setConfirmRecover(false)}>Cancel</button>
                <button className="btn primary" disabled={busy} onClick={() => void recover()}>Yes, recover</button>
              </div>
            </div>
          )}
          {confirmDiscard && (
            <div className="legacy-confirm" role="alertdialog" aria-label="Confirm discard">
              <p>Discard {selected.size} selected {selected.size === 1 ? 'change' : 'changes'} permanently from this device?</p>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button className="btn ghost" disabled={busy} onClick={() => setConfirmDiscard(false)}>Cancel</button>
                <button className="btn danger" disabled={busy} onClick={() => void discard()}>Yes, discard</button>
              </div>
            </div>
          )}
        </>
      )}
      {!verifiedScope && !error && <p style={{ color: 'var(--faint)', fontSize: 12.5, margin: 0 }}>Verifying the current account…</p>}
    </Card>
  );
}

export function Settings({ onLogout, onReset, synced }: { onLogout: (warning?: string, title?: string) => void; onReset?: () => Promise<void> | void; synced?: string }) {
  const { state: themeState, setTheme, setAccent, setRowStyle } = useTheme();
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const { user, timezone, setTimezone, setUser, clearUser } = useUser();
  useTimeFormat(); // repaint every clock when the preference changes
  const qc = useQueryClient();
  const { toasts, push } = useToasts();

  const settings = useQuery({
    queryKey: ['settings'],
    queryFn: () => settingsApi.get(),
  });

  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.listCategories().then((r) => r.categories),
  });

  const tasksQ = useQuery({
    queryKey: ['tasks', 'all'],
    queryFn: () => api.listTasks('all').then((r) => r.tasks),
  });

  const server = settings.data;
  const [digestOn, setDigestOn] = useState(true);
  const [digestTime, setDigestTime] = useState('08:30');
  const [remindDefault, setRemindDefault] = useState(true);
  const [weekStart, setWeekStart] = useState(6);
  const [timeFormat, setTimeFormatState] = useState<'12h' | '24h'>('24h');
  const [defaultCatId, setDefaultCatId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [serverDraft, setServerDraft] = useState(() => (isNative() ? getApiBase() : ''));
  const [serverBusy, setServerBusy] = useState(false);
  const [onDeviceReminders, setOnDeviceReminders] = useState(true);
  const [permission, setPermission] = useState<ReminderPermission>('prompt');
  const [reminderBusy, setReminderBusy] = useState(false);
  const [reminderStatus, setReminderStatus] = useState<LocalReminderStatus | null>(null);

  const refreshReminderStatus = async () => {
    const result = await runOfflineIdentityAction(() => getLocalReminderStatus());
    if (result.kind === 'success') setReminderStatus(result.value);
  };

  useEffect(() => {
    if (!isNative()) return;
    void isLocalRemindersEnabled().then(setOnDeviceReminders);
    void reminderPermission().then(setPermission);
    void refreshReminderStatus();
  }, []);

  useEffect(() => {
    if (isNative() && server?.phone_reminders === false) void cancelLocalReminders(captureOfflineIdentity()).catch(() => {});
  }, [server?.phone_reminders]);

  useEffect(() => {
    if (isNative() && permission === 'granted') void refreshReminderStatus();
  }, [permission, tasksQ.data]);

  const toggleOnDeviceReminders = async (on: boolean) => {
    const identity = captureOfflineIdentity();
    if (!identity) return;
    setReminderBusy(true);
    try {
      const result = await runOfflineIdentityAction(async () => {
        const tasks = tasksQ.data ?? [];
        const assertCurrent = () => {
          if (!isCurrentOfflineIdentity(identity)) throw new Error('Credentials changed during request.');
        };
        if (!on) {
          const saved = await settingsApi.put({ phone_reminders: false });
          assertCurrent();
          await setLocalRemindersEnabled(false, identity);
          assertCurrent();
          return { serverSaved: true, settings: saved, permission: await reminderPermission() };
        }
        let perm = await reminderPermission();
        assertCurrent();
        if (perm === 'prompt') perm = await requestReminderPermission();
        assertCurrent();
        if (perm !== 'granted') {
          await setLocalRemindersEnabled(false, identity);
          return { serverSaved: false, settings: null, permission: perm };
        }
        const saved = await settingsApi.put({ phone_reminders: true });
        assertCurrent();
        await setLocalRemindersEnabled(true, identity);
        assertCurrent();
        await syncLocalReminders(tasks);
        assertCurrent();
        return { serverSaved: true, settings: saved, permission: perm };
      });
      if (result.kind === 'stale') return;
      if (result.kind === 'error') {
        let rollbackFailed = false;
        if (on && isCurrentOfflineIdentity(identity)) {
          try {
            await settingsApi.put({ phone_reminders: false });
          } catch {
            rollbackFailed = true;
          }
          if (!isCurrentOfflineIdentity(identity)) return;
          try {
            await setLocalRemindersEnabled(false, identity);
          } catch {
            rollbackFailed = true;
          }
          if (isCurrentOfflineIdentity(identity)) {
            qc.setQueryData(['settings'], (old: LiveSettings | undefined) => old ? { ...old, phone_reminders: false } : old);
          }
        }
        push('danger', on ? 'Could not enable phone reminders' : 'Could not disable phone reminders', on
          ? rollbackFailed
            ? 'Phone reminders could not be fully rolled back. Review Android alarms and try again.'
            : 'Phone reminders were rolled back. Try again.'
          : 'Phone reminders could not be disabled. Some Android alarms may still be active.');
        return;
      }
      setOnDeviceReminders(on && result.value.permission === 'granted');
      setPermission(result.value.permission);
      if (result.value.settings) qc.setQueryData(['settings'], result.value.settings);
      await refreshReminderStatus();
      if (!on) {
        push(result.value.serverSaved ? 'ok' : 'warn', 'Phone reminders off', result.value.serverSaved ? 'Android alarms were cancelled and server acknowledgements cleared.' : 'Android alarms were cancelled. The server could not be updated, so Telegram reminders may still arrive.');
      } else if (result.value.permission === 'granted') {
        push('ok', 'Reminders on this phone', 'Registered alarms suppress the matching Telegram reminder.');
      } else {
        push('warn', 'Notifications are blocked', 'Allow notifications for DoneLog in Android settings, then turn phone reminders on.');
      }
    } finally {
      setReminderBusy(false);
    }
  };

  useEffect(() => {
    if (server) {
      setDigestOn(server.digest_on);
      setDigestTime(server.digest_time);
      setRemindDefault(server.remind_default);
      setWeekStart(server.week_start);
      setTimeFormatState(server.time_format === '12h' ? '12h' : '24h');
      setDefaultCatId(server.default_category_id);
    }
  }, [server]);

  const persist = async (patch: Parameters<typeof settingsApi.put>[0], optimistic?: Partial<LiveSettings>) => {
    setSaving(true);
    const result = await runOfflineIdentityAction(() => settingsApi.put(patch));
    if (result.kind === 'success') {
      qc.setQueryData(['settings'], result.value);
      if (optimistic) push('ok', 'Saved', 'Server is the source of truth.');
    } else if (result.kind === 'error') {
      const err = result.error as SettingsApiError;
      push('danger', 'Save failed', err?.body || 'Could not persist settings.');
      void settings.refetch();
    }
    setSaving(false);
    return result.kind === 'success' ? result.value : null;
  };

  const saveTimezone = async (tz: string) => {
    const next = resolveTimezone(tz);
    setTimezone(next);
    const result = await runOfflineIdentityAction(() => api.putTimezone(next));
    if (result.kind === 'stale') return;
    if (result.kind === 'success') {
      qc.setQueryData(['settings'], (old: LiveSettings | undefined) => old ? { ...old, timezone: next } : old);
      push('ok', 'Timezone saved', next);
    } else {
      push('danger', 'Save failed', 'Could not persist timezone.');
      void settings.refetch();
    }
  };

  const logout = async () => {
    const auth = captureAuth();
    let localDataCleared: boolean | null;
    let revocationFailed = false;
    try {
      localDataCleared = await signOutOfflineIdentity(
        qc,
        () => api.logout(auth),
        (identity) => cancelLocalReminders(identity),
      );
    } catch (error) {
      if (error instanceof SignOutRevocationError) {
        localDataCleared = error.localDataCleared;
        revocationFailed = true;
      } else if (error instanceof CredentialPersistenceError) {
        push('danger', 'Could not sign out safely', 'The saved sign-in token could not be removed. You are still signed in; try again.');
        return;
      } else {
        push('danger', 'Could not sign out', 'The server session or phone reminders could not be cleared. You are still signed in; try again.');
        return;
      }
    }
    if (localDataCleared === null) return;
    const signedOutAuth = { ...auth, generation: auth.generation + 1, token: null, webAccountId: null };
    const cacheCleared = await attachmentsApi.clearCache(signedOutAuth);
    if (!isAuthCurrent(signedOutAuth)) return;
    clearUser();
    const localWarning = localDataCleared && cacheCleared
      ? undefined
      : 'Signed out, but some cached data, queued changes, or attachment files could not be removed from this device.';
    const warning = revocationFailed
      ? ['You are signed out on this device, but the server session could not be revoked. Reset your password to revoke all sessions if needed.', localWarning].filter(Boolean).join(' ')
      : localWarning;
    onLogout(warning, revocationFailed ? 'Server sign-out incomplete' : undefined);
  };

  const saveServer = async () => {
    const normalized = normalizeServerUrl(serverDraft);
    if (!normalized) {
      push('danger', 'Check the address', 'Enter an https:// server address.');
      return;
    }
    setServerBusy(true);
    let cacheCleared = true;
    try {
      const changed = await switchNativeServer(normalized, async () => {
        await cancelLocalReminders(captureOfflineIdentity());
        await deactivateOfflineIdentity(qc);
        clearUser();
        cacheCleared = await attachmentsApi.clearCache();
      });
      setServerDraft(normalized);
      if (!changed) {
        push('ok', 'Server reachable', `${normalized} answered /api/healthz. Nothing changed.`);
        return;
      }
      onLogout(cacheCleared ? undefined : 'Server switched, but cached attachment files could not be removed from this device.');
    } catch (err) {
      const sessionRetained = captureAuth().token !== null;
      if (err instanceof ServerSwitchError && err.stage === 'probe') {
        push('danger', 'Could not reach that server', 'Nothing changed — check the address and Tailscale.');
      } else if (err instanceof ServerSwitchError && err.stage === 'revoke') {
        push('danger', 'Could not switch servers', sessionRetained
          ? 'The server was not changed. Your current session is still signed in.'
          : 'The server was not changed. The current session was cleared; sign in again.');
      } else if (err instanceof ServerSwitchError && (err.stage === 'clear' || err.stage === 'persist')) {
        push('danger', 'Signed out — server not changed', 'The current session was revoked, but the switch could not finish. You are still on the old server; try again.');
      } else {
        push('danger', 'Could not switch servers', 'The switch could not finish. Try again.');
      }
      if (!sessionRetained && !(err instanceof ServerSwitchError && err.stage === 'probe')) {
        clearUser();
        onLogout();
      }
    } finally {
      setServerBusy(false);
    }
  };

  const host = (() => {
    try {
      return new URL(getApiBase() || window.location.origin).host;
    } catch {
      return window.location.host;
    }
  })();
  const activeCats = (categories.data ?? []).filter((c) => !c.archived);
  const openFor = (id: number) => (tasksQ.data ?? []).filter((t) => (t.status === 'open' || t.status === 'deferred') && t.category_id === id).length;
  const initial = (user?.username ?? '?').slice(0, 1).toUpperCase();
  const avatarSrc = useAvatarPhoto(user?.avatarHash);
  const avatarInput = useRef<HTMLInputElement | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);

  // The server re-encodes to a square, so the browser sends the original file.
  const changeAvatar = async (file: File) => {
    if (avatarBusy) return;
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
      push('warn', 'That file is not a picture', 'Choose a JPEG, PNG or WebP image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      push('warn', 'That picture is too large', 'The limit is 5 MB.');
      return;
    }
    const previous = user?.avatarHash;
    setAvatarBusy(true);
    try {
      const res = await api.uploadAvatar(file);
      const next = res.user ? normalizeUser(res.user) : null;
      if (next) setUser(next);
      forgetAvatar(previous);
      push('ok', 'Profile picture updated', 'Shown here and in the phone app.');
    } catch (e) {
      push(
        'danger',
        'Could not upload the picture',
        e instanceof ApiError && e.status === 413
          ? 'The server refused it as too large.'
          : 'Nothing changed — the old picture is still in place.',
      );
    } finally {
      setAvatarBusy(false);
      if (avatarInput.current) avatarInput.current.value = '';
    }
  };

  const removeAvatar = async () => {
    if (avatarBusy) return;
    const previous = user?.avatarHash;
    setAvatarBusy(true);
    try {
      const res = await api.deleteAvatar();
      const next = res.user ? normalizeUser(res.user) : null;
      if (next) setUser(next);
      forgetAvatar(previous);
      push('ok', 'Profile picture removed', 'The initial is back, here and on every device.');
    } catch {
      push('danger', 'Could not remove the picture', 'Nothing changed.');
    } finally {
      setAvatarBusy(false);
    }
  };

  return (
    <div className="setpage">
      <header className="pagehead">
        <span className="kick">Make it yours</span>
        <h1>Settings</h1>
      </header>

      {settings.isLoading && <p className="setnote">Loading…</p>}
      {settings.isError && (
        <div className="empty">
          Could not load settings. <button className="btn" onClick={() => void settings.refetch()}>Retry</button>
        </div>
      )}

      {server && (
        <>
          <section className="setcard prof">
            <button
              type="button"
              className="av"
              onClick={() => avatarInput.current?.click()}
              disabled={avatarBusy}
              aria-label="Change profile picture"
              title="Change profile picture"
            >
              {avatarSrc ? <img src={avatarSrc} alt="" /> : initial}
            </button>
            <input
              ref={avatarInput}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void changeAvatar(file);
              }}
            />
            <div className="who">
              <b>{user?.username ?? 'you'}</b>
              <span>{user?.email ? `${user.email} · ` : ''}{host}</span>
              {user?.avatarHash && (
                <button type="button" className="linky" onClick={() => void removeAvatar()} disabled={avatarBusy}>
                  Remove photo
                </button>
              )}
            </div>
            <span className="spill" data-tone={synced?.startsWith('synced') ? 'ok' : 'off'}>{avatarBusy ? 'saving…' : synced ?? 'local'}</span>
          </section>
          <div className="setgrid">
          <div className="setcol">
            <section className="setcard">
              <h4>Appearance</h4>
              <p className="sub">Persisted per user · applied live as CSS custom properties</p>
              <div className="themes">
                {THEME_CARDS.map(([k, label, note]) => {
                  const t = THEMES[k];
                  return (
                    <button
                      key={k}
                      className="theme"
                      aria-pressed={themeState.theme === k}
                      onClick={() => {
                        setTheme(k);
                        void persist({ theme: k });
                      }}
                    >
                      <span className="tp" style={{ background: t.bg }}>
                        <i style={{ background: t.surface }} />
                        <i style={{ background: t.surface2 }} />
                        <i style={{ background: accentForTheme(k, themeState.accent) }} />
                      </span>
                      <b>{label}</b>
                      <span className="tn">{note}</span>
                    </button>
                  );
                })}
              </div>

              <h5>Task style</h5>
              <div className="stylepick">
                <button
                  type="button"
                  className="sty"
                  data-v="ring"
                  aria-pressed={themeState.rowStyle === 'ring'}
                  onClick={() => { setRowStyle('ring'); void persist({ row_style: 'ring' } as any); }}
                >
                  <span className="pv" style={{ ['--cc' as string]: '#5B7EA6' }}>
                    <span className="pc" /><b />
                  </span>
                  <span className="sn">Ring</span>
                  <span className="sd">category-colored tick</span>
                </button>
                <button
                  type="button"
                  className="sty"
                  data-v="wash"
                  aria-pressed={(themeState.rowStyle ?? 'wash') === 'wash'}
                  onClick={() => { setRowStyle('wash'); void persist({ row_style: 'wash' } as any); }}
                >
                  <span className="pv" style={{ ['--cc' as string]: '#5B7EA6' }}>
                    <span className="pc" /><b />
                  </span>
                  <span className="sn">Wash</span>
                  <span className="sd">soft tinted card</span>
                </button>
              </div>

              <h5>Accent</h5>
              <div className="accrow">
                {ACCENT_NAMES.map((k) => (
                  <button
                    key={k}
                    className="accsw"
                    aria-pressed={themeState.accent === k}
                    aria-label={`Accent ${k}`}
                    title={k}
                    onClick={() => {
                      setAccent(k);
                      void persist({ accent: k });
                    }}
                    style={{ background: hueOnTheme(ACCENT_HEX[k], themeState.theme) }}
                  />
                ))}
              </div>
              <p className="foot">The accent drives only action colour: primary buttons, selected states, active tabs. Category dots keep their own hues.</p>
            </section>

            <section className="setcard">
              <h4>Reminders</h4>
              <p className="sub">per-task phone alarms + an ack-blind daily digest</p>
              <div className="srow">
                <div className="st">
                  <b>Remind me by default</b>
                  <span>At the due time when one is set, otherwise 09:00 local.</span>
                </div>
                <Switch on={remindDefault} label="Reminder on by default" onChange={(v) => { setRemindDefault(v); void persist({ remind_default: v }); }} />
              </div>
              <div className="srow">
                <div className="st">
                  <b>Telegram channel</b>
                  <span className="mono">{server.tg_connected ? `${server.tg_bot || 'Telegram bot'} · chat ${server.tg_chat || '—'}` : 'Not connected — connect a bot for the daily digest'}</span>
                </div>
                <span className="tagline" data-tone={server.tg_connected ? 'ok' : 'off'}>{server.tg_connected ? 'connected' : 'not connected'}</span>
              </div>
              <details className="setdetails">
                <summary>Connect your Telegram bot</summary>
                <ol>
                  <li>Talk to <b>@BotFather</b> in Telegram and send <span className="mono">/newbot</span> — copy the token it gives you.</li>
                  <li>Paste the token below, then send <span className="mono">/start</span> to your new bot in Telegram.</li>
                  <li>Press <b>Connect</b> — DoneLog reads the chat ID, stores the token server-side only, and sends a test digest.</li>
                </ol>
                <TelegramPairing push={push} />
              </details>
            </section>

            {isNative() && (
              <section className="setcard">
                <h4>Reminders on this phone</h4>
                <p className="sub">local alarms · they fire even when the server is off</p>
                <div className="srow">
                  <div className="st">
                    <b>Schedule reminders locally</b>
                    <span>Every open task with a reminder time gets an alarm on this phone, independent of the server and its Telegram digest.</span>
                  </div>
                  <Switch on={onDeviceReminders && server.phone_reminders !== false} label="Local reminders" disabled={reminderBusy} onChange={(v) => void toggleOnDeviceReminders(v)} />
                </div>
                <div className="krow">
                  <span>Notification permission</span>
                  <span data-tone={permission === 'granted' ? 'ok' : permission === 'denied' ? 'off' : 'dim'}>
                    {permission === 'granted' ? 'granted' : permission === 'denied' ? 'blocked — enable in Android settings' : 'not asked yet'}
                  </span>
                </div>
                <div aria-live="polite" className="krow dim">
                  <span>Alarms registered</span>
                  <span>{reminderStatus?.registered ?? '—'} · next {reminderStatus?.nextAt ? fmtUserTime(reminderStatus.nextAt, timezone) : '—'} · exact {reminderStatus?.exact ?? '—'}</span>
                </div>
                {reminderStatus?.exact === 'off' && (
                  <button className="btn" style={{ marginTop: 8 }} onClick={() => void openExactAlarmSettings().then(refreshReminderStatus)}>
                    Allow exact alarms in Android settings
                  </button>
                )}
                <p className="foot">DoneLog registers the nearest 200 reminders within 60 days. A registered phone alarm suppresses the matching Telegram reminder; the daily digest is unchanged. Alarms survive a reboot — exempt the app from battery saving so they keep firing.</p>
              </section>
            )}

            <section className="setcard">
              <h4>Locale &amp; defaults</h4>
              <p className="sub">{timezone} · server-authoritative timestamps</p>
              <div className="srow">
                <div className="st">
                  <b>Time format</b>
                  <span>Applies to every time DoneLog shows.</span>
                </div>
                <div className="seg" role="group" aria-label="Time format">
                  {(['12h', '24h'] as const).map((f) => (
                    <button
                      key={f}
                      aria-pressed={timeFormat === f}
                      onClick={() => {
                        setTimeFormatState(f);
                        applyTimeFormat(f);
                        void persist({ time_format: f });
                      }}
                    >
                      {f === '12h' ? '12-hour' : '24-hour'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="srow">
                <div className="st">
                  <b>Week starts on</b>
                  <span>Drives “this week” in Review and the weekday parser.</span>
                </div>
                <select
                  className="sel"
                  aria-label="Week start"
                  value={weekStart}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setWeekStart(v);
                    void persist({ week_start: v });
                  }}
                >
                  {WEEK_START_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
              <div className="srow">
                <div className="st">
                  <b>Timezone</b>
                  <span>Used for all displayed times.</span>
                </div>
                <select
                  className="sel"
                  aria-label="Timezone"
                  value={timezone}
                  onChange={(e) => void saveTimezone(e.target.value)}
                >
                  {((COMMON_TIMEZONES as readonly string[]).includes(timezone) ? COMMON_TIMEZONES : [timezone, ...COMMON_TIMEZONES]).map((z) => (
                    <option key={z} value={z}>{z}</option>
                  ))}
                </select>
              </div>
              <div className="srow">
                <div className="st">
                  <b>Default category</b>
                  <span>Used when a capture has no #category token.</span>
                </div>
                <select
                  className="sel"
                  aria-label="Default category"
                  value={defaultCatId ?? ''}
                  onChange={(e) => {
                    const v = e.target.value === '' ? null : Number(e.target.value);
                    setDefaultCatId(v);
                    void persist({ default_category_id: v });
                  }}
                >
                  <option value="">None</option>
                  {activeCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            </section>

            <LegacyOutboxRecovery qc={qc} push={push} />
          </div>

          <div className="setcol">
            <section className="setcard">
              <h4>Daily digest</h4>
              <p className="sub">One message with today's due items and everything overdue.</p>
              <div className="srow">
                <div className="st">
                  <b>Delivered at</b>
                  <span>Sent daily in {timezone}.</span>
                </div>
                <input
                  className="inp mono"
                  type="time"
                  lang={timeFormat === '12h' ? 'en-US' : 'en-GB'}
                  aria-label="Digest time"
                  value={digestTime}
                  disabled={saving}
                  onChange={(e) => setDigestTime(e.target.value)}
                  onBlur={() => {
                    if (server.digest_time !== digestTime) void persist({ digest_time: digestTime });
                  }}
                  style={{ width: 124 }}
                />
                <Switch on={digestOn} label="Daily digest" onChange={(v) => { setDigestOn(v); void persist({ digest_on: v }); }} />
              </div>
              <details className="setdetails">
                <summary>Preview · what the scheduler sends</summary>
                <pre className="dpreview">{digestOn ? buildDigestPreview(tasksQ.data ?? [], timezone, digestTime) : 'Daily digest is off.\nPer-task delivery depends on your connected channels.'}</pre>
              </details>
              <button className="btn" style={{ marginTop: 10 }} onClick={() => push('ok', 'Test digest sent', server.tg_connected ? `${server.tg_bot} · chat ${server.tg_chat}` : 'Not connected — sent as a preview instead.')}>
                Send a test digest now
              </button>
            </section>

            <section className="setcard">
              <h4>Categories</h4>
              <p className="sub">user data · archiving keeps every historical record intact</p>
              <CategoryEditor push={push} openFor={openFor} />
            </section>

            <section className="setcard">
              <h4>Account &amp; server</h4>
              <div className="srow">
                <div className="st">
                  <b>Server</b>
                  <span>Self-hosted · your data never leaves your machines.</span>
                </div>
                <span className="val mono">{host}</span>
              </div>
              {isNative() && (
                <div className="srow col">
                  <div className="st">
                    <b>Server address</b>
                    <span>The phone app talks to this address · stored on this device only.</span>
                  </div>
                  <div className="sctl">
                    <input
                      className="inp mono"
                      type="url"
                      inputMode="url"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      aria-label="Server address"
                      placeholder="https://…"
                      value={serverDraft}
                      onChange={(e) => setServerDraft(e.target.value)}
                    />
                    <button className="btn" disabled={serverBusy} onClick={() => void saveServer()}>
                      {serverBusy ? 'Switching…' : 'Test & save'}
                    </button>
                  </div>
                  <span className="foot">The new address is checked without credentials. Your current session is revoked before the phone switches.</span>
                </div>
              )}
              <button className="srow link" onClick={() => setExportOpen(true)}>
                <div className="st">
                  <b>Export &amp; backup</b>
                  <span>Markdown · JSON · CSV</span>
                </div>
                <span className="chev" aria-hidden="true">›</span>
              </button>
              <button className="srow link" onClick={() => setConfirmLogout(true)}>
                <div className="st">
                  <b>Session</b>
                  <span>Signing out clears this device's cache; server data stays intact.</span>
                </div>
                <span className="val danger">Sign out</span>
              </button>
              {confirmLogout && (
                <div className="logout-confirm" role="alertdialog" aria-label="Confirm log out">
                  <p>Sign out of DoneLog on this device?</p>
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                    <button className="btn ghost" onClick={() => setConfirmLogout(false)}>Cancel</button>
                    <button className="btn logout-btn" onClick={() => void logout()}>Yes, sign out</button>
                  </div>
                </div>
              )}
              {onReset && (
                <div className="dangerzone">
                  <b style={{ display: 'block', fontSize: 13.5, color: 'var(--danger)' }}>Reset local data</b>
                  <p>
                    Clears this device’s cached tasks, queued changes, cached attachments and phone reminders, then reloads. Anything not yet synced is lost. Tasks and the record on the server are untouched.
                  </p>
                  {!confirmReset ? (
                    <button className="btn danger" onClick={() => setConfirmReset(true)}>Reset local data…</button>
                  ) : (
                    <div role="alertdialog" aria-label="Confirm reset local data">
                      <p style={{ color: 'var(--danger)' }}>
                        Reset this device now? Unsynced changes on this phone will be discarded. This cannot be undone here.
                      </p>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button className="btn ghost" disabled={resetBusy} onClick={() => setConfirmReset(false)}>Cancel</button>
                        <button
                          className="btn danger"
                          disabled={resetBusy}
                          onClick={() => {
                            setResetBusy(true);
                            void Promise.resolve(onReset()).finally(() => setResetBusy(false));
                          }}
                        >
                          {resetBusy ? 'Resetting…' : 'Yes, reset this device'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
          </div>
        </>
      )}

      <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} push={push} />
      <Toasts toasts={toasts} />
    </div>
  );
}

function buildDigestPreview(tasks: { title: string; status: string; due_at?: string; due_time?: string; priority: string; category_id?: number }[], timezone: string, digestTime: string): string {
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const isoDay = todayInZone(now, timezone);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const tzDate = todayInZone(now, timezone);
  const open = tasks.filter((t) => t.status === 'open' || t.status === 'deferred');
  const today = open.filter((t) => t.due_at === isoDay);
  const over = open.filter((t) => !!t.due_at && t.due_at < isoDay);
  const flagged = open.filter((t) => t.priority === 'flag');
  let s = `DoneLog · ${tzDate}\n`;
  s += `sent ${fmtClock(digestTime)} ${timezone} → Telegram\n\n`;
  s += `DUE TODAY (${today.length})\n`;
  s += today.length ? today.map((t) => `• ${t.priority === 'flag' ? '⚑ ' : ''}${t.title}${t.due_time ? ` · ${fmtClock(t.due_time)}` : ''}`).join('\n') : '— nothing —';
  s += `\n\nOVERDUE (${over.length})\n`;
  s += over.length ? over.map((t) => `• ${t.title} · ${t.due_at}`).join('\n') : '— nothing —';
  s += `\n\nFLAGGED (${flagged.length})\n`;
  s += flagged.length ? flagged.map((t) => `⚑ ${t.title}`).join('\n') : '— nothing —';
  return s;
}

function TelegramPairing({ push }: { push: (tone: 'ok' | 'warn' | 'danger' | 'info', title: string, body?: string) => void }) {
  const qc = useQueryClient();
  const [token, setToken] = useState('');
  const [chatId, setChatId] = useState('');
  const [busy, setBusy] = useState(false);

  const connect = async () => {
    const err = validateTelegram(token, chatId);
    if (err) {
      push('danger', 'Check the pairing fields', err);
      return;
    }
    setBusy(true);
    const result = await runOfflineIdentityAction(() => settingsApi.telegramConnect(token, chatId));
    if (result.kind === 'success') {
      qc.setQueryData(['settings'], result.value);
      setToken('');
      push('ok', 'Telegram connected', result.value.tg_bot || 'Test message sent.');
    } else if (result.kind === 'error') {
      const apiErr = result.error as SettingsApiError;
      push('danger', 'Telegram connect failed', apiErr?.body || 'Nothing was stored — check the token and chat ID.');
    }
    setBusy(false);
  };

  const disconnect = async () => {
    setBusy(true);
    const result = await runOfflineIdentityAction(() => settingsApi.telegramDisconnect());
    if (result.kind === 'success') {
      qc.setQueryData(['settings'], result.value);
      push('ok', 'Telegram disconnected');
    } else if (result.kind === 'error') {
      push('danger', 'Disconnect failed');
    }
    setBusy(false);
  };

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <input
        type="password"
        name="donelog-tg-token"
        placeholder="Bot token · 123456:ABC-DEF…"
        autoComplete="off"
        data-lpignore="true"
        data-1p-ignore="true"
        aria-label="Telegram bot token"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text)', fontSize: 13.5 }}
      />
      <input
        type="text"
        inputMode="numeric"
        placeholder="Chat ID · optional; auto-detected after /start"
        name="donelog-tg-chat"
        autoComplete="off"
        data-lpignore="true"
        data-1p-ignore="true"
        aria-label="Telegram chat ID"
        value={chatId}
        onChange={(e) => setChatId(e.target.value)}
        style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text)', fontSize: 13.5 }}
      />
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn" disabled={busy} onClick={() => void connect()} style={{ padding: '5px 9px', fontSize: 12.5 }}>Connect &amp; send test</button>
        <button className="btn ghost" disabled={busy} onClick={() => void disconnect()} style={{ padding: '5px 9px', fontSize: 12.5 }}>Disconnect</button>
      </div>
      <p style={{ margin: 0, fontSize: 11.5, color: 'var(--faint)', lineHeight: 1.5 }}>The token is stored server-side only and never shown again.</p>
    </div>
  );
}

function CategoryEditor({ push, openFor }: { push: (tone: 'ok' | 'warn' | 'danger' | 'info', title: string, body?: string) => void; openFor: (id: number) => number }) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [color, setColor] = useState('#0A84FF');
  const [busy, setBusy] = useState(false);

  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.listCategories().then((r) => r.categories),
  });

  const done = (label: string) => {
    qc.invalidateQueries({ queryKey: ['categories'] });
    push('ok', label);
  };
  const fail = () => push('danger', 'Category change failed', 'Name must be unique; color must be #RRGGBB.');
  const change = async (action: () => Promise<unknown>, onSuccess: () => void) => {
    setBusy(true);
    const result = await runOfflineIdentityAction(action);
    if (result.kind === 'success') onSuccess();
    else if (result.kind === 'error') fail();
    setBusy(false);
  };

  const add = async () => {
    const n = name.trim();
    if (!n) {
      push('danger', 'Name required', 'Give the category a name.');
      return;
    }
    await change(() => settingsApi.createCategory(n, color), () => {
      setName('');
      done('Category added');
    });
  };

  const rename = async (id: number, next: string) => {
    await change(() => settingsApi.patchCategory(id, { name: next }), () => done('Renamed'));
  };

  const recolor = async (id: number, next: string) => {
    await change(() => settingsApi.patchCategory(id, { color: next }), () => done('Color updated'));
  };

  const archive = async (id: number) => {
    await change(() => settingsApi.archiveCategory(id), () => done('Archived — hidden from chips'));
  };

  const restore = async (id: number) => {
    await change(() => settingsApi.restoreCategory(id), () => done('Restored'));
  };

  const all = categories.data ?? [];
  const active = all.filter((c) => !c.archived);
  const archived = all.filter((c) => c.archived);

  return (
    <div>
      {categories.isLoading && <p>Loading…</p>}
      {categories.isError && <div className="empty">Could not load categories. <button className="btn" onClick={() => void categories.refetch()}>Retry</button></div>}
      {active.map((c) => (
        <div key={c.id} className="catrow">
          <input
            type="color"
            aria-label={`Color for ${c.name}`}
            value={c.color}
            disabled={busy}
            onChange={(e) => void recolor(c.id, e.target.value)}
            className="catdot"
          />
          <input
            className="catname"
            aria-label={`Name for ${c.name}`}
            defaultValue={c.name}
            key={`${c.id}-${c.name}`}
            disabled={busy}
            onBlur={(e) => {
              const next = e.target.value.trim();
              if (next && next !== c.name) void rename(c.id, next);
            }}
          />
          <span className="val mono">{openFor(c.id)} open</span>
          <button className="catx" title={`Archive ${c.name}`} aria-label={`Archive ${c.name}`} disabled={busy} onClick={() => void archive(c.id)}>×</button>
        </div>
      ))}
      {archived.length > 0 && (
        <>
          <div style={{ marginTop: 12, fontSize: 11, color: 'var(--faint)', textTransform: 'uppercase', letterSpacing: '.08em' }} className="mono">Archived</div>
          {archived.map((c) => (
            <div key={c.id} className="catrow archived">
              <span className="catdot" style={{ background: c.color }} />
              <span style={{ flex: 1 }}>{c.name}</span>
              <button className="btn ghost" style={{ padding: '5px 9px', fontSize: 12.5 }} disabled={busy} onClick={() => void restore(c.id)}>Restore</button>
            </div>
          ))}
        </>
      )}
      <div className="catadd">
        <input
          className="inp"
          placeholder="New category name"
          aria-label="New category name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void add(); }}
        />
        <button className="btn" onClick={() => void add()} disabled={busy}>Add</button>
      </div>
    </div>
  );
}
