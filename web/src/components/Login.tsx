import { useState } from 'react';
import { api } from '../lib/api';
import { Mark, Wordmark } from './Brand';

export function Login({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pw || busy) return;
    setBusy(true);
    setErr('');
    try {
      await api.login(pw);
      onDone();
    } catch (err: any) {
      setErr(err?.status === 401 ? 'Wrong password.' : 'Could not log in.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-wrap" style={{ background: 'var(--ink-0)' }}>
      <form className="login-card" onSubmit={(e) => void submit(e)} style={{ width: 'min(420px,94vw)', padding: 36 }}>
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
          <Mark size={56} />
          <div style={{ marginTop: 16 }}><Wordmark size={30} /></div>
          <p style={{ fontFamily: 'var(--serif)', fontStyle: 'italic', fontSize: 22, color: 'var(--dim)', margin: '10px 0 0' }}>Nothing is deleted.</p>
        </div>
        <p className="sub" style={{ textAlign: 'center' }}>A done-list, not a to-do list.</p>
        <label htmlFor="pw" style={{ fontSize: 12, color: 'var(--faint)', letterSpacing: '.08em', textTransform: 'uppercase' }}>Password</label>
        <input id="pw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" style={{ padding: 13 }} />
        <p className="err" role="alert">{err}</p>
        <button className="btn primary" style={{ width: '100%', padding: 13, fontSize: 15 }} type="submit" disabled={busy || !pw}>Sign in</button>
        <p className="mono" style={{ textAlign: 'center', color: 'var(--faint)', fontSize: 11, marginTop: 20 }}>DoneLog · a personal changelog · self-hosted</p>
      </form>
    </div>
  );
}
