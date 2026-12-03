import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { applyAppearance } from './tokens';
import { setTimeFormat } from './timefmt';
import type { AccentName, RowStyle, ThemeName } from './types';
import { useUser } from './user';

interface ThemeState {
  theme: ThemeName;
  accent: AccentName;
  rowStyle: RowStyle;
}

const LS_THEME = 'donelog-theme';
const LS_ACCENT = 'donelog-accent';
const LS_ROW = 'donelog-row-style';

const DEFAULTS: ThemeState = { theme: 'near-black', accent: 'blue', rowStyle: 'wash' };

function loadLocal(): ThemeState {
  try {
    return {
      theme: (localStorage.getItem(LS_THEME) as ThemeName) || DEFAULTS.theme,
      accent: (localStorage.getItem(LS_ACCENT) as AccentName) || DEFAULTS.accent,
      rowStyle: (localStorage.getItem(LS_ROW) as RowStyle) || DEFAULTS.rowStyle,
    };
  } catch {
    return DEFAULTS;
  }
}

const Ctx = createContext<{
  state: ThemeState;
  setTheme: (t: ThemeName) => void;
  setAccent: (a: AccentName) => void;
  setRowStyle: (r: RowStyle) => void;
}>({ state: DEFAULTS, setTheme: () => {}, setAccent: () => {}, setRowStyle: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { user } = useUser();
  const [state, setState] = useState<ThemeState>(loadLocal);

  useEffect(() => {
    applyAppearance(state.theme, state.accent, state.rowStyle);
    try {
      localStorage.setItem(LS_THEME, state.theme);
      localStorage.setItem(LS_ACCENT, state.accent);
      localStorage.setItem(LS_ROW, state.rowStyle);
    } catch {
      /* private mode: the server copy still applies next sign-in */
    }
  }, [state]);

  // Appearance is per user on the server, so a fresh device picks it up here.
  // The same query key the app already uses means one fetch, not two.
  const remote = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.getSettings().then((r) => r.settings),
    enabled: !!user,
    retry: false,
  });

  useEffect(() => {
    const settings = remote.data;
    if (!settings) return;
    setTimeFormat(settings.time_format === '12h' ? '12h' : '24h');
    setState((s) => ({
      theme: settings.theme ?? s.theme,
      accent: settings.accent ?? s.accent,
      rowStyle: settings.row_style === 'ring' ? 'ring' : settings.row_style === 'wash' ? 'wash' : s.rowStyle,
    }));
  }, [remote.data]);

  const setTheme = useCallback((theme: ThemeName) => {
    setState((s) => ({ ...s, theme }));
    void api.putSettings({ theme }).catch(() => {});
  }, []);

  const setAccent = useCallback((accent: AccentName) => {
    setState((s) => ({ ...s, accent }));
    void api.putSettings({ accent }).catch(() => {});
  }, []);

  const setRowStyle = useCallback((rowStyle: RowStyle) => {
    setState((s) => ({ ...s, rowStyle }));
    void api.putSettings({ row_style: rowStyle }).catch(() => {});
  }, []);

  return <Ctx.Provider value={{ state, setTheme, setAccent, setRowStyle }}>{children}</Ctx.Provider>;
}

export function useTheme() {
  return useContext(Ctx);
}
