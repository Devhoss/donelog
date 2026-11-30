import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { assertAuthCurrent, captureAuth, getApiBase, isAuthCurrent, noteStatus, requestInit, url, type AuthSnapshot } from './api';
import { downloadBlob } from './settings-api';

// Native is a different origin: it authenticates with the bearer token, so the
// cookie must be omitted there. Multipart uploads must not set Content-Type.
function authInit(init: RequestInit | undefined, auth: AuthSnapshot): RequestInit {
  const request = requestInit(init, auth);
  if (init?.body instanceof FormData) delete (request.headers as Record<string, string>)['Content-Type'];
  return request;
}

export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_ACCEPT = 'image/*,.pdf,.md,.txt';
let cacheGeneration = 0;
let cacheWriteQueue: Promise<void> = Promise.resolve();
const activeAttachmentShares = new Map<string, number>();
// Written but not yet registered as an active share: cleanup and pruning must keep these.
const pendingAttachmentPaths = new Set<string>();

function runCacheWrite<T>(operation: () => Promise<T>): Promise<T> {
  const result = cacheWriteQueue.then(operation);
  cacheWriteQueue = result.then(() => undefined, () => undefined);
  return result;
}

const CACHE_CLEANUP_TIMEOUT_MS = 3000;

function withCacheCleanupDeadline(cleanup: Promise<boolean>, onTimeout: () => void): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      onTimeout();
      resolve(false);
    }, CACHE_CLEANUP_TIMEOUT_MS);
    cleanup.then((cleared) => {
      clearTimeout(timer);
      resolve(cleared);
    }, () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

function assertCacheCurrent(generation: number): void {
  if (generation !== cacheGeneration) throw new Error('Attachment cache was cleared during download.');
}

// donelog-<identity>-<generation>-<attachmentId>-<name>-<unique uuid>
const ATTACHMENT_CACHE_PATH = /^donelog-([a-f0-9]{64})-\d+-\d+-.*-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function attachmentCacheIdentity(path: string): string | null {
  return ATTACHMENT_CACHE_PATH.exec(path)?.[1] ?? null;
}

function isAttachmentCachePathInUse(path: string): boolean {
  return activeAttachmentShares.has(path) || pendingAttachmentPaths.has(path);
}

// Reclaim every inactive copy for the current credential identity, whatever its attachment
// or numeric generation: generation restarts at zero on app launch, so leftovers from an
// earlier run would otherwise never be pruned.
async function pruneInactiveAttachmentCache(currentPath: string, auth: AuthSnapshot, generation: number): Promise<void> {
  const identity = attachmentCacheIdentity(currentPath);
  if (!identity || !isAuthCurrent(auth) || generation !== cacheGeneration) return;
  try {
    const { files } = await Filesystem.readdir({ path: '', directory: Directory.Cache });
    if (!isAuthCurrent(auth) || generation !== cacheGeneration) return;
    for (const file of files) {
      if (file.type === 'directory' || file.name === currentPath) continue;
      if (attachmentCacheIdentity(file.name) !== identity || isAttachmentCachePathInUse(file.name)) continue;
      if (!isAuthCurrent(auth) || generation !== cacheGeneration) return;
      await Filesystem.deleteFile({ path: file.name, directory: Directory.Cache });
    }
  } catch {
    return;
  }
}

export interface Attachment {
  id: number;
  task_id?: number | null;
  name: string;
  size: number;
  mime_type?: string;
  created_at?: string;
  download_url?: string;
}

type RawAttachment = {
  id: number;
  task_id?: number | null;
  name?: string;
  filename?: string;
  original_name?: string;
  size?: number;
  size_bytes?: number;
  mime_type?: string;
  content_type?: string;
  created_at?: string;
  download_url?: string;
};

/** Normalize whatever the server returns (name/size vs filename/size_bytes) into one shape. */
export function normalizeAttachment(raw: RawAttachment): Attachment {
  const name = raw.name ?? raw.filename ?? raw.original_name ?? 'attachment';
  const size = raw.size ?? raw.size_bytes ?? 0;
  const mime = raw.mime_type ?? raw.content_type;
  return {
    id: raw.id,
    task_id: raw.task_id,
    name,
    size: Number(size) || 0,
    mime_type: mime,
    created_at: raw.created_at,
    download_url: raw.download_url,
  };
}

export function buildMapsUrl(location: string): string | null {
  const trimmed = location.trim();
  if (!trimmed) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(trimmed)}`;
}

export function attachmentDownloadUrl(att: number | Attachment): string {
  if (typeof att === 'object' && att.download_url) return url(att.download_url);
  const id = typeof att === 'object' ? att.id : att;
  return url(`api/attachments/${id}/download`);
}

async function attachmentCachePath(att: Attachment, auth: AuthSnapshot, generation: number): Promise<string> {
  const origin = new URL(getApiBase(), 'http://localhost').origin;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${origin}\0${auth.token ?? ''}`));
  assertAuthCurrent(auth);
  const identity = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const basename = att.name.split(/[\\/]/).pop() ?? '';
  const safeName = basename.replace(/[\u0000-\u001f]/g, '_').replace(/^\.+/, '') || 'attachment';
  // Each download owns a unique path so a concurrent share cannot overwrite an open one.
  return `donelog-${identity}-${generation}-${att.id}-${safeName}-${randomCacheSuffix()}`;
}

function randomCacheSuffix(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function writeAttachmentCacheFile(path: string, data: string, auth: AuthSnapshot, generation: number): Promise<string> {
  pendingAttachmentPaths.add(path);
  try {
    const written = await runCacheWrite(async () => {
      assertCacheCurrent(generation);
      const result = await Filesystem.writeFile({ path, data, directory: Directory.Cache });
      assertAuthCurrent(auth);
      assertCacheCurrent(generation);
      return result;
    });
    // The queued write can resolve after a credential rotation or a cache clear, so re-fence
    // before the path is registered with the share sheet.
    assertAuthCurrent(auth);
    assertCacheCurrent(generation);
    return written.uri;
  } catch (error) {
    pendingAttachmentPaths.delete(path);
    if (!isAuthCurrent(auth) || generation !== cacheGeneration) {
      await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => {});
    }
    throw error;
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  // Avoid spreading a large attachment into a single function call.
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function validateAttachmentFile(file: { size: number }): string | null {
  if (file.size > ATTACHMENT_MAX_BYTES) return 'File is larger than 10 MB.';
  return null;
}

export function buildAttachmentFormData(file: File, taskId: number): FormData {
  const form = new FormData();
  form.append('file', file);
  form.append('task_id', String(taskId));
  return form;
}

async function fetchAttachment(href: string, init: RequestInit, auth: AuthSnapshot): Promise<Response> {
  try {
    const res = await fetch(href, init);
    assertAuthCurrent(auth);
    return res;
  } catch (error) {
    assertAuthCurrent(auth);
    throw error;
  }
}

async function jsonOrThrow<T>(res: Response, auth: AuthSnapshot): Promise<T> {
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    assertAuthCurrent(auth);
    noteStatus(res.status, auth);
    const err = new Error(text || `API ${res.status}`) as Error & { status: number; body: string };
    err.status = res.status;
    err.body = text;
    throw err;
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const attachmentsApi = {
  clearCache: async (expected: AuthSnapshot = captureAuth()): Promise<boolean> => {
    if (!expected.native) return true;
    if (!isAuthCurrent(expected)) return false;
    cacheGeneration += 1;
    const cleanupGeneration = cacheGeneration;
    const previousWrite = cacheWriteQueue;
    let releaseQueue!: () => void;
    cacheWriteQueue = new Promise<void>((resolve) => { releaseQueue = resolve; });
    const cleanup = previousWrite.then(async () => {
      if (!isAuthCurrent(expected) || cleanupGeneration !== cacheGeneration) return false;
      try {
        const { files } = await Filesystem.readdir({ path: '', directory: Directory.Cache });
        if (!isAuthCurrent(expected) || cleanupGeneration !== cacheGeneration) return false;
        for (const file of files) {
          if (!file.name.startsWith('donelog-') || file.type === 'directory') continue;
          // An active share keeps its file; its re-fence after sharing deletes it once it finishes.
          if (isAttachmentCachePathInUse(file.name)) continue;
          if (!isAuthCurrent(expected) || cleanupGeneration !== cacheGeneration) return false;
          await Filesystem.deleteFile({ path: file.name, directory: Directory.Cache });
        }
        return isAuthCurrent(expected) && cleanupGeneration === cacheGeneration;
      } catch {
        return false;
      }
    });
    // A native plugin promise cannot be cancelled; timeout invalidates it before releasing later work.
    return withCacheCleanupDeadline(cleanup, () => { cacheGeneration += 1; }).finally(releaseQueue);
  },
  list: async (taskId: number): Promise<Attachment[]> => {
    const auth = captureAuth();
    const res = await fetchAttachment(url(`api/tasks/${taskId}/attachments`), authInit(undefined, auth), auth);
    const data = await jsonOrThrow<{ attachments: RawAttachment[] }>(res, auth);
    assertAuthCurrent(auth);
    return (data.attachments ?? []).map(normalizeAttachment);
  },
  download: async (att: Attachment): Promise<void> => {
    const auth = captureAuth();
    const downloadGeneration = cacheGeneration;

    const init = authInit(undefined, auth);
    // A binary GET has neither a JSON nor a multipart body.
    delete (init.headers as Record<string, string>)['Content-Type'];
    const res = await fetchAttachment(attachmentDownloadUrl(att), init, auth);
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      assertAuthCurrent(auth);
      noteStatus(res.status, auth);
      const err = new Error(text || `Download failed (${res.status}).`) as Error & { status: number; body: string };
      err.status = res.status;
      err.body = text;
      throw err;
    }

    const blob = await res.blob();
    assertAuthCurrent(auth);
    if (!auth.native) {
      downloadBlob(blob, att.name);
      return;
    }
    assertCacheCurrent(downloadGeneration);
    const data = await blobToBase64(blob);
    assertAuthCurrent(auth);
    assertCacheCurrent(downloadGeneration);
    const path = await attachmentCachePath(att, auth, downloadGeneration);
    assertCacheCurrent(downloadGeneration);

    let uri: string;
    try {
      uri = await writeAttachmentCacheFile(path, data, auth, downloadGeneration);
      // Register synchronously with the write so cleanup and pruning cannot drop the file.
      activeAttachmentShares.set(path, (activeAttachmentShares.get(path) ?? 0) + 1);
      pendingAttachmentPaths.delete(path);
    } catch (error) {
      pendingAttachmentPaths.delete(path);
      throw error;
    }

    try {
      try {
        await Share.share({ title: att.name, files: [uri], dialogTitle: 'Share attachment' });
      } finally {
        const remaining = (activeAttachmentShares.get(path) ?? 1) - 1;
        if (remaining > 0) activeAttachmentShares.set(path, remaining);
        else activeAttachmentShares.delete(path);
        void pruneInactiveAttachmentCache(path, auth, downloadGeneration);
      }
      assertAuthCurrent(auth);
      assertCacheCurrent(downloadGeneration);
    } catch (error) {
      if ((!isAuthCurrent(auth) || downloadGeneration !== cacheGeneration) && !activeAttachmentShares.has(path)) {
        await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => {});
        assertAuthCurrent(auth);
        assertCacheCurrent(downloadGeneration);
      }
      if (error instanceof Error && error.message === 'Share canceled') {
        assertAuthCurrent(auth);
        assertCacheCurrent(downloadGeneration);
        return;
      }
      throw error;
    }
  },
  upload: async (file: File, taskId: number): Promise<Attachment> => {
    // Multipart: do NOT set Content-Type here — the browser sets the boundary.
    const auth = captureAuth();
    const res = await fetchAttachment(
      url('api/attachments'),
      authInit({
        method: 'POST',
        body: buildAttachmentFormData(file, taskId),
      }, auth),
      auth,
    );
    const data = await jsonOrThrow<{ attachment: RawAttachment }>(res, auth);
    assertAuthCurrent(auth);
    return normalizeAttachment(data.attachment);
  },
  remove: async (id: number): Promise<void> => {
    const auth = captureAuth();
    const res = await fetchAttachment(
      url(`api/attachments/${id}`),
      authInit({
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task_id: null }),
      }, auth),
      auth,
    );
    await jsonOrThrow<unknown>(res, auth);
    assertAuthCurrent(auth);
  },
};
