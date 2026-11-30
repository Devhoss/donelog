import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ACCENT_HEX, ACCENT_NAMES, THEMES } from '../lib/contrast';
import { useTheme } from '../lib/settings';
import { api } from '../lib/api';
import type { ThemeName } from '../lib/types';
import { ExportModal, Toasts, useToasts } from '../components/ExportModal';
import { SettingsApiError, WEEK_START_OPTIONS, settingsApi, validateTelegram, type LiveSettings } from '../lib/settings-api';

const THEME_CARDS: [ThemeName, string, string][] = [
  ['near-black', 'Near-black', 'black base · charcoal cards'],
  ['charcoal', 'Charcoal', 'softer dark grey'],
  ['paper', 'Paper', 'daylight · off-white'],
];

function Card({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 'var(--rad)', padding: 16 }}>
      <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{title}</h3>
      <div style={{ color: 'var(--faint)', fontSize: 12, margin: '2px 0 12px' }}>{hint}</div>
      {children}
    </section>
  );
}

function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }) {
  return (
    <button className="toggle" aria-pressed={on} aria-label={label} onClick={() => onChange(!on)}>
      {on ? 'On' : 'Off'}
    </button>
  );
}

export function Settings({ onLogout }: { onLogout: () => void }) {
  const { state: themeState, setTheme, setAccent } = useTheme();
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

  const server = settings.data;
  const [digestOn, setDigestOn] = useState(true);
  const [digestTime, setDigestTime] = useState('08:30');
  const [remindDefault, setRemindDefault] = useState(true);
  const [weekStart, setWeekStart] = useState(6);
  const [defaultCatId, setDefaultCatId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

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

  const logout = async () => {
    try {
      await api.logout();
    } catch {}
    onLogout();
  };

  return (
    <div>
      <p style={{ fontFamily: 'var(--serif)', fontSize: 21, margin: '6px 0 14px' }}>
        Make it <em>yours</em>, without a redeploy.
      </p>

      {settings.isLoading && <p>Loading…</p>}
      {settings.isError && (
        <div className="empty">
          Could not load settings. <button className="btn" onClick={() => void settings.refetch()}>Retry</button>
        </div>
      )}

      {server && (
        <div style={{ display: 'grid', gap: 12 }}>
          <Card title="Surface theme" hint="persisted per user · applied live as CSS custom properties">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10 }}>
              {THEME_CARDS.map(([k, label, note]) => (
                <button
                  key={k}
                  aria-pressed={themeState.theme === k}
                  onClick={() => {
                    setTheme(k);
                    void persist({ theme: k });
                  }}
                  style={{
                    textAlign: 'left',
                    border: `1px solid ${themeState.theme === k ? 'var(--accent)' : 'var(--line)'}`,
                    borderRadius: 12,
                    padding: 12,
                    background: THEMES[k].surface,
                    color: THEMES[k].text,
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 600, fontSize: 13.5 }}>{label}</div>
                  <div style={{ fontSize: 12, color: THEMES[k].dim, marginTop: 2 }}>{note}</div>
                  <div style={{ display: 'flex', gap: 5, marginTop: 8 }}>
                    <span style={{ width: 14, height: 14, borderRadius: 4, background: THEMES[k].bg, border: '1px solid var(--line)' }} />
                    <span style={{ width: 14, height: 14, borderRadius: 4, background: THEMES[k].surface2 }} />
                    <span style={{ width: 14, height: 14, borderRadius: 4, background: 'var(--accent)' }} />
                  </div>
                </button>
              ))}
            </div>
            <div style={{ marginTop: 16, fontSize: 11, color: 'var(--faint)', textTransform: 'uppercase', letterSpacing: '.08em' }}>Accent</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
              {ACCENT_NAMES.map((k) => (
                <button
                  key={k}
                  className="sw"
                  aria-pressed={themeState.accent === k}
                  aria-label={`Accent ${k}`}
                  title={k}
                  style={{ background: ACCENT_HEX[k] }}
                  onClick={() => {
                    setAccent(k);
                    void persist({ accent: k });
                  }}
                />
              ))}
            </div>
            <p style={{ margin: '12px 0 0', fontSize: 12, color: 'var(--faint)', lineHeight: 1.5 }}>
              Theme and accent apply instantly (localStorage mirror) and sync to the server via PUT /api/settings.
            </p>
          </Card>

          <Card title="Reminders" hint="per-task remind_at + a daily digest · Africa/Cairo">
            <div className="settings-row">
              <span style={{ flex: 1 }}>
                Daily digest
                <span style={{ display: 'block', color: 'var(--dim)', fontSize: 12.5 }}>One message with today&apos;s due items and everything overdue.</span>
              </span>
              <input
                type="time"
                aria-label="Digest time"
                value={digestTime}
                disabled={saving}
                onChange={(e) => setDigestTime(e.target.value)}
                onBlur={() => {
                  if (server.digest_time !== digestTime) void persist({ digest_time: digestTime });
                }}
                style={{ background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 8, padding: '6px 8px', color: 'var(--text)' }}
              />
              <Toggle on={digestOn} label="Daily digest" onChange={(v) => { setDigestOn(v); void persist({ digest_on: v }); }} />
            </div>
            <div className="settings-row">
              <span style={{ flex: 1 }}>
                Default reminder
                <span style={{ display: 'block', color: 'var(--dim)', fontSize: 12.5 }}>At the due time when one is set, otherwise 09:00 local.</span>
              </span>
              <Toggle on={remindDefault} label="Reminder on by default" onChange={(v) => { setRemindDefault(v); void persist({ remind_default: v }); }} />
            </div>
          </Card>

          <Card title="Telegram channel" hint="daily digest + per-task reminders · token stored server-side only">
            <div className="settings-row">
              <span style={{ flex: 1 }} className="mono">
                {server.tg_bot || 'no bot'} · chat {server.tg_chat || '—'}
              </span>
              <span className={`pill ${server.tg_connected ? '' : 'off'}`}>
                <span className="dot" />
                {server.tg_connected ? 'connected' : 'not connected'}
              </span>
            </div>
            <ol style={{ margin: '10px 0', paddingLeft: 18, fontSize: 12.5, color: 'var(--dim)', lineHeight: 1.6 }}>
              <li>Talk to <b>@BotFather</b> in Telegram and send <span className="mono">/newbot</span> — copy the token it gives you.</li>
              <li>Paste the token below, then send <span className="mono">/start</span> to your new bot in Telegram.</li>
              <li>Press <b>Connect</b> — DoneLog reads the chat ID, stores the token server-side only, and sends a test digest.</li>
            </ol>
            <TelegramPairing push={push} />
          </Card>

          <Card title="Categories" hint="user data · archiving keeps every historical record intact">
            <CategoryEditor push={push} />
          </Card>

          <Card title="Locale & defaults" hint="Africa/Cairo · server-authoritative timestamps">
            <div className="settings-row">
              <span style={{ flex: 1 }}>
                Week starts on
                <span style={{ display: 'block', color: 'var(--dim)', fontSize: 12.5 }}>Drives “this week” in Review.</span>
              </span>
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
              <span style={{ flex: 1 }}>
                Default category
                <span style={{ display: 'block', color: 'var(--dim)', fontSize: 12.5 }}>Used when a capture has no #category token.</span>
              </span>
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

          <div className="settings-row">
            <span style={{ flex: 1 }}>Session</span>
            <button className="btn" onClick={() => void logout()}>Log out</button>
          </div>
        </div>
      )}

      <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} push={push} />
      <Toasts toasts={toasts} />
    </div>
  );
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
        placeholder="Bot token · 123456:ABC-DEF…"
        autoComplete="off"
        aria-label="Telegram bot token"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--text)', fontSize: 13.5 }}
      />
      <input
        type="text"
        inputMode="numeric"
        placeholder="Chat ID · e.g. 88421207 (auto-detected after /start)"
        aria-label="Telegram chat ID"
        value={chatId}
        onChange={(e) => setChatId(e.target.value)}
        style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--text)', fontSize: 13.5 }}
      />
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn primary" onClick={() => void connect()} disabled={busy}>Connect &amp; send test</button>
        <button className="btn" onClick={() => void disconnect()} disabled={busy}>Disconnect</button>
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
        <div key={c.id} className="settings-row">
          <input
            type="color"
            aria-label={`Color for ${c.name}`}
            value={c.color}
            disabled={busy}
            onChange={(e) => void recolor(c.id, e.target.value)}
            style={{ width: 38, height: 34, border: '1px solid var(--line)', borderRadius: 8, background: 'var(--bg)', padding: 2 }}
          />
          <span className="cat-dot" style={{ background: c.color }} />
          <input
            aria-label={`Name for ${c.name}`}
            defaultValue={c.name}
            key={`${c.id}-${c.name}`}
            disabled={busy}
            onBlur={(e) => {
              const next = e.target.value.trim();
              if (next && next !== c.name) void rename(c.id, next);
            }}
            style={{ flex: 1, minWidth: 0, background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 8, padding: '7px 9px', color: 'var(--text)' }}
          />
          <button className="btn" disabled={busy} onClick={() => void archive(c.id)}>Archive</button>
        </div>
      ))}
      {archived.length > 0 && (
        <>
          <div style={{ marginTop: 12, fontSize: 11, color: 'var(--faint)', textTransform: 'uppercase', letterSpacing: '.08em' }}>Archived</div>
          {archived.map((c) => (
            <div key={c.id} className="settings-row" style={{ opacity: 0.7 }}>
              <span className="cat-dot" style={{ background: c.color }} />
              <span style={{ flex: 1 }}>{c.name}</span>
              <button className="btn" disabled={busy} onClick={() => void restore(c.id)}>Restore</button>
            </div>
          ))}
        </>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center' }}>
        <input
          type="color"
          aria-label="New category color"
          value={color}
          onChange={(e) => setColor(e.target.value)}
          style={{ width: 38, height: 38, border: '1px solid var(--line)', borderRadius: 8, background: 'var(--bg)', padding: 2 }}
        />
        <input
          placeholder="New category name"
          aria-label="New category name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void add(); }}
          style={{ flex: 1, minWidth: 0, background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 8, padding: '9px 10px', color: 'var(--text)' }}
        />
        <button className="btn primary" onClick={() => void add()} disabled={busy}>Add</button>
      </div>
    </div>
  );
}
