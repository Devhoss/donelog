import { assertAuthCurrent, captureAuth, noteStatus, requestInit, url, type AuthSnapshot } from './api';
import { downloadBlob } from './settings-api';

// Multipart uploads must not set Content-Type.
function authInit(init: RequestInit | undefined, auth: AuthSnapshot): RequestInit {
  const request = requestInit(init, auth);
  if (init?.body instanceof FormData) delete (request.headers as Record<string, string>)['Content-Type'];
  return request;
}

export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_ACCEPT = 'image/*,.pdf,.md,.txt';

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
  // The browser downloads straight to the download folder, so there is no
  // attachment cache to clear.
  clearCache: async (): Promise<boolean> => true,
  list: async (taskId: number): Promise<Attachment[]> => {
    const auth = captureAuth();
    const res = await fetchAttachment(url(`api/tasks/${taskId}/attachments`), authInit(undefined, auth), auth);
    const data = await jsonOrThrow<{ attachments: RawAttachment[] }>(res, auth);
    assertAuthCurrent(auth);
    return (data.attachments ?? []).map(normalizeAttachment);
  },
  download: async (att: Attachment): Promise<void> => {
    const auth = captureAuth();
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
    downloadBlob(blob, att.name);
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
