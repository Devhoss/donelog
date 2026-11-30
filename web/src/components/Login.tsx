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
    <div className="login-wrap">
      <form className="login-card" onSubmit={(e) => void submit(e)}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Mark size={40} />
          <Wordmark />
        </div>
        <p className="sub" style={{ fontFamily: 'var(--serif)', fontStyle: 'italic', fontSize: 20, color: 'var(--dim)' }}>Nothing is deleted.</p>
        <p className="sub">A done-list, not a to-do list. Sign in to continue.</p>
        <label htmlFor="pw" style={{ fontSize: 12, color: 'var(--faint)' }}>PASSWORD</label>
        <input id="pw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
        <p className="err" role="alert">{err}</p>
        <button className="btn primary" style={{ width: '100%' }} type="submit" disabled={busy || !pw}>Sign in</button>
      </form>
    </div>
  );
}
