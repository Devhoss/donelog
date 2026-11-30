import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ExportModal } from './ExportModal';
import * as ExportModalModule from './ExportModal';

vi.mock('../lib/user', () => ({ useUser: () => ({ timezone: 'America/New_York' }) }));

describe('ExportModal', () => {
  it('defaults the preview and fallback window to the account month', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T02:30:00Z'));
    try {
      const html = renderToStaticMarkup(createElement(ExportModal, {
        open: true,
        onClose: () => undefined,
        push: () => undefined,
      }));

      expect(html).toContain('Preview · <span>2025-12.md</span>');
      expect(html).toContain('2025-01.md');
    } finally {
      vi.useRealTimers();
    }
  });

  it('groups absolute instants by account month while preserving calendar dates', () => {
    expect(ExportModalModule.groupExportMonths([
      { status: 'done', completed_at: '2026-12-01T02:30:00Z' },
      { status: 'done', completed_at: '2026-12-01' },
    ], 'America/New_York')).toEqual(new Map([
      ['2026-11', 1],
      ['2026-12', 1],
    ]));
  });

  it('groups skipped occurrences by their transition time instead of the due date', () => {
    expect(ExportModalModule.groupExportMonths([
      {
        status: 'skipped',
        due_at: '2026-12-02',
        created_at: '2026-12-01T12:00:00Z',
        updated_at: '2026-12-01T02:30:00Z',
      },
    ], 'America/New_York')).toEqual(new Map([
      ['2026-11', 1],
    ]));
  });

  it('constrains the dialog to the padded viewport', () => {
    const html = renderToStaticMarkup(createElement(ExportModal, {
      open: true,
      onClose: () => undefined,
      push: () => undefined,
    }));

    expect(html).toMatch(/width:min\(720px,\s*calc\(100vw\s*-\s*28px\)\)/);
    expect(html).toContain('padding:14px');
  });
});
