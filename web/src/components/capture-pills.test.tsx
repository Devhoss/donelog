import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Category } from '../lib/types';

vi.mock('../lib/user', () => ({ useUser: () => ({ timezone: 'UTC' }) }));

import { Capture, createCapturedTask } from './Capture';

const categories: Category[] = [
  { id: 1, name: 'Money', color: '#30D158', archived: false },
  { id: 2, name: 'Work', color: '#0A84FF', archived: false },
];

function render(text: string): string {
  const qc = new QueryClient();
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client: qc }, createElement(Capture, { categories, initialText: text })),
  );
}

describe('capture parser pills', () => {
  it('marks each recognised token with its own kind', () => {
    const html = render('Pay rent #Money tomorrow 09:00 monthly ! remind');
    expect(html).toContain('mark class="k-cat"');
    expect(html).toContain('mark class="k-date"');
    expect(html).toContain('mark class="k-rec"');
    expect(html).toContain('mark class="k-bang"');
    expect(html).toContain('mark class="k-rem"');
    expect(html).toContain('#Money');
  });

  it('shows the parsed pills: date, time, category, flag and reminder', () => {
    const html = render('Pay rent #Money tomorrow 09:00 ! remind');
    expect(html).toContain('pill due');
    expect(html).toContain('pill time');
    expect(html).toContain('pill rec');
    expect(html).toContain('pill flag');
    // A category pill borrows the category's own hue, never the accent.
    expect(html).toContain('color:#30D158');
  });

  it('keeps a plain title free of pills', () => {
    const html = render('Just a plain task');
    expect(html).not.toContain('k-cat');
    expect(html).not.toContain('pill due');
    expect(html).toContain('Just a plain task');
  });

  it('exposes the offline enqueue entry point the app relies on', () => {
    expect(typeof createCapturedTask).toBe('function');
  });
});
