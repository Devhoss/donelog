import { beforeEach, describe, expect, it, vi } from 'vitest';

const downloadBlob = vi.hoisted(() => vi.fn());

vi.mock('./settings-api', () => ({ downloadBlob }));

import { AuthChangedError, getApiBase, setApiBase, setUnauthorizedHandler, setWebAccountId } from './api';
import {
  ATTACHMENT_MAX_BYTES,
  attachmentDownloadUrl,
  attachmentsApi,
  buildAttachmentFormData,
  buildMapsUrl,
  formatBytes,
  normalizeAttachment,
  validateAttachmentFile,
} from './attachments';

const initialApiBase = getApiBase();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const attachment = { id: 3, task_id: 9, name: 'report.pdf', size: 2048, mime_type: 'application/pdf' };

beforeEach(() => {
  vi.clearAllMocks();
  setWebAccountId(4);
  setUnauthorizedHandler(null);
});

describe('buildMapsUrl', () => {
  it('encodes a location into a maps search', () => {
    expect(buildMapsUrl('Cairo Festival City')).toBe('https://www.google.com/maps/search/?api=1&query=Cairo%20Festival%20City');
  });

  it('returns null for an empty location', () => {
    expect(buildMapsUrl('   ')).toBeNull();
  });
});

describe('attachment helpers', () => {
  it('normalizes both server shapes', () => {
    expect(normalizeAttachment({ id: 1, filename: 'a.txt', size_bytes: 12 })).toMatchObject({ name: 'a.txt', size: 12 });
    expect(normalizeAttachment({ id: 2, name: 'b.txt', size: 5, mime_type: 'text/plain' })).toMatchObject({ name: 'b.txt', size: 5 });
    expect(normalizeAttachment({ id: 3 }).name).toBe('attachment');
  });

  it('formats byte sizes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatBytes(-1)).toBe('0 B');
  });

  it('rejects files above the upload limit', () => {
    expect(validateAttachmentFile({ size: ATTACHMENT_MAX_BYTES })).toBeNull();
    expect(validateAttachmentFile({ size: ATTACHMENT_MAX_BYTES + 1 })).toMatch(/10 MB/);
  });

  it('builds the download URL from the id or the server-provided link', () => {
    expect(attachmentDownloadUrl(7)).toBe('/api/attachments/7/download');
    expect(attachmentDownloadUrl({ ...attachment, download_url: 'api/attachments/3/download' })).toBe('/api/attachments/3/download');
  });

  it('puts the file and task in the multipart body', () => {
    const file = new File(['x'], 'a.txt', { type: 'text/plain' });
    const form = buildAttachmentFormData(file, 12);

    expect(form.get('task_id')).toBe('12');
    expect(form.get('file')).toBe(file);
  });
});

describe('attachment requests', () => {
  it('lists attachments with a normalized shape', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ attachments: [{ id: 1, filename: 'a.txt', size_bytes: 4 }] }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(attachmentsApi.list(9)).resolves.toEqual([
      expect.objectContaining({ id: 1, name: 'a.txt', size: 4 }),
    ]);
    expect(fetchMock).toHaveBeenCalledWith('/api/tasks/9/attachments', expect.objectContaining({
      credentials: 'include',
      headers: expect.objectContaining({ 'X-Donelog-Account-ID': '4' }),
    }));
  });

  it('uploads as multipart without a JSON content type', async () => {
    const fetchMock = vi.fn(async (_href: string, _init?: RequestInit) => jsonResponse({ attachment }, 201));
    vi.stubGlobal('fetch', fetchMock);

    await attachmentsApi.upload(new File(['x'], 'report.pdf'), 9);

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined();
  });

  it('detaches an attachment instead of deleting it', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await attachmentsApi.remove(3);

    expect(fetchMock).toHaveBeenCalledWith('/api/attachments/3', expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ task_id: null }),
    }));
  });

  it('downloads through the browser instead of a device share sheet', async () => {
    const blob = new Blob(['hello']);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(blob, { status: 200 })));

    await attachmentsApi.download({ id: 3, name: 'report.pdf', size: 5 });

    expect(downloadBlob).toHaveBeenCalledTimes(1);
    expect(downloadBlob.mock.calls[0][1]).toBe('report.pdf');
  });

  it('reports a failed download without touching the browser save', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));

    await expect(attachmentsApi.download({ id: 3, name: 'report.pdf', size: 5 })).rejects.toMatchObject({ status: 500 });
    expect(downloadBlob).not.toHaveBeenCalled();
  });
});

describe('attachment identity fencing', () => {
  it('rejects a list response that arrives after re-authentication', async () => {
    let finish!: (value: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));

    const pending = attachmentsApi.list(9);
    setApiBase(getApiBase());
    setWebAccountId(5);
    finish(jsonResponse({ attachments: [] }));

    await expect(pending).rejects.toBeInstanceOf(AuthChangedError);
  });

  it('clears the account when a download returns 401', async () => {
    const unauthorized = vi.fn();
    setUnauthorizedHandler(unauthorized);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 401 })));

    await expect(attachmentsApi.download({ id: 3, name: 'report.pdf', size: 5 })).rejects.toMatchObject({ status: 401 });

    await Promise.resolve();
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });

  it('has no device cache to clear', async () => {
    await expect(attachmentsApi.clearCache()).resolves.toBe(true);
  });
});
