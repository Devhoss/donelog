import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { ACCENT_HEX, applyTheme } from './contrast';
import { api } from './api';
import type { AccentName, ThemeName } from './types';
import { useUser } from './user';

interface ThemeState {
  theme: ThemeName;
  accent: AccentName;
}

const LS_THEME = 'donelog-theme';
const LS_ACCENT = 'donelog-accent';

const DEFAULTS: ThemeState = { theme: 'near-black', accent: 'white' };

function loadLocal(): ThemeState {
  try {
    const theme = (localStorage.getItem(LS_THEME) as ThemeName) || DEFAULTS.theme;
    const accent = (localStorage.getItem(LS_ACCENT) as AccentName) || DEFAULTS.accent;
    return { theme, accent };
  } catch {
    return DEFAULTS;
  }
}

const Ctx = createContext<{ state: ThemeState; setTheme: (t: ThemeName) => void; setAccent: (a: AccentName) => void }>(
  { state: DEFAULTS, setTheme: () => {}, setAccent: () => {} },
);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { user } = useUser();
  const [state, setState] = useState<ThemeState>(loadLocal);

  useEffect(() => {
    applyTheme(state.theme, ACCENT_HEX[state.accent]);
    try {
      localStorage.setItem(LS_THEME, state.theme);
      localStorage.setItem(LS_ACCENT, state.accent);
    } catch {
    }
  }, [state]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        const { settings } = await api.getSettings();
        if (cancelled) return;
        if (settings.theme && settings.accent) {
          setState({ theme: settings.theme, accent: settings.accent });
        }
      } catch {
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const setTheme = useCallback((theme: ThemeName) => {
    setState((s) => ({ ...s, theme }));
    void api.putSettings({ theme }).catch(() => {});
  }, []);

  const setAccent = useCallback((accent: AccentName) => {
    setState((s) => ({ ...s, accent }));
    void api.putSettings({ accent }).catch(() => {});
  }, []);

  return <Ctx.Provider value={{ state, setTheme, setAccent }}>{children}</Ctx.Provider>;
}

export function useTheme() {
  return useContext(Ctx);
}
