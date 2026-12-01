// Backwards-compatible façade over lib/tokens.ts.
//
// The old palette module also answered "is this readable?", which the design
// system still needs for its live contrast table, so the helpers stay here and
// the values come from the token tables.
import type { AccentName, ThemeName } from './types';
import {
  ACCENTS,
  ACCENT_ORDER,
  THEMES as TOKENS,
  accentHex,
  accentInk,
  applyAppearance,
  contrastRatio,
  hex2rgb,
  luminance,
  type ThemeTokens,
} from './tokens';

export type { ThemeTokens };

/** Shape the older components read (bg/surface/surface2/raise/…). */
export const THEMES: Record<ThemeName, ThemeTokens & { surface: string; surface2: string; raise: string; lineSoft: string }> = {
  'near-black': shape(TOKENS['near-black']),
  charcoal: shape(TOKENS.charcoal),
  paper: shape(TOKENS.paper),
};

function shape(t: ThemeTokens) {
  return { ...t, surface: t.bg2, surface2: t.bg3, raise: t.bg3, lineSoft: t.line };
}

export const ACCENT_HEX: Record<AccentName, string> = ACCENT_ORDER.reduce((acc, name) => {
  acc[name] = ACCENTS[name].dark;
  return acc;
}, {} as Record<AccentName, string>);

export const ACCENT_NAMES: AccentName[] = ACCENT_ORDER;

export const ACCENT_LABELS: Record<AccentName, string> = ACCENT_ORDER.reduce((acc, name) => {
  acc[name] = ACCENTS[name].label;
  return acc;
}, {} as Record<AccentName, string>);

export function hueOnTheme(hex: string, theme: ThemeName): string {
  if (theme !== 'paper') return hex;
  // A dark accent value on a light surface: find the light twin if we know it.
  const match = ACCENT_ORDER.find((name) => ACCENTS[name].dark.toLowerCase() === hex.toLowerCase());
  return match ? ACCENTS[match].light : hex;
}

export function accentForTheme(theme: ThemeName, accent: AccentName): string {
  return accentHex(accent, theme);
}

export function accentInkFor(_accentHex: string, theme: ThemeName, accent: AccentName = 'blue'): string {
  return accentInk(accent, theme);
}

export const ratio = contrastRatio;
export const lum = luminance;
export { hex2rgb };

export function accentInkOf(accent: AccentName, theme: ThemeName): string {
  return accentInk(accent, theme);
}

export const SEMANTIC: Record<string, string> = {
  ok: '#34D058',
  warn: '#F2B84B',
  danger: '#E4604A',
  info: '#6FA8CC',
};

export interface ContrastRow {
  label: string;
  fg: string;
  bg: string;
  min: number;
}

export function contrastRows(theme: ThemeName, accent: AccentName, categories: { name: string; color: string }[]): ContrastRow[] {
  const t = TOKENS[theme];
  const a = accentForTheme(theme, accent);
  const ink = accentInk(accent, theme);
  return [
    { label: 'Body text', fg: t.text, bg: t.bg2, min: 4.5 },
    { label: 'Secondary text', fg: t.dim, bg: t.bg2, min: 4.5 },
    { label: 'Muted meta', fg: t.faint, bg: t.bg2, min: 4.5 },
    { label: 'Accent button label', fg: ink, bg: a, min: 4.5 },
    { label: 'Accent on surface', fg: a, bg: t.bg2, min: 3 },
    ...categories.map((c) => ({ label: `${c.name} label`, fg: hueOnTheme(c.color, theme), bg: t.bg2, min: 4.5 })),
    { label: 'Overdue', fg: t.danger, bg: t.bg2, min: 4.5 },
    { label: 'Due date', fg: t.warn, bg: t.bg2, min: 4.5 },
  ];
}

export function applyTheme(theme: ThemeName, accentHexValue: string, rowStyle: 'wash' | 'ring' = 'wash'): void {
  const accent = ACCENT_ORDER.find((name) => ACCENTS[name].dark === accentHexValue) ?? 'blue';
  applyAppearance(theme, accent, rowStyle);
}

/** Charts use the accent for recorded series and a fixed hue family for data. */
export function chartHue(index: number, theme: ThemeName, accent: AccentName = 'blue'): string {
  const palette = [
    accentHex(accent, theme),
    TOKENS[theme].info,
    TOKENS[theme].plum,
    TOKENS[theme].warn,
    TOKENS[theme].danger,
  ];
  return palette[((index % palette.length) + palette.length) % palette.length];
}
