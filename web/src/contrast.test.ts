import { describe, expect, it } from 'vitest';
import { ACCENT_HEX, ACCENT_NAMES, THEMES, chartHue, contrastRows, hueOnTheme, ratio } from './lib/contrast';
import type { ThemeName } from './lib/types';

const THEME_NAMES = Object.keys(THEMES) as ThemeName[];

describe('contrast: every theme x accent passes AA for body text', () => {
  for (const theme of THEME_NAMES) {
    const t = THEMES[theme];
    it(`theme ${theme}: --text on --surface >= 4.5`, () => {
      expect(ratio(t.text, t.surface)).toBeGreaterThanOrEqual(4.5);
    });
    it(`theme ${theme}: --text on --bg >= 4.5`, () => {
      expect(ratio(t.text, t.bg)).toBeGreaterThanOrEqual(4.5);
    });
  }
  for (const theme of THEME_NAMES) {
    for (const name of ACCENT_NAMES) {
      it(`${theme} x ${name}: accent-ink on accent >= 4.5`, () => {
        const av = hueOnTheme(ACCENT_HEX[name], theme);
        const ink = ratio(av, '#07080B') >= ratio(av, '#FFFFFF') ? '#07080B' : '#FFFFFF';
        expect(ratio(ink, av)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

describe('contrast rows match the design readout', () => {
  const cats = [
    { name: 'Work', color: '#0A84FF' },
    { name: 'Money', color: '#30D158' },
  ];
  it('includes body/secondary/muted/accent rows plus per-category plus semantic rows', () => {
    const rows = contrastRows('near-black', 'white', cats);
    expect(rows.map((r) => r.label)).toEqual([
      'Body text', 'Secondary text', 'Muted meta', 'Accent button label', 'Accent on surface',
      'Work label', 'Money label', 'Overdue', 'Due date',
    ]);
    expect(rows[0].min).toBe(4.5);
    expect(rows[4].min).toBe(3);
    expect(ratio(rows[0].fg, rows[0].bg)).toBeGreaterThanOrEqual(4.5);
  });
  it('chart hues lead with the accent and switch to the light accent on paper', () => {
    expect(chartHue(0, 'near-black')).toBe('#3D8BFF');
    expect(chartHue(5, 'near-black')).toBe('#3D8BFF');
    expect(chartHue(0, 'paper')).toBe('#1962CF');
    expect(chartHue(0, 'near-black', 'pink')).toBe('#FF4D6D');
    expect(chartHue(-1, 'near-black')).toBe('#E4604A');
  });
});
