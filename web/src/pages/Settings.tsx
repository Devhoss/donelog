import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ACCENT_HEX, ACCENT_NAMES, THEMES, accentForTheme, contrastRows, hueOnTheme, ratio } from '../lib/contrast';
import { useTheme } from '../lib/settings';
import { api, getApiBase, setApiBase } from '../lib/api';
import { isNative, normalizeServerUrl, writeStoredServerUrl } from '../lib/native';
import type { ThemeName } from '../lib/types';
import { ExportModal, Toasts, useToasts } from '../components/ExportModal';
import { SettingsApiError, WEEK_START_OPTIONS, settingsApi, validateTelegram, type LiveSettings } from '../lib/settings-api';
import { clearUserCache } from '../lib/query';
import { useUser } from '../lib/user';
import { COMMON_TIMEZONES, isValidTimezone, resolveTimezone, todayInZone } from '../lib/timezone';

const THEME_CARDS: [ThemeName, string, string][] = [
  ['near-black', 'Near-black', 'black base · charcoal cards'],
  ['charcoal', 'Charcoal', 'softer dark grey'],
  ['paper', 'Paper', 'daylight · off-white'],
];

function Card({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 'var(--rad)', padding: 16 }}>
      <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, letterSpacing: '-.01em', fontFamily: 'var(--sans, var(--ui))' }}>{title}</h3>
      <div className="mono" style={{ color: 'var(--faint)', fontSize: 11, marginBottom: 14, lineHeight: 1.5 }}>{hint}</div>
      {children}
    </section>
  );
}

function Sect({ children }: { children: React.ReactNode }) {
  return <div className="mono" style={{ margin: '22px 0 12px', fontSize: 9.5, letterSpacing: '.18em', textTransform: 'uppercase', color: 'var(--faint)' }}>{children}</div>;
}

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }) {
  return (
    <button
      aria-pressed={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      style={{
        width: 38, height: 22, borderRadius: 999, background: on ? 'var(--accent)' : 'var(--raise)',
        border: '1px solid var(--line)', position: 'relative', flex: 'none', transition: '.18s', cursor: 'pointer', padding: 0,
      }}
    >
      <span style={{
        position: 'absolute', top: 2, left: on ? 18 : 2, width: 16, height: 16, borderRadius: '50%',
        background: on ? 'var(--accent-ink)' : 'var(--faint)', transition: '.18s',
      }} />
    </button>
  );
}

export function Settings({ onLogout }: { onLogout: () => void }) {
  const { state: themeState, setTheme, setAccent } = useTheme();
  const { timezone, setTimezone } = useUser();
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
  const [defaultCatId, setDefaultCatId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [serverDraft, setServerDraft] = useState(() => (isNative() ? getApiBase() : ''));
  const [serverBusy, setServerBusy] = useState(false);

  useEffect(() => {
    if (server) {
      setDigestOn(server.digest_on);
      setDigestTime(server.digest_time);
      setRemindDefault(server.remind_default);
      setWeekStart(server.week_start);
      setDefaultCatId(server.default_category_id);
    }
  }, [server]);

  const persist = async (patch: Parameters<typeof settingsApi.put>[0], optimistic?: Partial<LiveSettings>) => {
    setSaving(true);
    try {
      const next = await settingsApi.put(patch);
      qc.setQueryData(['settings'], next);
      if (optimistic) push('ok', 'Saved', 'Server is the source of truth.');
      return next;
    } catch (e) {
      const err = e as SettingsApiError;
      push('danger', 'Save failed', err?.body || 'Could not persist settings.');
      void settings.refetch();
      return null;
    } finally {
      setSaving(false);
    }
  };

  const saveTimezone = async (tz: string) => {
    const next = resolveTimezone(tz);
    setTimezone(next);
    try {
      await api.putTimezone(next);
      qc.setQueryData(['settings'], (old: LiveSettings | undefined) => old ? { ...old, timezone: next } : old);
      push('ok', 'Timezone saved', next);
    } catch {
      push('danger', 'Save failed', 'Could not persist timezone.');
      void settings.refetch();
    }
  };

  const logout = async () => {
    try {
      await api.logout();
    } catch {}
    await clearUserCache(qc);
    onLogout();
  };

  const saveServer = async () => {
    const normalized = normalizeServerUrl(serverDraft);
    if (!normalized) {
      push('danger', 'Check the address', 'Enter an https:// server address.');
      return;
    }
    const previous = getApiBase();
    // Testing the address you are already signed in to must not sign you out.
    const unchanged = normalized.replace(/\/+$/, '') === previous.replace(/\/+$/, '');
    setApiBase(normalized);
    setServerBusy(true);
    try {
      const health = await api.healthz();
      if ((health as { _offline?: boolean })?._offline) throw new Error('offline');
      await writeStoredServerUrl(normalized);
      setServerDraft(normalized);
      if (unchanged) {
        push('ok', 'Server reachable', `${normalized} answered /api/healthz. Nothing changed.`);
        return;
      }
      await logout();
    } catch {
      setApiBase(previous);
      push('danger', 'Could not reach that server', 'Nothing changed — check the address and Tailscale.');
    } finally {
      setServerBusy(false);
    }
  };

  return (
    <div>
      <p style={{ fontFamily: 'var(--serif)', fontSize: 34, lineHeight: 1.1, letterSpacing: '-.02em', margin: '0 0 18px', maxWidth: 520 }}>
        Make it <em style={{ color: 'var(--accent)', fontStyle: 'italic' }}>yours</em>, without a redeploy.
      </p>

      {settings.isLoading && <p>Loading…</p>}
      {settings.isError && (
        <div className="empty">
          Could not load settings. <button className="btn" onClick={() => void settings.refetch()}>Retry</button>
        </div>
      )}

      {server && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 12, alignItems: 'start' }} className="settings-grid">
          <Card title="Surface theme" hint="persisted per user · applied live as CSS custom properties">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8 }}>
              {THEME_CARDS.map(([k, label, note]) => {
                const t = THEMES[k];
                return (
                  <button
                    key={k}
                    aria-pressed={themeState.theme === k}
                    onClick={() => {
                      setTheme(k);
                      void persist({ theme: k });
                    }}
                    style={{
                      textAlign: 'left', border: `1px solid ${themeState.theme === k ? 'var(--accent)' : 'var(--line)'}`,
                      borderRadius: 12, padding: 9, background: 'var(--bg)', color: 'var(--text)', cursor: 'pointer',
                    }}
                  >
                    <span style={{ display: 'block', height: 46, borderRadius: 8, border: '1px solid var(--line)', marginBottom: 7, position: 'relative', overflow: 'hidden', background: t.bg }}>
                      <i style={{ position: 'absolute', left: 7, right: 7, top: 8, height: 5, borderRadius: 3, display: 'block', background: t.surface }} />
                      <i style={{ position: 'absolute', left: 7, right: 7, top: 19, height: 5, borderRadius: 3, display: 'block', background: t.surface2 }} />
                      <i style={{ position: 'absolute', left: 7, top: 30, width: '46%', height: 5, borderRadius: 3, display: 'block', background: accentForTheme(k, themeState.accent) }} />
                    </span>
                    <b style={{ fontSize: 12.5, fontWeight: 500, display: 'block' }}>{label}</b>
                    <span className="mono" style={{ fontSize: 9.5, color: 'var(--faint)', letterSpacing: '.1em', textTransform: 'uppercase' }}>{note}</span>
                  </button>
                );
              })}
            </div>
            <Sect>Accent</Sect>
            <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
              {ACCENT_NAMES.map((k) => (
                <button
                  key={k}
                  aria-pressed={themeState.accent === k}
                  aria-label={`Accent ${k}`}
                  title={k}
                  onClick={() => {
                    setAccent(k);
                    void persist({ accent: k });
                  }}
                  style={{
                    width: 26, height: 26, borderRadius: 8, border: '1px solid var(--line)', cursor: 'pointer', padding: 0,
                    background: hueOnTheme(ACCENT_HEX[k], themeState.theme),
                    boxShadow: themeState.accent === k ? '0 0 0 2px var(--bg), 0 0 0 4px var(--text)' : 'none',
                  }}
                />
              ))}
            </div>
            <p style={{ margin: '12px 0 0', fontSize: 12, color: 'var(--faint)', lineHeight: 1.5 }}>
              The accent drives only UI action colour — primary buttons, selected states, focus rings, active tabs. Category dots and chart series keep their own hues, so meaning never depends on the accent.
            </p>
            <Sect>Contrast · this combination</Sect>
            <div>
              {contrastRows(themeState.theme, themeState.accent, (categories.data ?? []).filter((c) => !c.archived).map((c) => ({ name: c.name, color: c.color }))).map((row) => {
                const r = ratio(row.fg, row.bg);
                const pass = r >= row.min;
                return (
                  <div key={row.label} style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--mono)', fontSize: 11.5, padding: '7px 0', borderBottom: '1px solid var(--line-soft)' }}>
                    <span aria-hidden="true" style={{ width: 24, height: 17, borderRadius: 4, background: row.bg, color: row.fg, border: '1px solid var(--line)', flex: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 9.5 }}>Aa</span>
                    <span style={{ flex: 1, color: 'var(--dim)' }}>{row.label}</span>
                    <span style={{ color: 'var(--faint)' }}>{r.toFixed(2)}:1 / {row.min}</span>
                    <span style={{ padding: '1px 6px', borderRadius: 5, fontSize: 10.5, border: '1px solid', color: pass ? 'var(--ok)' : 'var(--danger)', borderColor: pass ? 'var(--ok)' : 'var(--danger)' }}>{pass ? 'pass' : 'fail'}</span>
                  </div>
                );
              })}
            </div>
          </Card>

          <Card title="Reminders" hint="per-task remind_at + a daily digest · Telegram bot for MVP">
            <div className="settings-row">
              <div style={{ flex: 1, minWidth: 0 }}>
                <b style={{ fontSize: 13.5, fontWeight: 500, display: 'block' }}>Daily digest</b>
                <span style={{ display: 'block', fontSize: 12, color: 'var(--faint)', marginTop: 2, lineHeight: 1.45 }}>One message with today's due items and everything overdue.</span>
              </div>
              <input
                type="time"
                aria-label="Digest time"
                value={digestTime}
                disabled={saving}
                onChange={(e) => setDigestTime(e.target.value)}
                onBlur={() => {
                  if (server.digest_time !== digestTime) void persist({ digest_time: digestTime });
                }}
                style={{ padding: '6px 9px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text)', fontFamily: 'var(--mono)', fontSize: 12.5, width: 132 }}
              />
              <Switch on={digestOn} label="Daily digest" onChange={(v) => { setDigestOn(v); void persist({ digest_on: v }); }} />
            </div>
            <div className="settings-row">
              <div style={{ flex: 1, minWidth: 0 }}>
                <b style={{ fontSize: 13.5, fontWeight: 500, display: 'block' }}>Default reminder</b>
                <span style={{ display: 'block', fontSize: 12, color: 'var(--faint)', marginTop: 2, lineHeight: 1.45 }}>At the due time when one is set, otherwise 09:00 local.</span>
              </div>
              <Switch on={remindDefault} label="Reminder on by default" onChange={(v) => { setRemindDefault(v); void persist({ remind_default: v }); }} />
            </div>
            <div className="settings-row">
              <div style={{ flex: 1, minWidth: 0 }}>
                <b style={{ fontSize: 13.5, fontWeight: 500, display: 'block' }}>Telegram channel</b>
                <span className="mono" style={{ display: 'block', fontSize: 12, color: 'var(--faint)', marginTop: 2 }}>
                  {server.tg_connected ? `${server.tg_bot || '@hoss_donelog_bot'} · chat ${server.tg_chat || '—'}` : 'Not connected — reminders queue locally'}
                </span>
              </div>
              <span style={{ padding: '1px 6px', borderRadius: 5, fontSize: 10.5, border: '1px solid', fontFamily: 'var(--mono)', color: server.tg_connected ? 'var(--ok)' : 'var(--danger)', borderColor: server.tg_connected ? 'var(--ok)' : 'var(--danger)' }}>
                {server.tg_connected ? 'connected' : 'not connected'}
              </span>
            </div>
            <Sect>Connect your Telegram bot</Sect>
            <ol style={{ margin: '0 0 10px', paddingLeft: 18, fontSize: 12.5, color: 'var(--dim)', lineHeight: 1.6 }}>
              <li>Talk to <b>@BotFather</b> in Telegram and send <span className="mono">/newbot</span> — copy the token it gives you.</li>
              <li>Paste the token below, then send <span className="mono">/start</span> to your new bot in Telegram.</li>
              <li>Press <b>Connect</b> — DoneLog reads the chat ID, stores the token server-side only, and sends a test digest.</li>
            </ol>
            <TelegramPairing push={push} />
            <Sect>Digest preview · what the scheduler sends</Sect>
            <div className="mono" style={{ border: '1px solid var(--line)', borderRadius: 12, background: 'var(--bg)', padding: 12, fontSize: 11.5, lineHeight: 1.7, color: 'var(--dim)', whiteSpace: 'pre-wrap', maxHeight: 190, overflow: 'auto' }}>
              {digestOn ? buildDigestPreview(tasksQ.data ?? [], timezone) : 'Daily digest is off.\nPer-task reminders still fire at remind_at.'}
            </div>
            <button className="btn" style={{ marginTop: 10 }} onClick={() => push('ok', 'Test digest sent', server.tg_connected ? `${server.tg_bot} · chat ${server.tg_chat}` : 'Not connected — sent as a preview instead.')}>
              Send a test digest now
            </button>
          </Card>

          <Card title="Categories" hint="user data · archiving keeps every historical record intact">
            <CategoryEditor push={push} />
          </Card>

          <Card title="Locale & defaults" hint={`${timezone} · server-authoritative timestamps`}>
            <div className="settings-row">
              <div style={{ flex: 1, minWidth: 0 }}>
                <b style={{ fontSize: 13.5, fontWeight: 500, display: 'block' }}>Week starts on</b>
                <span style={{ display: 'block', fontSize: 12, color: 'var(--faint)', marginTop: 2 }}>Drives “this week” in Review and the weekday parser.</span>
              </div>
              <select
                aria-label="Week start"
                value={weekStart}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setWeekStart(v);
                  void persist({ week_start: v });
                }}
                style={{ background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 8, padding: '6px 8px', color: 'var(--text)' }}
              >
                {WEEK_START_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            <div className="settings-row">
              <div style={{ flex: 1, minWidth: 0 }}>
                <b style={{ fontSize: 13.5, fontWeight: 500, display: 'block' }}>Timezone</b>
                <span style={{ display: 'block', fontSize: 12, color: 'var(--faint)', marginTop: 2 }}>Used for all displayed times.</span>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <select
                  aria-label="Timezone"
                  value={timezone}
                  onChange={(e) => void saveTimezone(e.target.value)}
                  style={{ background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 8, padding: '6px 8px', color: 'var(--text)' }}
                >
                  {COMMON_TIMEZONES.map((z) => <option key={z} value={z}>{z}</option>)}
                </select>
                <input
                  aria-label="Custom IANA timezone"
                  placeholder="e.g. Europe/Paris"
                  defaultValue={timezone}
                  key={timezone}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v && v !== timezone) {
                      if (!isValidTimezone(v)) { push('danger', 'Invalid timezone', 'Use an IANA name like Europe/Paris.'); e.target.value = timezone; return; }
                      void saveTimezone(v);
                    }
                  }}
                  style={{ padding: '6px 9px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text)', fontSize: 12, width: 150 }}
                />
              </div>
            </div>
            <div className="settings-row">
              <div style={{ flex: 1, minWidth: 0 }}>
                <b style={{ fontSize: 13.5, fontWeight: 500, display: 'block' }}>Default category</b>
                <span style={{ display: 'block', fontSize: 12, color: 'var(--faint)', marginTop: 2 }}>Used when a capture has no #category token.</span>
              </div>
              <select
                aria-label="Default category"
                value={defaultCatId ?? ''}
                onChange={(e) => {
                  const v = e.target.value === '' ? null : Number(e.target.value);
                  setDefaultCatId(v);
                  void persist({ default_category_id: v });
                }}
                style={{ background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 8, padding: '6px 8px', color: 'var(--text)' }}
              >
                <option value="">None</option>
                {(categories.data ?? []).filter((c) => !c.archived).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          </Card>

          <Card title="Export & backup" hint="One JSON snapshot + one Markdown file per month">
            <button className="btn primary" onClick={() => setExportOpen(true)}>Export &amp; backup</button>
            <p style={{ color: 'var(--faint)', fontSize: 12, margin: '10px 0 0' }}>SQLite lives in ./data — backed up with /opt/stacks.</p>
          </Card>

          <Card title="Session" hint="One user · password login · httpOnly session cookie">
            <p style={{ color: 'var(--dim)', fontSize: 13.5, margin: '0 0 12px', lineHeight: 1.5 }}>
              Signing out returns you to the login page. Your data, themes and offline queue stay on this device and the server.
            </p>
            <button className="btn logout-btn" onClick={() => setConfirmLogout(true)}>Log out</button>
            {confirmLogout && (
              <div className="logout-confirm" role="alertdialog" aria-label="Confirm log out">
                <p>Log out of DoneLog on this device?</p>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button className="btn ghost" onClick={() => setConfirmLogout(false)}>Cancel</button>
                  <button className="btn logout-btn" onClick={() => void logout()}>Yes, log out</button>
                </div>
              </div>
            )}
          </Card>

          {isNative() && (
            <Card title="Server" hint="the phone app talks to this address · stored on this device only">
              <p className="mono" style={{ fontSize: 12, color: 'var(--dim)', wordBreak: 'break-all', margin: '0 0 10px' }}>{getApiBase()}</p>
              <input
                type="url"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                aria-label="Server address"
                placeholder="https://…"
                value={serverDraft}
                onChange={(e) => setServerDraft(e.target.value)}
                style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text)', fontSize: 13 }}
              />
              <button className="btn" style={{ marginTop: 8 }} disabled={serverBusy} onClick={() => void saveServer()}>
                {serverBusy ? 'Checking…' : 'Test & save'}
              </button>
              <p style={{ color: 'var(--faint)', fontSize: 12, margin: '8px 0 0', lineHeight: 1.5 }}>
                Changing the address signs you out, so the next login uses it.
              </p>
            </Card>
          )}
        </div>
      )}

      <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} push={push} />
      <Toasts toasts={toasts} />
      <style>{`@media (max-width: 1180px){ .settings-grid{ grid-template-columns: 1fr !important; } }`}</style>
    </div>
  );
}

function buildDigestPreview(tasks: { title: string; status: string; due_at?: string; due_time?: string; priority: string; category_id?: number }[], timezone: string): string {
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
  s += `sent 08:30 ${timezone} → Telegram\n\n`;
  s += `DUE TODAY (${today.length})\n`;
  s += today.length ? today.map((t) => `• ${t.priority === 'flag' ? '⚑ ' : ''}${t.title}${t.due_time ? ` · ${t.due_time}` : ''}`).join('\n') : '— nothing —';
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
    try {
      const next = await settingsApi.telegramConnect(token, chatId);
      qc.setQueryData(['settings'], next);
      setToken('');
      push('ok', 'Telegram connected', next.tg_bot || 'Test message sent.');
    } catch (e) {
      const apiErr = e as SettingsApiError;
      push('danger', 'Telegram connect failed', apiErr?.body || 'Nothing was stored — check the token and chat ID.');
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      const next = await settingsApi.telegramDisconnect();
      qc.setQueryData(['settings'], next);
      push('ok', 'Telegram disconnected');
    } catch {
      push('danger', 'Disconnect failed');
    } finally {
      setBusy(false);
    }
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
        placeholder="Chat ID · e.g. 88421207 (auto-detected after /start)"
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

function CategoryEditor({ push }: { push: (tone: 'ok' | 'warn' | 'danger' | 'info', title: string, body?: string) => void }) {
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

  const add = async () => {
    const n = name.trim();
    if (!n) {
      push('danger', 'Name required', 'Give the category a name.');
      return;
    }
    setBusy(true);
    try {
      await settingsApi.createCategory(n, color);
      setName('');
      done('Category added');
    } catch {
      fail();
    } finally {
      setBusy(false);
    }
  };

  const rename = async (id: number, next: string) => {
    setBusy(true);
    try {
      await settingsApi.patchCategory(id, { name: next });
      done('Renamed');
    } catch {
      fail();
    } finally {
      setBusy(false);
    }
  };

  const recolor = async (id: number, next: string) => {
    setBusy(true);
    try {
      await settingsApi.patchCategory(id, { color: next });
      done('Color updated');
    } catch {
      fail();
    } finally {
      setBusy(false);
    }
  };

  const archive = async (id: number) => {
    setBusy(true);
    try {
      await settingsApi.archiveCategory(id);
      done('Archived — hidden from chips');
    } catch {
      fail();
    } finally {
      setBusy(false);
    }
  };

  const restore = async (id: number) => {
    setBusy(true);
    try {
      await settingsApi.restoreCategory(id);
      done('Restored');
    } catch {
      fail();
    } finally {
      setBusy(false);
    }
  };

  const all = categories.data ?? [];
  const active = all.filter((c) => !c.archived);
  const archived = all.filter((c) => c.archived);

  return (
    <div>
      {categories.isLoading && <p>Loading…</p>}
      {categories.isError && <div className="empty">Could not load categories. <button className="btn" onClick={() => void categories.refetch()}>Retry</button></div>}
      {active.map((c) => (
        <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '8px 0', borderBottom: '1px solid var(--line-soft)' }}>
          <input
            type="color"
            aria-label={`Color for ${c.name}`}
            value={c.color}
            disabled={busy}
            onChange={(e) => void recolor(c.id, e.target.value)}
            style={{ width: 28, height: 28, padding: 0, border: '1px solid var(--line)', borderRadius: 8, background: 'none', flex: 'none', cursor: 'pointer' }}
          />
          <input
            aria-label={`Name for ${c.name}`}
            defaultValue={c.name}
            key={`${c.id}-${c.name}`}
            disabled={busy}
            onBlur={(e) => {
              const next = e.target.value.trim();
              if (next && next !== c.name) void rename(c.id, next);
            }}
            style={{ flex: 1, minWidth: 0, padding: '6px 9px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-2)', fontSize: 13.5, color: 'var(--text)' }}
          />
          <button className="btn ghost" style={{ padding: '5px 9px', fontSize: 12.5 }} disabled={busy} onClick={() => void archive(c.id)}>Archive</button>
        </div>
      ))}
      {archived.length > 0 && (
        <>
          <div style={{ marginTop: 12, fontSize: 11, color: 'var(--faint)', textTransform: 'uppercase', letterSpacing: '.08em' }} className="mono">Archived</div>
          {archived.map((c) => (
            <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '8px 0', borderBottom: '1px solid var(--line-soft)', opacity: 0.45 }}>
              <span className="cat-dot" style={{ background: c.color }} />
              <span style={{ flex: 1 }}>{c.name}</span>
              <button className="btn ghost" style={{ padding: '5px 9px', fontSize: 12.5 }} disabled={busy} onClick={() => void restore(c.id)}>Restore</button>
            </div>
          ))}
        </>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <input
          placeholder="New category name"
          aria-label="New category name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void add(); }}
          style={{ flex: 1, minWidth: 0, padding: '7px 10px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-2)', fontSize: 13.5, color: 'var(--text)' }}
        />
        <button className="btn" onClick={() => void add()} disabled={busy}>Add</button>
      </div>
    </div>
  );
}
