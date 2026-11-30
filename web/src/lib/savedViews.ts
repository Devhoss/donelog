export interface SavedView {
  name: string;
  tab: string;
  cat: number | null;
  sort: string;
  flaggedOnly?: boolean;
}

const KEY = 'donelog:savedViews';

export const SEED_VIEWS: SavedView[] = [
  { name: 'Recurring', tab: 'recurring', cat: null, sort: 'due' },
  { name: 'No date', tab: 'nodate', cat: null, sort: 'due' },
  { name: 'Flagged', tab: 'all', cat: null, sort: 'priority', flaggedOnly: true },
];

export function loadSavedViews(): SavedView[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as SavedView[];
    }
  } catch {
    /* fall through to seeds */
  }
  saveSavedViews(SEED_VIEWS);
  return SEED_VIEWS;
}

export function saveSavedViews(views: SavedView[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(views));
  } catch {
    /* storage unavailable */
  }
}
