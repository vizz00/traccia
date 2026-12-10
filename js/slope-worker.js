// Lavora in sottofondo: scarica la tessera di rilievo e la trasforma in pendenze colorate (PNG).
import { slopeImage } from './slope.js';

self.onmessage = async (e) => {
  const { id, url, z, y } = e.data;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bmp = await createImageBitmap(await res.blob());
    const size = bmp.width;
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    const src = ctx.getImageData(0, 0, size, size);
    const out = new ImageData(slopeImage(src.data, size, z, y), size, size);
    ctx.clearRect(0, 0, size, size);
    ctx.putImageData(out, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    const data = await blob.arrayBuffer();
    self.postMessage({ id, data }, [data]);
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
