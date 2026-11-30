import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ATTACHMENT_MAX_BYTES,
  attachmentsApi,
  attachmentDownloadUrl,
  buildAttachmentFormData,
  buildMapsUrl,
  formatBytes,
  normalizeAttachment,
  validateAttachmentFile,
} from './attachments';

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('buildMapsUrl', () => {
  it('builds a Google Maps search URL with encoded query', () => {
    expect(buildMapsUrl('Cairo Tower')).toBe('https://www.google.com/maps/search/?api=1&query=Cairo%20Tower');
  });

  it('encodes special characters and trims whitespace', () => {
    expect(buildMapsUrl('  12 Tahrir Sq, Cairo & Giza  ')).toBe(
      'https://www.google.com/maps/search/?api=1&query=12%20Tahrir%20Sq%2C%20Cairo%20%26%20Giza',
    );
  });

  it('returns null for empty or whitespace-only locations', () => {
    expect(buildMapsUrl('')).toBeNull();
    expect(buildMapsUrl('   ')).toBeNull();
  });
});

describe('attachment helpers', () => {
  it('download URL is /api/attachments/:id/download', () => {
    expect(attachmentDownloadUrl(7)).toContain('api/attachments/7/download');
  });

  it('formatBytes formats B/KB/MB', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(10 * 1024 * 1024)).toBe('10.0 MB');
  });

  it('validateAttachmentFile enforces the 10 MB limit', () => {
    expect(validateAttachmentFile({ size: ATTACHMENT_MAX_BYTES })).toBeNull();
    expect(validateAttachmentFile({ size: ATTACHMENT_MAX_BYTES + 1 })).toMatch(/10 MB/);
  });

  it('normalizeAttachment accepts both name/size and filename/size_bytes shapes', () => {
    expect(normalizeAttachment({ id: 1, name: 'a.pdf', size: 10 })).toEqual({ id: 1, task_id: undefined, name: 'a.pdf', size: 10, mime_type: undefined, created_at: undefined });
    expect(normalizeAttachment({ id: 2, filename: 'b.png', size_bytes: 20, task_id: 3 })).toMatchObject({ id: 2, name: 'b.png', size: 20, task_id: 3 });
  });

  it('buildAttachmentFormData appends file + task_id', () => {
    const file = new File(['hello'], 'note.md', { type: 'text/markdown' });
    const form = buildAttachmentFormData(file, 42);
    expect(form.get('task_id')).toBe('42');
    const got = form.get('file');
    expect(got).toBeInstanceOf(File);
    expect((got as File).name).toBe('note.md');
  });
});

describe('attachments API payload shapes (mock fetch)', () => {
  it('list GETs /api/tasks/:id/attachments and normalizes rows', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (href: string) => {
        calls.push(String(href));
        return jsonResponse({ attachments: [{ id: 5, filename: 'ticket.pdf', size_bytes: 2048, task_id: 9 }] });
      }),
    );
    const rows = await attachmentsApi.list(9);
    expect(calls[0]).toContain('api/tasks/9/attachments');
    expect(rows).toEqual([expect.objectContaining({ id: 5, name: 'ticket.pdf', size: 2048 })]);
  });

  it('upload POSTs multipart FormData to /api/attachments with task_id', async () => {
    const calls: { url: string; method: string; body: FormData }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (href: string, init?: RequestInit) => {
        calls.push({ url: String(href), method: init?.method ?? 'GET', body: init?.body as FormData });
        return jsonResponse({ attachment: { id: 11, name: 'note.md', size: 5, task_id: 9 } });
      }),
    );
    const file = new File(['hello'], 'note.md');
    const att = await attachmentsApi.upload(file, 9);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('api/attachments');
    expect(calls[0].method).toBe('POST');
    expect(calls[0].body.get('task_id')).toBe('9');
    expect((calls[0].body.get('file') as File).name).toBe('note.md');
    expect(att.id).toBe(11);
  });

  it('remove unlinks via PATCH null task_id', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (href: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${String(href)}`);
        return jsonResponse({ ok: true });
      }),
    );
    await attachmentsApi.remove(11);
    expect(calls[0]).toContain('api/attachments/11');
    expect(calls[0]).toContain('PATCH');
  });
});
