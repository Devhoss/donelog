import { captureAuth, eventsUrl, isAuthCurrent, noteStatus, requestInit } from './api';

// EventSource cannot send the web account header or the native bearer token.
export function openEventStream(onChange: () => void): () => void {
  let closed = false;
  let controller: AbortController | null = null;
  let timer: number | undefined;

  const hasCredential = () => {
    const auth = captureAuth();
    return auth.native ? Boolean(auth.token) : auth.webAccountId !== null;
  };

  const scheduleReconnect = () => {
    if (!closed && hasCredential()) timer = window.setTimeout(() => void connect(), 5000);
  };

  const connect = async () => {
    if (closed || !hasCredential()) return;
    const auth = captureAuth();
    controller = new AbortController();
    try {
      const res = await fetch(eventsUrl(), requestInit({
        headers: { Accept: 'text/event-stream' },
        signal: controller.signal,
      }, auth));
      if (!res.ok) {
        noteStatus(res.status, auth);
        if (res.status === 401) {
          scheduleReconnect();
          return;
        }
        throw new Error(`events ${res.status}`);
      }
      if (!res.body) throw new Error('events response has no body');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (!closed) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let split = buffer.indexOf('\n\n');
        while (split >= 0) {
          const frame = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          if (frame.includes('tasks_changed') && isAuthCurrent(auth)) onChange();
          split = buffer.indexOf('\n\n');
        }
      }
    } catch {
      /* dropped stream — reconnect below */
    }
    scheduleReconnect();
  };

  void connect();

  return () => {
    closed = true;
    controller?.abort();
    if (timer) window.clearTimeout(timer);
  };
}
