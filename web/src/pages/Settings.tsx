import { ACCENT_HEX, ACCENT_NAMES } from '../lib/contrast';
import { useTheme } from '../lib/settings';
import { api } from '../lib/api';
import type { ThemeName } from '../lib/types';

const THEMES: [ThemeName, string][] = [['near-black', 'Near-black'], ['charcoal', 'Charcoal'], ['paper', 'Paper']];

export function Settings({ onLogout }: { onLogout: () => void }) {
  const { state, setTheme, setAccent } = useTheme();

  const logout = async () => {
    try {
      await api.logout();
    } catch {
    }
    onLogout();
  };

  return (
    <div>
      <h2 style={{ fontFamily: 'var(--serif)', fontWeight: 400 }}>Settings</h2>
      <div className="settings-row">
        <span style={{ flex: 1 }}>Theme</span>
        <div className="seg">
          {THEMES.map(([k, label]) => (
            <button key={k} aria-pressed={state.theme === k} onClick={() => setTheme(k)}>{label}</button>
          ))}
        </div>
      </div>
      <div className="settings-row">
        <span style={{ flex: 1 }}>Accent</span>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {ACCENT_NAMES.map((k) => (
            <button
              key={k}
              className="sw"
              aria-pressed={state.accent === k}
              aria-label={`Accent ${k}`}
              title={k}
              style={{ background: ACCENT_HEX[k] }}
              onClick={() => setAccent(k)}
            />
          ))}
        </div>
      </div>
      <p style={{ color: 'var(--faint)', fontSize: 13 }}>Theme and accent sync to the server when the settings endpoint is live; until then they live in localStorage.</p>
      <div className="settings-row">
        <span style={{ flex: 1 }}>Session</span>
        <button className="btn" onClick={() => void logout()}>Log out</button>
      </div>
    </div>
  );
}
