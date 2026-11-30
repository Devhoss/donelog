import type { AccentName, ThemeName } from './types';

export interface ThemeTokens {
  bg: string;
  surface: string;
  surface2: string;
  raise: string;
  line: string;
  lineSoft: string;
  text: string;
  dim: string;
  faint: string;
}

export const THEMES: Record<ThemeName, ThemeTokens> = {
  'near-black': {
    bg: '#06070A', surface: '#12151B', surface2: '#191D25', raise: '#222732',
    line: '#262C36', lineSoft: '#1A1E26', text: '#F3F5F9', dim: '#A6AFBD', faint: '#7E8896',
  },
  charcoal: {
    bg: '#101318', surface: '#1A1F27', surface2: '#232935', raise: '#2E3542',
    line: '#333B49', lineSoft: '#252B36', text: '#F6F8FB', dim: '#B4BDCA', faint: '#8A94A2',
  },
  paper: {
    bg: '#F4F2ED', surface: '#FFFFFF', surface2: '#EDEAE3', raise: '#DEDACF',
    line: '#D3CEC2', lineSoft: '#E4E0D6', text: '#14171C', dim: '#4C545F', faint: '#5F6773',
  },
};

export const ACCENT_HEX: Record<AccentName, string> = {
  white: '#F3F5F9',
  blue: '#0A84FF',
  green: '#30D158',
  pink: '#FF375F',
  orange: '#FF9F0A',
  purple: '#BF5AF2',
  cyan: '#64D2FF',
  yellow: '#FFD60A',
  indigo: '#5E5CE6',
};

export const ACCENT_NAMES: AccentName[] = ['white', 'blue', 'green', 'pink', 'orange', 'purple', 'cyan', 'yellow', 'indigo'];

const LIGHT: Record<string, string> = {
  '#0A84FF': '#0060DF', '#30D158': '#17803A', '#FF375F': '#D70040', '#FF9F0A': '#B25000',
  '#BF5AF2': '#8E24C9', '#64D2FF': '#0A6E9E', '#FFD60A': '#8A6A00', '#5E5CE6': '#4B45C6',
  '#FF453A': '#C9100F', '#F3F5F9': '#14171C',
};

export function hueOnTheme(hex: string, theme: ThemeName): string {
  return theme === 'paper' ? (LIGHT[hex] ?? hex) : hex;
}

export function hex2rgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function lum(h: string): number {
  const [r, g, b] = hex2rgb(h).map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function ratio(a: string, b: string): number {
  const l1 = lum(a);
  const l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function accentInkFor(accentHex: string, theme: ThemeName): string {
  const av = hueOnTheme(accentHex, theme);
  return ratio(av, '#07080B') >= ratio(av, '#FFFFFF') ? '#07080B' : '#FFFFFF';
}

export const CATEGORY_HUES: Record<string, string> = {
  Work: '#0A84FF', Money: '#30D158', Personal: '#FF375F', Admin: '#FF9F0A', Health: '#BF5AF2',
};

export const CHART_HUES = ['#0A84FF', '#30D158', '#FF375F', '#FF9F0A', '#BF5AF2', '#64D2FF', '#FFD60A', '#5E5CE6'];
export const CHART_LIGHT = ['#0060DF', '#17803A', '#D70040', '#B25000', '#8E24C9', '#0A6E9E', '#8A6A00', '#4B45C6'];

export function chartHue(index: number, theme: ThemeName): string {
  const hues = theme === 'paper' ? CHART_LIGHT : CHART_HUES;
  const n = ((index % hues.length) + hues.length) % hues.length;
  return hues[n];
}

export function accentForTheme(theme: ThemeName, accent: AccentName): string {
  return hueOnTheme(ACCENT_HEX[accent], theme);
}

export interface ContrastRow { label: string; fg: string; bg: string; min: number; }

export function contrastRows(theme: ThemeName, accent: AccentName, categories: { name: string; color: string }[]): ContrastRow[] {
  const t = THEMES[theme];
  const a = accentForTheme(theme, accent);
  const ink = accentInkFor(ACCENT_HEX[accent], theme);
  return [
    { label: 'Body text', fg: t.text, bg: t.surface, min: 4.5 },
    { label: 'Secondary text', fg: t.dim, bg: t.surface, min: 4.5 },
    { label: 'Muted meta', fg: t.faint, bg: t.surface, min: 4.5 },
    { label: 'Accent button label', fg: ink, bg: a, min: 4.5 },
    { label: 'Accent on surface', fg: a, bg: t.surface, min: 3 },
    ...categories.map((c) => ({ label: `${c.name} label`, fg: hueOnTheme(c.color, theme), bg: t.surface, min: 4.5 })),
    { label: 'Success', fg: hueOnTheme(SEMANTIC.ok, theme), bg: t.surface, min: 4.5 },
    { label: 'Danger', fg: hueOnTheme(SEMANTIC.danger, theme), bg: t.surface, min: 4.5 },
  ];
}

export const SEMANTIC: Record<string, string> = {
  ok: '#30D158', warn: '#FF9F0A', danger: '#FF453A', info: '#64D2FF',
};

export function applyTheme(theme: ThemeName, accentHex: string): void {
  const t = THEMES[theme];
  const av = hueOnTheme(accentHex, theme);
  const ink = accentInkFor(accentHex, theme);
  const root = document.documentElement;
  root.dataset.theme = theme;
  const set = (k: string, v: string) => root.style.setProperty(k, v);
  set('--bg', t.bg);
  set('--surface', t.surface);
  set('--surface-2', t.surface2);
  set('--raise', t.raise);
  set('--ink-0', t.bg);
  set('--ink-1', t.bg);
  set('--ink-2', t.surface);
  set('--ink-3', t.surface2);
  set('--ink-4', t.raise);
  set('--line', t.line);
  set('--line-soft', t.lineSoft);
  set('--text', t.text);
  set('--dim', t.dim);
  set('--faint', t.faint);
  set('--accent', av);
  set('--accent-ink', ink);
  set('--ok', hueOnTheme(SEMANTIC.ok, theme));
  set('--warn', hueOnTheme(SEMANTIC.warn, theme));
  set('--danger', hueOnTheme(SEMANTIC.danger, theme));
  set('--info', hueOnTheme(SEMANTIC.info, theme));
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t.bg);
  set('--ok-ink', ratio(hueOnTheme(SEMANTIC.ok, theme), '#04120A') >= ratio(hueOnTheme(SEMANTIC.ok, theme), '#FFFFFF') ? '#04120A' : '#FFFFFF');
}
