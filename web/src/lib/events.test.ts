import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  isNative: vi.fn(() => true),
  deviceLabel: vi.fn(() => 'Android app'),
  readStoredServerUrl: vi.fn(async () => null),
  readStoredToken: vi.fn(async () => null),
  writeStoredServerUrl: vi.fn(async () => {}),
  writeStoredToken: vi.fn(async (_token: string | null) => {}),
}));

vi.mock('./native', () => native);

import { authHeaders, setAuthToken, setUnauthorizedHandler, setWebAccountId } from './api';
import { openEventStream } from './events';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  vi.clearAllMocks();
  native.isNative.mockReturnValue(true);
  native.writeStoredToken.mockReset();
  native.writeStoredToken.mockImplementation(async () => {});
  setAuthToken(null);
  setWebAccountId(null);
  setUnauthorizedHandler(null);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setAuthToken(null);
  setWebAccountId(null);
  setUnauthorizedHandler(null);
});

describe('web event stream authentication', () => {
  it('streams with the cookie session and verified account header', async () => {
    native.isNative.mockReturnValue(false);
    setWebAccountId(7);
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start(value) { controller = value; } });
    const fetchMock = vi.fn(async () => new Response(stream, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const onChange = vi.fn();
    const stop = openEventStream(onChange);

    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchMock).toHaveBeenCalledWith('/events', expect.objectContaining({
        credentials: 'include',
        headers: expect.objectContaining({
          Accept: 'text/event-stream',
          'X-Donelog-Account-ID': '7',
        }),
      }));
      controller.enqueue(new TextEncoder().encode('event: tasks_changed\ndata: {}\n\n'));
      await vi.advanceTimersByTimeAsync(0);
      expect(onChange).toHaveBeenCalledTimes(1);
    } finally {
      controller.close();
      stop();
    }
  });
});

describe('native event stream authentication', () => {
  it('revokes credentials and stops reconnecting after a current 401', async () => {
    setAuthToken('revoked-token');
    const unauthorized = vi.fn();
    setUnauthorizedHandler(unauthorized);
    const fetchMock = vi.fn(async () => new Response('unauthorized', { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    const stop = openEventStream(vi.fn());

    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(authHeaders()).toEqual({});
      await vi.advanceTimersByTimeAsync(0);
      expect(native.writeStoredToken).toHaveBeenCalledWith(null);
      expect(unauthorized).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  it('ignores events from a stream started with older credentials', async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start(value) { controller = value; } });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(stream, { status: 200 })));
    setAuthToken('old-account-token');
    const onChange = vi.fn();
    const stop = openEventStream(onChange);

    try {
      await vi.advanceTimersByTimeAsync(0);
      setAuthToken('new-account-token');
      controller.enqueue(new TextEncoder().encode('event: tasks_changed\ndata: {}\n\n'));
      await vi.advanceTimersByTimeAsync(0);

      expect(onChange).not.toHaveBeenCalled();
    } finally {
      controller.close();
      stop();
    }
  });

  it('ignores a stale 401 and reconnects with newer credentials', async () => {
    let finishOldRequest!: (response: Response) => void;
    const oldResponse = new Promise<Response>((resolve) => { finishOldRequest = resolve; });
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => oldResponse)
      .mockImplementationOnce(async () => new Response(new ReadableStream({ start(controller) { controller.close(); } })));
    vi.stubGlobal('fetch', fetchMock);
    setAuthToken('revoked-token');
    const unauthorized = vi.fn();
    setUnauthorizedHandler(unauthorized);
    const stop = openEventStream(vi.fn());

    try {
      setAuthToken('fresh-token');
      finishOldRequest(new Response('unauthorized', { status: 401 }));
      await vi.advanceTimersByTimeAsync(0);
      expect(authHeaders()).toEqual({ Authorization: 'Bearer fresh-token' });
      expect(unauthorized).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(5000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1][1]?.headers).toMatchObject({ Authorization: 'Bearer fresh-token' });
    } finally {
      stop();
    }
  });
});
