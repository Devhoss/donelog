import { useState } from 'react';
import { api } from '../lib/api';
import { normalizeMe, validateLogin, validateSignup, type User } from '../lib/auth';
import { useUser } from '../lib/user';
import { Mark, Wordmark } from './Brand';

type Mode = 'login' | 'signup';

async function fetchMe(fallback: User | null): Promise<User | null> {
  try {
    const me = await api.getMe();
    return normalizeMe(me) ?? fallback;
  } catch {
    return fallback;
  }
}

export function Login({ onDone }: { onDone: () => void }) {
  const { setUser } = useUser();
  const [mode, setMode] = useState<Mode>('login');
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const switchMode = (m: Mode) => {
    setMode(m);
    setErr('');
    setPassword('');
    setConfirm('');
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
      const user = await fetchMe(normalizeMe(res as unknown));
      if (user) setUser(user);
      onDone();
    } catch (err: any) {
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
      const user = await fetchMe(normalizeMe(res as unknown));
      if (user) setUser(user);
      onDone();
    } catch (err: any) {
      if (err?.status === 409) setErr('That email or username is already taken.');
      else if (err?.status === 400) setErr('Check the fields and try again.');
      else setErr('Could not create the account.');
    } finally {
      setBusy(false);
    }
  };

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
        {mode === 'login' ? (
          <form onSubmit={(e) => void submitLogin(e)}>
            <label htmlFor="identifier" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>Email or username</label>
            <input id="identifier" type="text" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" style={{ padding: 13, marginBottom: 14 }} />
            <label htmlFor="pw" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>Password</label>
            <input id="pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" style={{ padding: 13 }} />
            <p className="err" role="alert">{err}</p>
            <button className="btn primary" style={{ width: '100%', padding: 13, fontSize: 15 }} type="submit" disabled={busy || !identifier || !password}>Sign in</button>
            <p style={{ textAlign: 'center', marginTop: 14, fontSize: 13, color: 'var(--dim)' }}>
              No account yet? <button type="button" className="btn ghost sm" onClick={() => switchMode('signup')}>Create one</button>
            </p>
          </form>
        ) : (
          <form onSubmit={(e) => void submitSignup(e)}>
            <label htmlFor="email" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>Email</label>
            <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" style={{ padding: 13, marginBottom: 14 }} />
            <label htmlFor="username" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>Username</label>
            <input id="username" type="text" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" style={{ padding: 13, marginBottom: 14 }} />
            <label htmlFor="new-pw" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>Password</label>
            <input id="new-pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" style={{ padding: 13, marginBottom: 14 }} />
            <label htmlFor="confirm-pw" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>Confirm password</label>
            <input id="confirm-pw" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" style={{ padding: 13 }} />
            <p className="err" role="alert">{err}</p>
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
