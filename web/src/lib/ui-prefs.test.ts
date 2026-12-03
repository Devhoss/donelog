import { describe, expect, it } from 'vitest';
import { PREFIX, readPref, writePref } from './ui-prefs';

function fakeStore(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

const isOneOf =
  (...allowed: string[]) =>
  (v: unknown) =>
    typeof v === 'string' && allowed.includes(v);

describe('ui prefs', () => {
  it('round-trips a value under the donelog.ui prefix', () => {
    const store = fakeStore();
    writePref(store, 'view', 'review');
    expect(store.data.get(`${PREFIX}view`)).toBe('"review"');
    expect(readPref(store, 'view', 'today', isOneOf('review', 'today'))).toBe('review');
  });

  it('keeps booleans as booleans, so a folded section stays folded', () => {
    const store = fakeStore();
    writePref(store, 'sidebar.tags', false);
    expect(readPref(store, 'sidebar.tags', true)).toBe(false);
  });

  it('falls back when the stored value is unknown or the wrong type', () => {
    const store = fakeStore({ [`${PREFIX}view`]: '"archive"' });
    expect(readPref(store, 'view', 'today', isOneOf('today', 'review'))).toBe('today');
    const bad = fakeStore({ [`${PREFIX}sidebar.tags`]: '"false"' });
    expect(readPref(bad, 'sidebar.tags', true, (v) => typeof v === 'boolean')).toBe(true);
  });

  it('survives corrupt JSON and an unavailable store', () => {
    const broken = fakeStore({ [`${PREFIX}view`]: 'not json' });
    expect(readPref(broken, 'view', 'today')).toBe('today');
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(readPref(throwing, 'view', 'today')).toBe('today');
    expect(() => writePref(throwing, 'view', 'review')).not.toThrow();
  });
});
