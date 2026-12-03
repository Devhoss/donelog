import { useCallback, useState } from 'react';

/**
 * Small, forgiving persistence for UI choices (which page you were on, which
 * sidebar sections are folded). Values are JSON so booleans survive, and a
 * stored value that no longer validates is ignored rather than crashing.
 */

export const PREFIX = 'donelog.ui.';

type Readable = Pick<Storage, 'getItem'>;
type Writable = Pick<Storage, 'setItem'>;

export function readPref<T>(
  store: Readable,
  key: string,
  fallback: T,
  validate?: (value: unknown) => boolean,
): T {
  try {
    const raw = store.getItem(PREFIX + key);
    if (raw == null) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    if (validate && !validate(parsed)) return fallback;
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function writePref(store: Writable, key: string, value: unknown): void {
  try {
    store.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Private mode, quota, or no storage at all: the session just forgets.
  }
}

function browserStore(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function usePersistedState<T>(
  key: string,
  fallback: T,
  validate?: (value: unknown) => boolean,
): [T, (next: T | ((prev: T) => T)) => void] {
  const [state, setState] = useState<T>(() => {
    const store = browserStore();
    return store ? readPref(store, key, fallback, validate) : fallback;
  });

  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      setState((prev) => {
        const value = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        const store = browserStore();
        if (store) writePref(store, key, value);
        return value;
      });
    },
    [key],
  );

  return [state, set];
}
