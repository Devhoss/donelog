// Ledger design tokens — the single source of truth for the web UI.
//
// Values come from the redesign's token blocks (04-responsive.html :root and
// 02-design-system.html "Color", "Accent contrast"). Nothing here is eyeballed:
// every accent has a dark and a light value plus an ink colour chosen for the
// best contrast on the accent fill.
import type { AccentName, ThemeName } from './types';

export interface ThemeTokens {
  bg: string;
  bg2: string;
  bg3: string;
  line: string;
  line2: string;
  text: string;
  dim: string;
  faint: string;
  warn: string;
  info: string;
  plum: string;
  danger: string;
  shadow: string;
  scrim: string;
  /** Base of the side menu / capture bar, themed. */
  deep: string;
  /** Short description shown under the theme card. */
  blurb: string;
}

export const THEMES: Record<ThemeName, ThemeTokens> = {
  'near-black': {
    bg: '#0B0C0F',
    bg2: '#15171C',
    bg3: '#1D2027',
    line: 'rgba(220,230,245,.09)',
    line2: 'rgba(220,230,245,.17)',
    text: '#ECEFF4',
    dim: '#9AA3B2',
    faint: '#7C8695',
    warn: '#F2B84B',
    info: '#6FA8CC',
    plum: '#B489CC',
    danger: '#E4604A',
    shadow: '0 18px 44px -18px rgba(0,0,0,.75)',
    scrim: 'rgba(4,6,10,.62)',
    deep: '#07080B',
    blurb: 'black',
  },
  charcoal: {
    bg: '#17181C',
    bg2: '#1F2127',
    bg3: '#282B33',
    line: 'rgba(220,230,245,.09)',
    line2: 'rgba(220,230,245,.17)',
    text: '#ECEFF4',
    dim: '#9AA3B2',
    faint: '#838D9C',
    warn: '#F2B84B',
    info: '#6FA8CC',
    plum: '#B489CC',
    danger: '#E4604A',
    shadow: '0 18px 44px -18px rgba(0,0,0,.7)',
    scrim: 'rgba(4,6,10,.6)',
    deep: '#101115',
    blurb: 'softer',
  },
  paper: {
    bg: '#D9ECEF',
    bg2: '#FFFFFF',
    bg3: '#C6E1E6',
    line: 'rgba(20,40,58,.13)',
    line2: 'rgba(20,40,58,.22)',
    text: '#14283A',
    dim: '#456072',
    faint: '#59707F',
    warn: '#8A5A00',
    info: '#3D6E96',
    plum: '#684380',
    danger: '#C2470A',
    shadow: '0 16px 34px -20px rgba(30,40,70,.35)',
    scrim: 'rgba(14,18,28,.42)',
    deep: '#1F3547',
    blurb: 'daylight',
  },
};

export interface AccentTokens {
  label: string;
  dark: string;
  light: string;
}

// The stored setting value stays `pink` (the server enum); the design calls the
// same swatch "Red". Labels are UI copy only.
export const ACCENTS: Record<AccentName, AccentTokens> = {
  white: { label: 'White', dark: '#F4F5F7', light: '#1B2430' },
  blue: { label: 'Blue', dark: '#3D8BFF', light: '#1962CF' },
  green: { label: 'Green', dark: '#34D058', light: '#107334' },
  pink: { label: 'Red', dark: '#FF4D6D', light: '#C71940' },
  orange: { label: 'Orange', dark: '#FF9F1A', light: '#955206' },
  purple: { label: 'Purple', dark: '#B45CF5', light: '#8B3FD9' },
  cyan: { label: 'Cyan', dark: '#5AC8FA', light: '#086F90' },
  yellow: { label: 'Yellow', dark: '#FFD60A', light: '#845F00' },
  indigo: { label: 'Indigo', dark: '#7B73F5', light: '#4F46E5' },
};

export const ACCENT_ORDER: AccentName[] = [
  'white', 'blue', 'green', 'pink', 'orange', 'purple', 'cyan', 'yellow', 'indigo',
];

export const THEME_ORDER: ThemeName[] = ['near-black', 'charcoal', 'paper'];

export function isLightTheme(theme: ThemeName): boolean {
  return theme === 'paper';
}

export function accentHex(accent: AccentName, theme: ThemeName): string {
  const a = ACCENTS[accent] ?? ACCENTS.blue;
  return isLightTheme(theme) ? a.light : a.dark;
}

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function hex2rgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function luminance(h: string): number {
  const [r, g, b] = hex2rgb(h).map(channel);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** Ink for text/icons sitting on an accent fill. */
export function accentInk(accent: AccentName, theme: ThemeName): string {
  const fill = accentHex(accent, theme);
  return contrastRatio(fill, '#0B0C0F') >= contrastRatio(fill, '#FFFFFF') ? '#0B0C0F' : '#FFFFFF';
}

/** Apply the whole appearance contract to the document. */
export function applyAppearance(theme: ThemeName, accent: AccentName, rowStyle: 'wash' | 'ring'): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.accent = accent;
  root.dataset.rowStyle = rowStyle;
  const fill = accentHex(accent, theme);
  const ink = accentInk(accent, theme);
  root.style.setProperty('--accent', fill);
  root.style.setProperty('--accent-ink', ink);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEMES[theme].bg);
}
