// Lavora in sottofondo sulle tessere:
// - 'slope': scarica il rilievo e lo trasforma in pendenze colorate;
// - 'ch': scarica la tessera swisstopo e la ritaglia sul confine svizzero.
import { heightsFromRgba, upsampleHeights, slopeFromHeights } from './slope.js';
import { demTile } from './dem.js';
import { classifyTile, ringInTile } from './chmask.js';

let emptyPng = null;
async function empty() {
  if (!emptyPng) {
    const c = new OffscreenCanvas(1, 1);
    c.getContext('2d');
    emptyPng = await c.convertToBlob({ type: 'image/png' }).then((b) => b.arrayBuffer());
  }
  return emptyPng.slice(0);
}

// Importante: niente conversione di colore, altrimenti le quote codificate nei colori si rovinano
// (era il motivo delle pendenze tutte viola).
const RAW = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' };

async function loadBitmap(url) {
  const res = await fetch(url);
  if (res.status === 404 || res.status === 204) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return createImageBitmap(await res.blob(), RAW);
}

async function heightsOf(buf) {
  const bmp = await createImageBitmap(new Blob([buf], { type: 'image/webp' }), RAW);
  const size = bmp.width;
  const ctx = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  return { h: heightsFromRgba(ctx.getImageData(0, 0, size, size).data, size), size };
}

// Pendenze della tessera z/x/y: dal rilievo ad alta risoluzione se c'è, altrimenti
// dalla tessera di zoom 12 che la contiene, ingrandita.
async function slope({ z, x, y }) {
  let h, size;
  const buf = await demTile(z, x, y);
  if (buf) ({ h, size } = await heightsOf(buf));
  else {
    if (z <= 12) return empty();
    const dz = z - 12;
    const pbuf = await demTile(12, x >> dz, y >> dz);
    if (!pbuf) return empty();
    const p = await heightsOf(pbuf);
    const n = p.size / 2 ** dz;
    size = p.size;
    h = upsampleHeights(p.h, p.size, (x % 2 ** dz) * n, (y % 2 ** dz) * n, n, size);
  }
  const canvas = new OffscreenCanvas(size, size);
  canvas.getContext('2d').putImageData(new ImageData(slopeFromHeights(h, size, z, y), size, size), 0, 0);
  return (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
}

async function ch({ url, z, x, y }) {
  const kind = classifyTile(z, x, y);
  if (kind === 'out') return empty();
  if (kind === 'in') {
    const res = await fetch(url);
    if (!res.ok) return empty();
    return res.arrayBuffer();
  }
  const bmp = await loadBitmap(url);
  if (!bmp) return empty();
  const size = bmp.width;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.beginPath();
  ringInTile(z, x, y, size).forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
  ctx.closePath();
  ctx.fill();
  return (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
}

self.onmessage = async (e) => {
  const { id, job } = e.data;
  try {
    const data = job.type === 'ch' ? await ch(job) : await slope(job);
    self.postMessage({ id, data }, [data]);
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
