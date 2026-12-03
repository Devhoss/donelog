// Clock preference shared by every "HH:MM" the UI prints.
// The value lives in module state so plain helpers (fmtUserTime, fmtClock) can
// read it without prop drilling; useTimeFormat() subscribes components so a
// change repaints them.
import { useSyncExternalStore } from 'react';

export type TimeFormat = '12h' | '24h';

let current: TimeFormat = '24h';
const listeners = new Set<() => void>();

export function getTimeFormat(): TimeFormat {
  return current;
}

export function setTimeFormat(next: TimeFormat) {
  const value: TimeFormat = next === '12h' ? '12h' : '24h';
  if (value === current) return;
  current = value;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTimeFormat(): TimeFormat {
  return useSyncExternalStore(subscribe, getTimeFormat, getTimeFormat);
}

/** Format a stored wall-clock time ("14:05") for display. */
export function fmtClock(hhmm?: string | null): string {
  if (!hhmm) return '';
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  if (!m) return hhmm;
  const minute = m[2];
  const hour24 = Number(m[1]);
  if (current === '24h') return `${String(hour24).padStart(2, '0')}:${minute}`;
  const suffix = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 || 12;
  return `${hour12}:${minute} ${suffix}`;
}
