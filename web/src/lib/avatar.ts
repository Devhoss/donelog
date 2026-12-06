import { useEffect, useState } from 'react';
import { api } from './api';

// One object URL per avatar version, kept for the tab's lifetime: the sidebar
// re-renders constantly, and re-fetching the picture each time is wasteful.
const avatarUrls = new Map<string, string>();

/** The account photo for an avatar version, or null so the initial is drawn. */
export function useAvatarPhoto(version: string | undefined): string | null {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!version) {
      setSrc(null);
      return;
    }
    const cached = avatarUrls.get(version);
    if (cached) {
      setSrc(cached);
      return;
    }
    let cancelled = false;
    api
      .getAvatar()
      .then((blob) => {
        if (!blob || cancelled) return;
        const href = avatarUrls.get(version) ?? URL.createObjectURL(blob);
        avatarUrls.set(version, href);
        setSrc(href);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [version]);
  return src;
}

/** Drop a replaced version's object URL so it does not leak. */
export function forgetAvatar(version: string | undefined): void {
  if (!version) return;
  const href = avatarUrls.get(version);
  if (!href) return;
  avatarUrls.delete(version);
  URL.revokeObjectURL(href);
}
