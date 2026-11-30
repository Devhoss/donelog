import { describe, expect, it } from 'vitest';
import { ACCENT_HEX, ACCENT_NAMES, THEMES, hueOnTheme, ratio } from './lib/contrast';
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
