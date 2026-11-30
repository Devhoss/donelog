import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  isNative: vi.fn(() => false),
  deviceLabel: vi.fn(() => 'Android app'),
  readStoredServerUrl: vi.fn(async () => null),
  readStoredToken: vi.fn(async () => null),
  writeStoredServerUrl: vi.fn(async () => {}),
  writeStoredToken: vi.fn(async (_token: string | null) => {}),
  writeStoredTokenWrite: vi.fn(async (_marker: string | null) => {}),
}));

const filesystem = vi.hoisted(() => ({
  writeFile: vi.fn(),
  deleteFile: vi.fn(),
  readdir: vi.fn(),
}));

const sharing = vi.hoisted(() => ({
  share: vi.fn(),
}));

vi.mock('./native', () => native);
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Cache: 'CACHE' },
  Filesystem: filesystem,
}));
vi.mock('@capacitor/share', () => ({ Share: sharing }));

import { AuthChangedError, api, authHeaders, captureAuth, setApiBase, setAuthToken, setUnauthorizedHandler, setWebAccountId } from './api';
import {
  ATTACHMENT_MAX_BYTES,
  attachmentsApi,
  attachmentDownloadUrl,
  buildAttachmentFormData,
  buildMapsUrl,
  formatBytes,
  normalizeAttachment,
  validateAttachmentFile,
  type Attachment,
} from './attachments';

beforeEach(() => {
  vi.clearAllMocks();
  native.isNative.mockReturnValue(false);
  native.writeStoredToken.mockReset();
  native.writeStoredToken.mockImplementation(async () => {});
  filesystem.writeFile.mockReset();
  filesystem.writeFile.mockResolvedValue({ uri: 'file:///cache/donelog-7-note.pdf' });
  filesystem.deleteFile.mockReset();
  filesystem.deleteFile.mockResolvedValue(undefined);
  filesystem.readdir.mockReset();
  filesystem.readdir.mockResolvedValue({ files: [] });
  sharing.share.mockReset();
  sharing.share.mockResolvedValue({ activityType: 'com.example.reader' });
  setAuthToken(null);
  setApiBase('/');
  setUnauthorizedHandler(null);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setAuthToken(null);
  setUnauthorizedHandler(null);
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

describe('attachment identity fencing', () => {
  const attachment: Attachment = { id: 7, name: 'note.pdf', size: 4 };

  it.each([
    { name: 'list', run: () => attachmentsApi.list(7) },
    { name: 'download', run: () => attachmentsApi.download(attachment) },
    { name: 'upload', run: () => attachmentsApi.upload(new File(['x'], 'x.txt'), 7) },
    { name: 'remove', run: () => attachmentsApi.remove(7) },
  ])('rejects a delayed $name HTTP failure after credentials change', async ({ run }) => {
    native.isNative.mockReturnValue(true);
    setAuthToken('old-token');
    let resolveResponse!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => { resolveResponse = resolve; });
    vi.stubGlobal('fetch', vi.fn(() => response));

    const pending = run();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    setAuthToken('new-token');
    resolveResponse(jsonResponse({ error: 'old account failed' }, false, 500));

    await expect(pending).rejects.toBeInstanceOf(AuthChangedError);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer new-token' });
    expect(filesystem.writeFile).not.toHaveBeenCalled();
    expect(sharing.share).not.toHaveBeenCalled();
  });

  it('rejects a delayed network failure after credentials change', async () => {
    setAuthToken('old-token');
    let rejectRequest!: (error: Error) => void;
    const response = new Promise<Response>((_resolve, reject) => { rejectRequest = reject; });
    vi.stubGlobal('fetch', vi.fn(() => response));

    const pending = attachmentsApi.list(7);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    setAuthToken('new-token');
    rejectRequest(new TypeError('network failed'));

    await expect(pending).rejects.toBeInstanceOf(AuthChangedError);
  });
});

describe('attachment downloads', () => {
  const attachment: Attachment = { id: 7, name: 'note.pdf', size: 4, mime_type: 'application/pdf' };

  it('uses native bearer auth and shares the downloaded bytes from the app cache', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('download-token');
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([0x00, 0x01, 0xfe, 0xff]), {
      status: 200,
      headers: { 'Content-Type': 'application/pdf' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    await attachmentsApi.download(attachment);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [href, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(href)).toContain('api/attachments/7/download');
    expect(init.credentials).toBe('omit');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer download-token');
    expect(filesystem.writeFile).toHaveBeenCalledWith({
      path: expect.stringMatching(/^donelog-[a-f0-9]{64}-\d+-7-note\.pdf-[a-f0-9-]{36}$/),
      data: 'AAH+/w==',
      directory: 'CACHE',
    });
    expect(sharing.share).toHaveBeenCalledWith({
      title: 'note.pdf',
      files: ['file:///cache/donelog-7-note.pdf'],
      dialogTitle: 'Share attachment',
    });
  });

  it('rejects a body that finishes downloading after credentials change', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('old-token');
    let finishBody!: (blob: Blob) => void;
    const body = new Promise<Blob>((resolve) => { finishBody = resolve; });
    const response = new Response(null, { status: 200 });
    const blob = vi.spyOn(response, 'blob').mockReturnValue(body);
    vi.stubGlobal('fetch', vi.fn(async () => response));

    const pending = attachmentsApi.download(attachment);
    await vi.waitFor(() => expect(blob).toHaveBeenCalledTimes(1));
    setAuthToken('new-token');
    finishBody(new Blob([new Uint8Array([0x00, 0x01, 0xfe, 0xff])]));

    await expect(pending).rejects.toThrow('Credentials changed during request.');
    expect(filesystem.writeFile).not.toHaveBeenCalled();
    expect(sharing.share).not.toHaveBeenCalled();
    expect(authHeaders()).toEqual({ Authorization: 'Bearer new-token' });
  });

  it('does not share a cached file when credentials change during the native write', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('old-token');
    let finishWrite!: (result: { uri: string }) => void;
    filesystem.writeFile.mockReturnValue(new Promise((resolve) => { finishWrite = resolve; }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));

    const pending = attachmentsApi.download(attachment);
    await vi.waitFor(() => expect(filesystem.writeFile).toHaveBeenCalledTimes(1));
    setAuthToken('new-token');
    finishWrite({ uri: 'file:///cache/donelog-7-note.pdf' });

    await expect(pending).rejects.toThrow('Credentials changed during request.');
    expect(sharing.share).not.toHaveBeenCalled();
  });

  it('rechecks credentials after the queued write resolves before sharing', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('old-token');
    filesystem.writeFile.mockImplementation(() => {
      const written = Promise.resolve({ uri: 'file:///cache/donelog-7-note.pdf' });
      void written.then(() => queueMicrotask(() => setAuthToken('new-token')));
      return written;
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));

    const pending = attachmentsApi.download(attachment);

    await expect(pending).rejects.toBeInstanceOf(AuthChangedError);
    expect(sharing.share).not.toHaveBeenCalled();
  });

  it('rechecks the cache generation after the queued write resolves before sharing', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('same-token');
    let cleanup!: Promise<boolean>;
    filesystem.writeFile.mockImplementation(() => {
      const written = Promise.resolve({ uri: 'file:///cache/donelog-7-note.pdf' });
      void written.then(() => queueMicrotask(() => { cleanup = attachmentsApi.clearCache(); }));
      return written;
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));

    const pending = attachmentsApi.download(attachment);

    await expect(pending).rejects.toThrow('Attachment cache was cleared during download.');
    await cleanup;
    expect(sharing.share).not.toHaveBeenCalled();
  });

  it('reports native HTTP failures without saving or sharing the response', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('download-token');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('missing attachment', { status: 404 })));

    await expect(attachmentsApi.download(attachment)).rejects.toMatchObject({
      status: 404,
      body: 'missing attachment',
    });
    expect(filesystem.writeFile).not.toHaveBeenCalled();
    expect(sharing.share).not.toHaveBeenCalled();
  });

  it('propagates a native cache-write failure without opening the share sheet', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('download-token');
    filesystem.writeFile.mockRejectedValue(new Error('cache write failed'));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));

    await expect(attachmentsApi.download(attachment)).rejects.toThrow('cache write failed');
    expect(sharing.share).not.toHaveBeenCalled();
  });

  it('propagates a native share failure to the caller', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('download-token');
    sharing.share.mockRejectedValue(new Error('no share target'));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));

    await expect(attachmentsApi.download(attachment)).rejects.toThrow('no share target');
    expect(filesystem.writeFile).toHaveBeenCalledTimes(1);
  });

  it('treats a dismissed native share sheet as a completed download', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('download-token');
    sharing.share.mockRejectedValue(new Error('Share canceled'));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));

    await expect(attachmentsApi.download(attachment)).resolves.toBeUndefined();
    expect(filesystem.writeFile).toHaveBeenCalledTimes(1);
    expect(filesystem.deleteFile).not.toHaveBeenCalled();
  });

  it('separates cache files by native credential and server origin', async () => {
    native.isNative.mockReturnValue(true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));
    setApiBase('https://one.example/');
    setAuthToken('same-token');
    await attachmentsApi.download(attachment);
    const first = filesystem.writeFile.mock.calls[0][0].path as string;

    setAuthToken('other-token');
    await attachmentsApi.download(attachment);
    const second = filesystem.writeFile.mock.calls[1][0].path as string;

    setAuthToken('same-token');
    setApiBase('https://two.example/');
    await attachmentsApi.download(attachment);
    const third = filesystem.writeFile.mock.calls[2][0].path as string;

    expect(new Set([first, second, third]).size).toBe(3);
    expect(first).not.toContain('same-token');
  });

  it('does not write a cache file when credentials change while hashing its identity', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('old-token');
    let finishDigest!: (value: ArrayBuffer) => void;
    const digest = vi.spyOn(crypto.subtle, 'digest').mockReturnValueOnce(new Promise<ArrayBuffer>((resolve) => { finishDigest = resolve; }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));

    const pending = attachmentsApi.download(attachment);
    await vi.waitFor(() => expect(digest).toHaveBeenCalledTimes(1));
    setAuthToken('new-token');
    finishDigest(new ArrayBuffer(32));

    await expect(pending).rejects.toBeInstanceOf(AuthChangedError);
    expect(filesystem.writeFile).not.toHaveBeenCalled();
    expect(sharing.share).not.toHaveBeenCalled();
  });

  it('removes a stale cache file when credentials change during the native write', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('old-token');
    let finishWrite!: (result: { uri: string }) => void;
    filesystem.writeFile.mockReturnValue(new Promise((resolve) => { finishWrite = resolve; }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));

    const pending = attachmentsApi.download(attachment);
    await vi.waitFor(() => expect(filesystem.writeFile).toHaveBeenCalledTimes(1));
    const path = filesystem.writeFile.mock.calls[0][0].path as string;
    setAuthToken('new-token');
    finishWrite({ uri: `file:///cache/${path}` });

    await expect(pending).rejects.toThrow('Credentials changed during request.');
    expect(filesystem.deleteFile).toHaveBeenCalledWith({ path, directory: 'CACHE' });
    expect(sharing.share).not.toHaveBeenCalled();
  });

  it('removes a stale cache file when credentials change while the share sheet is open', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('old-token');
    let finishShare!: (result: { activityType: string }) => void;
    sharing.share.mockReturnValue(new Promise((resolve) => { finishShare = resolve; }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));

    const pending = attachmentsApi.download(attachment);
    await vi.waitFor(() => expect(sharing.share).toHaveBeenCalledTimes(1));
    const path = filesystem.writeFile.mock.calls[0][0].path as string;
    setAuthToken('new-token');
    finishShare({ activityType: 'com.example.reader' });

    await expect(pending).rejects.toBeInstanceOf(AuthChangedError);
    expect(filesystem.deleteFile).toHaveBeenCalledWith({ path, directory: 'CACHE' });
    expect(authHeaders()).toEqual({ Authorization: 'Bearer new-token' });
  });

  it('keeps attachment names inside the native cache directory', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('download-token');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));

    await attachmentsApi.download({ ...attachment, name: '../../private/secret.pdf' });

    expect(filesystem.writeFile).toHaveBeenCalledWith(expect.objectContaining({ path: expect.stringMatching(/^donelog-[a-f0-9]{64}-\d+-7-secret\.pdf-[a-f0-9-]{36}$/) }));
  });

  it('uses web account auth and downloads the response through a temporary browser link', async () => {
    setWebAccountId(7);
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([0x00, 0x01, 0xfe, 0xff]), {
      status: 200,
      headers: { 'Content-Type': 'application/pdf' },
    }));
    const anchor = { href: '', download: '', click: vi.fn(), remove: vi.fn() };
    const appendChild = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('document', { createElement: vi.fn(() => anchor), body: { appendChild } });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:donelog-attachment');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.useFakeTimers();

    await attachmentsApi.download(attachment);

    const [href, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(href)).toContain('api/attachments/7/download');
    expect(init.credentials).toBe('include');
    expect(new Headers(init.headers).get('X-Donelog-Account-ID')).toBe('7');
    expect(new Headers(init.headers).get('Authorization')).toBeNull();
    expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(anchor.href).toBe('blob:donelog-attachment');
    expect(anchor.download).toBe('note.pdf');
    expect(appendChild).toHaveBeenCalledWith(anchor);
    expect(anchor.click).toHaveBeenCalledTimes(1);
    expect(anchor.remove).toHaveBeenCalledTimes(1);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(revoke).toHaveBeenCalledWith('blob:donelog-attachment');
    expect(filesystem.writeFile).not.toHaveBeenCalled();
    expect(sharing.share).not.toHaveBeenCalled();
  });

  it('does not start a browser download when the web identity changes while reading the body', async () => {
    setWebAccountId(7);
    let finishBody!: (blob: Blob) => void;
    const body = new Promise<Blob>((resolve) => { finishBody = resolve; });
    const response = new Response(null, { status: 200 });
    vi.spyOn(response, 'blob').mockReturnValue(body);
    vi.stubGlobal('fetch', vi.fn(async () => response));
    const createObjectURL = vi.spyOn(URL, 'createObjectURL');

    const pending = attachmentsApi.download(attachment);
    await vi.waitFor(() => expect(response.blob).toHaveBeenCalledTimes(1));
    setWebAccountId(8);
    finishBody(new Blob([new Uint8Array([1, 2, 3])]));

    await expect(pending).rejects.toBeInstanceOf(AuthChangedError);
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(filesystem.writeFile).not.toHaveBeenCalled();
    expect(sharing.share).not.toHaveBeenCalled();
  });

  it('reports web HTTP failures without starting a browser download', async () => {
    setWebAccountId(7);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('missing attachment', { status: 404 })));
    const createObjectURL = vi.spyOn(URL, 'createObjectURL');

    await expect(attachmentsApi.download(attachment)).rejects.toMatchObject({
      status: 404,
      body: 'missing attachment',
    });
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(filesystem.writeFile).not.toHaveBeenCalled();
    expect(sharing.share).not.toHaveBeenCalled();
  });
});

describe('attachment cache cleanup', () => {
  it('does not write a cache file when cleanup starts while the response body is pending', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('download-token');
    let finishBody!: (blob: Blob) => void;
    const body = new Promise<Blob>((resolve) => { finishBody = resolve; });
    const response = new Response(null, { status: 200 });
    const blob = vi.spyOn(response, 'blob').mockReturnValue(body);
    vi.stubGlobal('fetch', vi.fn(async () => response));

    const pending = attachmentsApi.download({ id: 7, name: 'note.pdf', size: 4 });
    await vi.waitFor(() => expect(blob).toHaveBeenCalledTimes(1));
    const cleanup = attachmentsApi.clearCache();
    finishBody(new Blob([new Uint8Array([1, 2, 3])]));

    await expect(pending).rejects.toThrow('Attachment cache was cleared during download.');
    await expect(cleanup).resolves.toBe(true);
    expect(filesystem.writeFile).not.toHaveBeenCalled();
    expect(sharing.share).not.toHaveBeenCalled();
  });

  it('waits for an in-flight native cache write before purging', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('download-token');
    let finishWrite!: (result: { uri: string }) => void;
    filesystem.writeFile.mockReturnValue(new Promise((resolve) => { finishWrite = resolve; }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));

    const pending = attachmentsApi.download({ id: 7, name: 'note.pdf', size: 4 });
    await vi.waitFor(() => expect(filesystem.writeFile).toHaveBeenCalledTimes(1));
    const path = filesystem.writeFile.mock.calls[0][0].path as string;
    filesystem.readdir.mockResolvedValue({ files: [{ name: path, type: 'file' }] });
    const cleanup = attachmentsApi.clearCache();
    await Promise.resolve();
    expect(filesystem.readdir).not.toHaveBeenCalled();

    finishWrite({ uri: `file:///cache/${path}` });

    await expect(pending).rejects.toThrow('Attachment cache was cleared during download.');
    await expect(cleanup).resolves.toBe(true);
    expect(filesystem.readdir).toHaveBeenCalledTimes(1);
    expect(filesystem.deleteFile).toHaveBeenCalledWith({ path, directory: 'CACHE' });
    expect(sharing.share).not.toHaveBeenCalled();
  });

  it('removes only DoneLog files from the native cache', async () => {
    native.isNative.mockReturnValue(true);
    filesystem.readdir.mockResolvedValue({ files: [
      { name: 'donelog-abc-7-note.pdf', type: 'file' },
      { name: 'donelog-def-8-photo.png', type: 'file' },
      { name: 'donelog-folder', type: 'directory' },
      { name: 'other-app-data', type: 'file' },
    ] });

    await expect(attachmentsApi.clearCache()).resolves.toBe(true);

    expect(filesystem.readdir).toHaveBeenCalledWith({ path: '', directory: 'CACHE' });
    expect(filesystem.deleteFile.mock.calls).toEqual([
      [{ path: 'donelog-abc-7-note.pdf', directory: 'CACHE' }],
      [{ path: 'donelog-def-8-photo.png', directory: 'CACHE' }],
    ]);
  });

  it('runs after native credentials have been cleared', async () => {
    native.isNative.mockReturnValue(true);
    filesystem.readdir.mockResolvedValue({ files: [{ name: 'donelog-abc-7-note.pdf', type: 'file' }] });
    setAuthToken(null);

    await expect(attachmentsApi.clearCache()).resolves.toBe(true);

    expect(filesystem.deleteFile).toHaveBeenCalledTimes(1);
  });

  it('does nothing on the web', async () => {
    await expect(attachmentsApi.clearCache()).resolves.toBe(true);

    expect(filesystem.readdir).not.toHaveBeenCalled();
    expect(filesystem.deleteFile).not.toHaveBeenCalled();
  });

  it('does not delete an active share target during cache cleanup', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('same-token');
    let finishShare!: (result: { activityType: string }) => void;
    sharing.share.mockReturnValue(new Promise((resolve) => { finishShare = resolve; }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));

    const pending = attachmentsApi.download({ id: 7, name: 'note.pdf', size: 3 });
    await vi.waitFor(() => expect(sharing.share).toHaveBeenCalledTimes(1));
    const path = filesystem.writeFile.mock.calls[0][0].path as string;
    filesystem.readdir.mockResolvedValue({ files: [{ name: path, type: 'file' }] });

    try {
      await expect(attachmentsApi.clearCache()).resolves.toBe(true);
      expect(filesystem.deleteFile).not.toHaveBeenCalledWith({ path, directory: 'CACHE' });
    } finally {
      finishShare({ activityType: 'com.example.reader' });
      await pending.catch(() => {});
    }

    await vi.waitFor(() => expect(filesystem.deleteFile).toHaveBeenCalledWith({ path, directory: 'CACHE' }));
  });

  it('does not purge a newer account cache for a stale cleanup request', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('old-token');
    const staleAuth = captureAuth();
    setAuthToken('new-token');
    filesystem.readdir.mockResolvedValue({ files: [{ name: 'donelog-new-7-note.pdf', type: 'file' }] });

    await expect(attachmentsApi.clearCache(staleAuth)).resolves.toBe(false);

    expect(filesystem.readdir).not.toHaveBeenCalled();
    expect(filesystem.deleteFile).not.toHaveBeenCalled();
  });

  it('reports cache cleanup failures without deleting unrelated files', async () => {
    native.isNative.mockReturnValue(true);
    filesystem.readdir.mockRejectedValue(new Error('cache unavailable'));

    await expect(attachmentsApi.clearCache()).resolves.toBe(false);

    expect(filesystem.deleteFile).not.toHaveBeenCalled();
  });

  it('stops cleanup if credentials change while listing the cache', async () => {
    native.isNative.mockReturnValue(true);
    filesystem.readdir.mockImplementation(async () => {
      setAuthToken('new-token');
      return { files: [{ name: 'donelog-abc-7-note.pdf', type: 'file' }] };
    });

    await expect(attachmentsApi.clearCache()).resolves.toBe(false);

    expect(filesystem.deleteFile).not.toHaveBeenCalled();
  });

  it('stops deleting cache files if credentials change during cleanup', async () => {
    native.isNative.mockReturnValue(true);
    filesystem.readdir.mockResolvedValue({ files: [
      { name: 'donelog-abc-7-note.pdf', type: 'file' },
      { name: 'donelog-def-8-photo.png', type: 'file' },
    ] });
    filesystem.deleteFile.mockImplementationOnce(async () => { setAuthToken('new-token'); });

    await expect(attachmentsApi.clearCache()).resolves.toBe(false);

    expect(filesystem.deleteFile).toHaveBeenCalledTimes(1);
  });

  it('does not let a timed-out cleanup block the next account cache cleanup', async () => {
    vi.useFakeTimers();
    native.isNative.mockReturnValue(true);
    setAuthToken('old-token');
    let finishReaddir: ((value: { files: [] }) => void) | undefined;
    filesystem.readdir.mockReturnValueOnce(new Promise((resolve) => { finishReaddir = resolve; }))
      .mockResolvedValueOnce({ files: [] });

    const first = attachmentsApi.clearCache();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(first).resolves.toBe(false);

    setAuthToken('new-token');
    let secondSettled = false;
    const second = attachmentsApi.clearCache().then((result) => {
      secondSettled = true;
      return result;
    });
    try {
      await vi.waitFor(() => expect(secondSettled).toBe(true));
      expect(filesystem.readdir).toHaveBeenCalledTimes(2);
      await expect(second).resolves.toBe(true);
    } finally {
      setAuthToken(null);
      finishReaddir?.({ files: [] });
      await Promise.all([first, second]);
    }
    expect(filesystem.deleteFile).not.toHaveBeenCalled();
  });

  it('does not let a timed-out cleanup delete a newer same-account download', async () => {
    vi.useFakeTimers();
    native.isNative.mockReturnValue(true);
    setAuthToken('same-token');
    let finishReaddir!: (value: { files: Array<{ name: string; type: string }> }) => void;
    filesystem.readdir.mockReturnValueOnce(new Promise((resolve) => { finishReaddir = resolve; }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));

    const cleanup = attachmentsApi.clearCache();
    await vi.waitFor(() => expect(filesystem.readdir).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(cleanup).resolves.toBe(false);

    await attachmentsApi.download({ id: 7, name: 'note.pdf', size: 3 });
    const downloadedPath = filesystem.writeFile.mock.calls[0][0].path as string;
    finishReaddir({ files: [{ name: downloadedPath, type: 'file' }] });
    await Promise.resolve();

    expect(filesystem.deleteFile).not.toHaveBeenCalled();
  });

  it('does not let a stale timed-out write delete a newer download path', async () => {
    vi.useFakeTimers();
    native.isNative.mockReturnValue(true);
    setAuthToken('same-token');
    let finishOldWrite!: (result: { uri: string }) => void;
    filesystem.writeFile.mockImplementationOnce(() => new Promise((resolve) => { finishOldWrite = resolve; }))
      .mockImplementationOnce(async ({ path }: { path: string }) => ({ uri: `file:///cache/${path}` }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));
    const attachment = { id: 7, name: 'note.pdf', size: 3 };

    const oldDownload = attachmentsApi.download(attachment);
    await vi.waitFor(() => expect(filesystem.writeFile).toHaveBeenCalledTimes(1));
    const oldPath = filesystem.writeFile.mock.calls[0][0].path as string;
    const cleanup = attachmentsApi.clearCache();
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(cleanup).resolves.toBe(false);

    await attachmentsApi.download(attachment);
    const newPath = filesystem.writeFile.mock.calls[1][0].path as string;
    setAuthToken('new-token');
    finishOldWrite({ uri: `file:///cache/${oldPath}` });

    await expect(oldDownload).rejects.toBeInstanceOf(AuthChangedError);
    expect(filesystem.deleteFile).toHaveBeenCalledWith({ path: oldPath, directory: 'CACHE' });
    expect(filesystem.deleteFile).not.toHaveBeenCalledWith({ path: newPath, directory: 'CACHE' });
  });

  it('prunes inactive cache copies across attachments and generations', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('same-token');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));
    filesystem.readdir.mockRejectedValue(new Error('cache unavailable'));

    await expect(attachmentsApi.clearCache()).resolves.toBe(false);
    await attachmentsApi.download({ id: 7, name: 'note.pdf', size: 3 });
    const identity = (filesystem.writeFile.mock.calls[0][0].path as string).match(/^donelog-([a-f0-9]{64})-/)?.[1];
    expect(identity).toMatch(/^[a-f0-9]{64}$/);

    await expect(attachmentsApi.clearCache()).resolves.toBe(false);
    const oldNote = `donelog-${identity}-1-7-note.pdf-11111111-1111-4111-8111-111111111111`;
    const oldPhoto = `donelog-${identity}-2-8-photo.png-22222222-2222-4222-8222-222222222222`;
    const futureNote = `donelog-${identity}-99-7-note.pdf-99999999-9999-4999-8999-999999999999`;
    const otherIdentity = `donelog-${'f'.repeat(64)}-1-7-note.pdf-33333333-3333-4333-8333-333333333333`;
    filesystem.readdir.mockResolvedValue({ files: [
      { name: oldNote, type: 'file' },
      { name: oldPhoto, type: 'file' },
      { name: futureNote, type: 'file' },
      { name: otherIdentity, type: 'file' },
      { name: 'unrelated.txt', type: 'file' },
    ] });

    await attachmentsApi.download({ id: 7, name: 'note.pdf', size: 3 });
    const newPath = filesystem.writeFile.mock.calls[1][0].path as string;

    await vi.waitFor(() => expect(filesystem.deleteFile).toHaveBeenCalledWith({ path: futureNote, directory: 'CACHE' }));
    expect(filesystem.deleteFile).toHaveBeenCalledWith({ path: oldNote, directory: 'CACHE' });
    expect(filesystem.deleteFile).toHaveBeenCalledWith({ path: oldPhoto, directory: 'CACHE' });
    expect(filesystem.deleteFile).not.toHaveBeenCalledWith({ path: newPath, directory: 'CACHE' });
    expect(filesystem.deleteFile).not.toHaveBeenCalledWith({ path: otherIdentity, directory: 'CACHE' });
    expect(filesystem.deleteFile).not.toHaveBeenCalledWith({ path: 'unrelated.txt', directory: 'CACHE' });
  });

  it('does not prune an older cache file while its share sheet is open', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('same-token');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));
    filesystem.readdir.mockRejectedValue(new Error('cache unavailable'));
    let finishShare!: (result: { activityType: string }) => void;
    sharing.share.mockImplementationOnce(() => new Promise((resolve) => { finishShare = resolve; }));

    await expect(attachmentsApi.clearCache()).resolves.toBe(false);
    const firstDownload = attachmentsApi.download({ id: 7, name: 'note.pdf', size: 3 });
    await vi.waitFor(() => expect(sharing.share).toHaveBeenCalledTimes(1));
    const oldPath = filesystem.writeFile.mock.calls[0][0].path as string;

    try {
      await expect(attachmentsApi.clearCache()).resolves.toBe(false);
      filesystem.readdir.mockResolvedValue({ files: [{ name: oldPath, type: 'file' }] });
      await attachmentsApi.download({ id: 7, name: 'note.pdf', size: 3 });
      await vi.waitFor(() => expect(filesystem.readdir).toHaveBeenCalledTimes(3));

      expect(filesystem.deleteFile).not.toHaveBeenCalledWith({ path: oldPath, directory: 'CACHE' });
    } finally {
      finishShare({ activityType: 'com.example.reader' });
      await firstDownload.catch(() => {});
    }
  });

  it('uses distinct cache paths for concurrent share sheets on the same attachment', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('same-token');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));
    const finishShares: Array<(result: { activityType: string }) => void> = [];
    sharing.share.mockImplementation(() => new Promise((resolve) => { finishShares.push(resolve); }));
    filesystem.writeFile.mockImplementation(async ({ path }: { path: string }) => ({ uri: `file:///cache/${path}` }));

    const firstDownload = attachmentsApi.download({ id: 7, name: 'note.pdf', size: 3 });
    await vi.waitFor(() => expect(sharing.share).toHaveBeenCalledTimes(1));
    const secondDownload = attachmentsApi.download({ id: 7, name: 'note.pdf', size: 3 });
    await vi.waitFor(() => expect(sharing.share).toHaveBeenCalledTimes(2));
    const firstPath = filesystem.writeFile.mock.calls[0][0].path as string;
    const secondPath = filesystem.writeFile.mock.calls[1][0].path as string;

    try {
      expect(secondPath).not.toBe(firstPath);
      expect(sharing.share.mock.calls[0][0].files).not.toEqual(sharing.share.mock.calls[1][0].files);
      finishShares[0]({ activityType: 'com.example.reader' });
      await firstDownload;
      expect(filesystem.deleteFile).not.toHaveBeenCalledWith({ path: secondPath, directory: 'CACHE' });
    } finally {
      finishShares[1]?.({ activityType: 'com.example.reader' });
      await Promise.allSettled([firstDownload, secondDownload]);
    }
  });

  it('reports a stalled native cache cleanup instead of blocking logout indefinitely', async () => {
    vi.useFakeTimers();
    native.isNative.mockReturnValue(true);
    let finishReaddir: ((value: { files: [] }) => void) | undefined;
    filesystem.readdir.mockReturnValue(new Promise((resolve) => { finishReaddir = resolve; }));
    let settled = false;

    const cleanup = attachmentsApi.clearCache().then((result) => {
      settled = true;
      return result;
    });
    await Promise.resolve();
    expect(filesystem.readdir).toHaveBeenCalledTimes(1);

    try {
      await vi.advanceTimersByTimeAsync(10_000);

      expect(settled).toBe(true);
      await expect(cleanup).resolves.toBe(false);
    } finally {
      finishReaddir?.({ files: [] });
      await cleanup;
    }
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

  it('clears revoked native credentials when an attachment request returns 401', async () => {
    native.isNative.mockReturnValue(true);
    setAuthToken('revoked-token');
    const unauthorized = vi.fn(() => expect(authHeaders()).toEqual({}));
    setUnauthorizedHandler(unauthorized);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'unauthorized' }, false, 401)));

    await expect(attachmentsApi.list(9)).rejects.toMatchObject({ status: 401 });

    expect(authHeaders()).toEqual({});
    await vi.waitFor(() => expect(native.writeStoredToken).toHaveBeenCalledWith(null));
    await vi.waitFor(() => expect(unauthorized).toHaveBeenCalledTimes(1));
  });

  it('rejects a successful attachment response from an earlier credential generation', async () => {
    let finishRequest!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => { finishRequest = resolve; });
    vi.stubGlobal('fetch', vi.fn(() => response));
    setAuthToken('old-token');

    const pending = attachmentsApi.list(9);
    setAuthToken('new-token');
    finishRequest(jsonResponse({ attachments: [{ id: 5, name: 'old-account.pdf' }] }));

    await expect(pending).rejects.toThrow('Credentials changed during request.');
    expect(authHeaders()).toEqual({ Authorization: 'Bearer new-token' });
  });

  it('rejects a delayed attachment 401 from an earlier credential generation', async () => {
    native.isNative.mockReturnValue(true);
    let finishOldRequest!: (response: Response) => void;
    const oldResponse = new Promise<Response>((resolve) => { finishOldRequest = resolve; });
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce(() => oldResponse)
      .mockImplementationOnce(async () => jsonResponse({ user: { id: 1 }, token: 'fresh-token' })));
    setAuthToken('revoked-token');
    const unauthorized = vi.fn();
    setUnauthorizedHandler(unauthorized);

    const pending = attachmentsApi.list(9);
    const failure = pending.catch((error: unknown) => error);
    await api.login('alice', 'new-password');
    finishOldRequest(jsonResponse({ error: 'unauthorized' }, false, 401));
    expect(await failure).toBeInstanceOf(AuthChangedError);
    await Promise.resolve();

    expect(authHeaders()).toEqual({ Authorization: 'Bearer fresh-token' });
    expect(native.writeStoredToken.mock.calls).toEqual([['fresh-token']]);
    expect(unauthorized).not.toHaveBeenCalled();
  });
});
