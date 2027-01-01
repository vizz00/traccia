// Legge il file dell'archivio a pezzi, in sottofondo: niente lascia il dispositivo.
import { routeReader } from './archive-core.js';

self.onmessage = async ({ data: file }) => {
  try {
    const routes = [];
    const push = routeReader((r) => routes.push(r));
    const reader = file.stream().getReader();
    const text = new TextDecoder();
    let read = 0, last = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      read += value.byteLength;
      push(text.decode(value, { stream: true }));
      if (read - last > 1e6) { last = read; self.postMessage({ progress: read / file.size, count: routes.length }); }
    }
    push(text.decode());
    self.postMessage({ routes });
  } catch (err) {
    self.postMessage({ error: String(err?.message || err) });
  }
};
