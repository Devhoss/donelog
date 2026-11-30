import { authHeaders, eventsUrl } from './api';
import { isNative } from './native';

// EventSource cannot send an Authorization header, so the native app streams
// /events with fetch and reads the SSE frames itself. The web app keeps
// EventSource and its cookie. Returns a stop function either way.
export function openEventStream(onChange: () => void): () => void {
  if (!isNative()) {
    const es = new EventSource(eventsUrl(), { withCredentials: true });
    const onMessage = () => onChange();
    es.addEventListener('tasks_changed', onMessage);
    es.onmessage = onMessage;
    return () => es.close();
  }

  let closed = false;
  let controller: AbortController | null = null;
  let timer: number | undefined;

  const connect = async () => {
    if (closed) return;
    controller = new AbortController();
    try {
      const res = await fetch(eventsUrl(), {
        headers: { Accept: 'text/event-stream', ...authHeaders() },
        credentials: 'omit',
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error(`events ${res.status}`);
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
          if (frame.includes('tasks_changed')) onChange();
          split = buffer.indexOf('\n\n');
        }
      }
    } catch {
      /* dropped stream — reconnect below */
    }
    if (!closed) timer = window.setTimeout(() => void connect(), 5000);
  };

  void connect();

  return () => {
    closed = true;
    controller?.abort();
    if (timer) window.clearTimeout(timer);
  };
}
