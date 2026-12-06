import { useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { ApiError, AuthChangedError, ServerSwitchError, activateNativeServer, api, assertAuthCurrent, captureAuth, getApiBase, hasNativeServerUrl, setWebAccountId } from '../lib/api';
import { isNative, normalizeServerUrl } from '../lib/native';
import { normalizeMe, validateLogin, validateSignup, type User } from '../lib/auth';
import { activateOfflineIdentity } from '../lib/offline';
import { restoreCache } from '../lib/query';
import { useUser } from '../lib/user';
import { Mark, Wordmark } from './Brand';

type Mode = 'login' | 'signup';

export async function fetchMe(fallback: User | null): Promise<User | null> {
  try {
    const me = await api.getMe();
    return normalizeMe(me) ?? fallback;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    return fallback;
  }
}

export async function completeSignIn(
  fallback: User | null,
  client: QueryClient,
  setUser: (user: User) => void,
  onDone: () => void,
): Promise<void> {
  let auth = captureAuth();
  if (!auth.native) {
    const accountId = fallback?.id;
    if (!fallback || accountId === undefined || !Number.isSafeInteger(accountId) || accountId <= 0) throw new Error('Sign-in did not return a user.');
    setWebAccountId(accountId);
    auth = captureAuth();
  }
  const user = await fetchMe(fallback);
  assertAuthCurrent(auth, 'Credentials changed during sign-in.');
  if (!user || user.id === undefined || !Number.isSafeInteger(user.id) || user.id <= 0) throw new Error('Sign-in did not return a user.');
  if (!auth.native && user.id !== auth.webAccountId) throw new AuthChangedError('Credentials changed during sign-in.');
  const changed = await activateOfflineIdentity(user, client);
  assertAuthCurrent(auth, 'Credentials changed during sign-in.');
  if (changed) await restoreCache(client);
  assertAuthCurrent(auth, 'Credentials changed during sign-in.');
  setUser(user);
  onDone();
}

export function Login({ onDone }: { onDone: () => void }) {
  const { setUser } = useUser();
  const qc = useQueryClient();
  const [mode, setMode] = useState<Mode>('login');
  const [resetStage, setResetStage] = useState<0 | 1 | 2>(0);
  const [resetRequested, setResetRequested] = useState(false);
  const [showResetForm, setShowResetForm] = useState(false);
  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  // The native app has no same-origin server: ask for the address once, test
  // it, then keep it in app-private storage (changeable in Settings).
  const [needsServer, setNeedsServer] = useState(() => isNative() && !hasNativeServerUrl());
  const [serverUrl, setServerUrl] = useState(() => (hasNativeServerUrl() ? getApiBase() : ''));
  const [serverErr, setServerErr] = useState('');
  const [serverBusy, setServerBusy] = useState(false);
  // Whether a server is already saved, so the login card can offer the way back
  // to that address and the address screen can offer the way back to log in.
  const [savedServer] = useState(() => isNative() && hasNativeServerUrl());

  const switchMode = (m: Mode) => {
    setMode(m);
    setErr('');
    setPassword('');
    setConfirm('');
  };

  const submitServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (serverBusy) return;
    const normalized = normalizeServerUrl(serverUrl);
    if (!normalized) {
      setServerErr('Enter the HTTPS address of your server.');
      return;
    }
    setServerBusy(true);
    setServerErr('');
    try {
      await activateNativeServer(normalized);
      setServerUrl(normalized);
      setNeedsServer(false);
      setErr('');
    } catch (err) {
      if (err instanceof ServerSwitchError && err.stage === 'probe') {
        setServerErr('Could not reach that server. Check the address and that Tailscale is connected.');
      } else if (err instanceof ServerSwitchError && err.stage === 'revoke') {
        setServerErr('Could not clear saved credentials. The server was not activated.');
      } else if (err instanceof ServerSwitchError && err.stage === 'persist') {
        setServerErr('The server answered, but its address could not be saved. The server was not activated.');
      } else {
        setServerErr('Could not activate that server. Try again.');
      }
    } finally {
      setServerBusy(false);
    }
  };

  const submitLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const vErr = validateLogin(identifier, password);
    if (vErr) { setErr(vErr); return; }
    setBusy(true);
    setErr('');
    try {
      const res = await api.login(identifier.trim(), password);
      await completeSignIn(normalizeMe(res as unknown), qc, setUser, onDone);
    } catch (err: any) {
      if (err instanceof AuthChangedError) return;
      setErr(err?.status === 401 ? 'Wrong credentials.' : 'Could not log in.');
    } finally {
      setBusy(false);
    }
  };

  const submitSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const vErr = validateSignup({ email, username, password, confirm });
    if (vErr) { setErr(vErr); return; }
    setBusy(true);
    setErr('');
    try {
      const res = await api.signup(email.trim(), username.trim(), password);
      await completeSignIn(normalizeMe(res as unknown), qc, setUser, onDone);
      // A brand-new account starts on the design's defaults; existing accounts
      // keep whatever they already saved. Best effort: sign-in already finished.
      void api.putSettings({ accent: 'blue', row_style: 'wash' }).catch(() => {});
    } catch (err: any) {
      if (err instanceof AuthChangedError) return;
      if (err?.status === 409) setErr('That email or username is already taken.');
      else if (err?.status === 400) setErr('Check the fields and try again.');
      else setErr('Could not create the account.');
    } finally {
      setBusy(false);
    }
  };

  const submitResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !identifier) return;
    setBusy(true);
    setErr('');
    try {
      await api.resetRequest(identifier.trim());
      setResetRequested(true);
      setShowResetForm(false);
      setResetStage(1);
    } catch (err) {
      if (err instanceof AuthChangedError) return;
      setErr('Could not request a reset.');
    } finally {
      setBusy(false);
    }
  };

  const submitResetConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !resetCode || newPassword.length < 8) return;
    setBusy(true);
    setErr('');
    try {
      await api.resetConfirm(resetCode, newPassword);
      setResetStage(2);
      setResetCode('');
      setNewPassword('');
      setPassword('');
    } catch (err: any) {
      if (err instanceof AuthChangedError) return;
      setErr(err?.status === 400 ? 'Reset code invalid or expired — request a new one.' : 'Could not reset the password.');
    } finally {
      setBusy(false);
    }
  };

  if (needsServer) {
    return (
      <div className="login-wrap" style={{ background: 'var(--ink-0)' }}>
        <div className="login-card" style={{ width: 'min(420px,94vw)', padding: 36 }}>
          <div style={{ textAlign: 'center', marginBottom: 28 }}>
            <Mark size={56} />
            <div style={{ marginTop: 16 }}><Wordmark size={30} /></div>
            <p style={{ fontFamily: 'var(--serif)', fontStyle: 'italic', fontSize: 22, color: 'var(--dim)', margin: '10px 0 0' }}>Nothing is deleted.</p>
          </div>
          <p className="sub" style={{ textAlign: 'center' }}>Connect to your DoneLog server.</p>
          <form onSubmit={(e) => void submitServer(e)}>
            <label htmlFor="server-url" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>Server address</label>
            <input
              id="server-url"
              type="url"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="off"
              placeholder="https://…"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              style={{ padding: 13, marginBottom: 10 }}
            />
            <p className={`err${serverErr ? ' on' : ''}`} role="alert">{serverErr}</p>
            <button className="btn primary" style={{ width: '100%', padding: 13, fontSize: 15 }} type="submit" disabled={serverBusy || !serverUrl.trim()}>
              {serverBusy ? 'Checking…' : 'Connect'}
            </button>
          </form>
          <p style={{ color: 'var(--faint)', fontSize: 12, lineHeight: 1.5, marginTop: 14 }}>
            The https:// address of your server, tested before it is saved. Kept on this device only — change it later in Settings.
          </p>
          {savedServer && (
            <p style={{ textAlign: 'center', marginTop: 10, fontSize: 13, color: 'var(--dim)' }}>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => {
                  setNeedsServer(false);
                  setServerErr('');
                  setErr('');
                }}
              >
                Back to log in
              </button>
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="login-wrap" style={{ background: 'var(--ink-0)' }}>
      <div className="login-card" style={{ width: 'min(420px,94vw)', padding: 36 }}>
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
          <Mark size={56} />
          <div style={{ marginTop: 16 }}><Wordmark size={30} /></div>
          <p style={{ fontFamily: 'var(--serif)', fontStyle: 'italic', fontSize: 22, color: 'var(--dim)', margin: '10px 0 0' }}>Nothing is deleted.</p>
        </div>
        <p className="sub" style={{ textAlign: 'center' }}>A done-list, not a to-do list.</p>
        <div style={{ display: 'flex', gap: 8, marginBottom: 18 }} role="tablist" aria-label="Auth">
          <button type="button" role="tab" aria-selected={mode === 'login'} onClick={() => switchMode('login')} className={mode === 'login' ? 'btn primary' : 'btn ghost'} style={{ flex: 1, padding: 10 }}>Log in</button>
          <button type="button" role="tab" aria-selected={mode === 'signup'} onClick={() => switchMode('signup')} className={mode === 'signup' ? 'btn primary' : 'btn ghost'} style={{ flex: 1, padding: 10 }}>Create account</button>
        </div>
        {showResetForm ? (
          <form onSubmit={(e) => void submitResetRequest(e)}>
            <p style={{ color: 'var(--dim)', fontSize: 13.5, lineHeight: 1.5 }}>Enter your email or username. If an account matches, a reset code will be sent to its linked Telegram chat. Codes expire after 1 hour.</p>
            <label htmlFor="reset-id" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>Email or username</label>
            <input id="reset-id" type="text" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" style={{ padding: 13, marginBottom: 14 }} />
            <p className={`err${err ? ' on' : ''}`} role="alert">{err}</p>
            <button className="btn primary" style={{ width: '100%', padding: 13, fontSize: 15 }} type="submit" disabled={busy || !identifier}>Request reset code</button>
            <p style={{ textAlign: 'center', marginTop: 14, fontSize: 13, color: 'var(--dim)' }}>
              <button type="button" className="btn ghost sm" onClick={() => { setShowResetForm(false); setErr(''); }}>Back to log in</button>
            </p>
          </form>
        ) : mode === 'login' && resetStage === 0 ? (
          <form onSubmit={(e) => void submitLogin(e)}>
            <label htmlFor="identifier" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>Email or username</label>
            <input id="identifier" type="text" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" style={{ padding: 13, marginBottom: 14 }} />
            <label htmlFor="pw" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>Password</label>
            <div className="pw-wrap">
              <input id="pw" type={showPw ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" style={{ padding: 13 }} />
              <button type="button" className="pw-eye" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? 'Hide password' : 'Show password'} aria-pressed={showPw}>{showPw ? 'Hide' : 'Show'}</button>
            </div>
            <p className={`err${err ? ' on' : ''}`} role="alert">{err}</p>
            <button className="btn primary" style={{ width: '100%', padding: 13, fontSize: 15 }} type="submit" disabled={busy || !identifier || !password}>Sign in</button>
            <p style={{ textAlign: 'center', marginTop: 14, fontSize: 13, color: 'var(--dim)' }}>
              <button type="button" className="btn ghost sm" onClick={() => { setShowResetForm(true); setErr(''); }}>Forgot password?</button>
            </p>
            <p style={{ textAlign: 'center', marginTop: 6, fontSize: 13, color: 'var(--dim)' }}>
              <button type="button" className="btn ghost sm" onClick={() => { setResetStage(1); setResetRequested(false); setErr(''); }}>I have a reset code</button>
            </p>
            <p style={{ textAlign: 'center', marginTop: 6, fontSize: 13, color: 'var(--dim)' }}>
              No account yet? <button type="button" className="btn ghost sm" onClick={() => switchMode('signup')}>Create one</button>
            </p>
            {savedServer && (
              <p style={{ textAlign: 'center', marginTop: 6, fontSize: 13, color: 'var(--dim)' }}>
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => {
                    setServerUrl(getApiBase());
                    setNeedsServer(true);
                    setErr('');
                  }}
                >
                  Change server
                </button>
              </p>
            )}
          </form>
        ) : mode === 'login' ? (
          resetStage === 1 ? (
            <form onSubmit={(e) => void submitResetConfirm(e)}>
              <p style={{ color: 'var(--dim)', fontSize: 13.5, lineHeight: 1.5 }}>{resetRequested ? 'Request received. If an account matched, a reset code was sent to its linked Telegram chat. Enter it below.' : 'Enter the reset code sent to your account’s linked Telegram chat, or supplied by your server operator.'}</p>
              <label htmlFor="reset-code" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>Reset code</label>
              <input id="reset-code" type="text" inputMode="text" value={resetCode} onChange={(e) => setResetCode(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="one-time-code" style={{ padding: 13, marginBottom: 14 }} />
              <label htmlFor="new-pw-reset" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>New password</label>
              <input id="new-pw-reset" type={showPw ? 'text' : 'password'} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" style={{ padding: 13 }} />
              <p className={`err${err ? ' on' : ''}`} role="alert">{err}</p>
              <button className="btn primary" style={{ width: '100%', padding: 13, fontSize: 15 }} type="submit" disabled={busy || !resetCode || newPassword.length < 8}>Reset password</button>
              <p style={{ color: 'var(--faint)', fontSize: 12, lineHeight: 1.5 }}>If you run this server, you can reset the password with the <code>donelog reset-password</code> command.</p>
              <p style={{ textAlign: 'center', marginTop: 14, fontSize: 13, color: 'var(--dim)' }}>
                <button type="button" className="btn ghost sm" onClick={() => { setResetStage(0); setResetRequested(false); setResetCode(''); setNewPassword(''); setErr(''); }}>Back to log in</button>
              </p>
            </form>
          ) : (
            <div>
              <p style={{ color: 'var(--ok)', fontSize: 14, textAlign: 'center' }}>Password reset. Log in with your new password.</p>
              <button className="btn primary" style={{ width: '100%', padding: 13, fontSize: 15, marginTop: 12 }} onClick={() => { setResetStage(0); setMode('login'); }}>Back to log in</button>
            </div>
          )
        ) : (
          <form onSubmit={(e) => void submitSignup(e)}>
            <label htmlFor="email" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>Email</label>
            <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" style={{ padding: 13, marginBottom: 14 }} />
            <label htmlFor="username" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>Username</label>
            <input id="username" type="text" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" style={{ padding: 13, marginBottom: 14 }} />
            <label htmlFor="new-pw" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>Password</label>
            <div className="pw-wrap" style={{ marginBottom: 14 }}>
              <input id="new-pw" type={showPw ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" style={{ padding: 13 }} />
              <button type="button" className="pw-eye" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? 'Hide password' : 'Show password'} aria-pressed={showPw}>{showPw ? 'Hide' : 'Show'}</button>
            </div>
            <label htmlFor="confirm-pw" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>Confirm password</label>
            <div className="pw-wrap">
              <input id="confirm-pw" type={showPw ? 'text' : 'password'} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" style={{ padding: 13 }} />
              <button type="button" className="pw-eye" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? 'Hide passwords' : 'Show passwords'} aria-pressed={showPw}>{showPw ? 'Hide' : 'Show'}</button>
            </div>
            <p className={`err${err ? ' on' : ''}`} role="alert">{err}</p>
            <button className="btn primary" style={{ width: '100%', padding: 13, fontSize: 15 }} type="submit" disabled={busy}>Create account</button>
            <p style={{ textAlign: 'center', marginTop: 14, fontSize: 13, color: 'var(--dim)' }}>
              Already have an account? <button type="button" className="btn ghost sm" onClick={() => switchMode('login')}>Log in</button>
            </p>
          </form>
        )}
        <p className="mono" style={{ textAlign: 'center', color: 'var(--faint)', fontSize: 11, marginTop: 20 }}>DoneLog · a personal changelog · self-hosted</p>
      </div>
    </div>
  );
}
