import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { captureAuth, getApiBase, setApiBase, setUnauthorizedHandler, setWebAccountId } from './api';
import { openEventStream } from './events';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  vi.clearAllMocks();
  setWebAccountId(null);
  setUnauthorizedHandler(null);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setWebAccountId(null);
  setUnauthorizedHandler(null);
});

describe('web event stream authentication', () => {
  it('streams with the cookie session and verified account header', async () => {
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

describe('event stream credential fencing', () => {
  it('revokes credentials and stops reconnecting after a current 401', async () => {
    setWebAccountId(7);
    const unauthorized = vi.fn();
    setUnauthorizedHandler(unauthorized);
    const fetchMock = vi.fn(async () => new Response('unauthorized', { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    const stop = openEventStream(vi.fn());

    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(captureAuth().webAccountId).toBeNull();
      await vi.advanceTimersByTimeAsync(0);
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
    setWebAccountId(7);
    const onChange = vi.fn();
    const stop = openEventStream(onChange);

    try {
      await vi.advanceTimersByTimeAsync(0);
      setWebAccountId(8);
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
    setWebAccountId(7);
    const unauthorized = vi.fn();
    setUnauthorizedHandler(unauthorized);
    const stop = openEventStream(vi.fn());

    try {
      setApiBase(getApiBase());
      setWebAccountId(8);
      finishOldRequest(new Response('unauthorized', { status: 401 }));
      await vi.advanceTimersByTimeAsync(0);
      expect(captureAuth().webAccountId).toBe(8);
      expect(unauthorized).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(5000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1][1]?.headers).toMatchObject({ 'X-Donelog-Account-ID': '8' });
    } finally {
      stop();
    }
  });
});
