// Lavora in sottofondo sulle tessere:
// - 'slope': scarica il rilievo e lo trasforma in pendenze colorate;
// - 'ch': scarica la tessera swisstopo e la ritaglia sul confine svizzero.
import { heightsFromRgba, upsampleHeights, slopeFromHeights, smoothHeights, shrinkSlope, terrainAt, lonLatToTile } from './slope.js';
import { riskAt, makeHeightAt, RISK_STRIDE } from './risk.js';
import { demTile } from './dem.js';
import { findPath, steepMeters, simplify, gridSpec, cellToLonLat, lonLatToCell } from './route.js';
import { classifyTile, ringInTile, RINGS } from './chmask.js';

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

// Tessere: prima la cache (zone offline e tessere viste), poi la rete. Si legge la Cache API direttamente
// e non ci si affida al service worker: su iPhone le richieste di questo worker potrebbero non passarne.
let putCount = 0;
async function cfetch(url) {
  const hit = await caches.match(url, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(url);
  if (res.ok) {
    const copy = res.clone(); // subito: dopo, il corpo è già stato letto
    caches.open('traccia-tiles-v1').then((c) => c.put(url, copy)).catch(() => {});
    if (++putCount % 300 === 0) trimTileCache();
  }
  return res;
}
async function trimTileCache() {
  try {
    const c = await caches.open('traccia-tiles-v1');
    const keys = await c.keys();
    for (let i = 0; i < keys.length - 15000; i++) await c.delete(keys[i]);
  } catch { /* pazienza */ }
}

// Prova di lettura: per ogni indirizzo dice se la cache lo contiene (visto da questo worker).
async function probe({ urls }) {
  const out = new Uint8Array(urls.length);
  for (let i = 0; i < urls.length; i++) out[i] = (await caches.match(urls[i], { ignoreVary: true })) ? 1 : 0;
  return out.buffer;
}

async function loadBitmap(url) {
  const res = await cfetch(url);
  if (res.status === 404 || res.status === 204) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  if (!blob.size) return null;
  return createImageBitmap(blob, RAW);
}

async function heightsOf(buf) {
  const bmp = await createImageBitmap(new Blob([buf], { type: 'image/webp' }), RAW);
  const size = bmp.width;
  const ctx = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  return { h: heightsFromRgba(ctx.getImageData(0, 0, size, size).data, size), size };
}

// Quote → PNG terrarium (per il 3D quando manca l'alta risoluzione).
async function encodeTerrarium(h, size) {
  const px = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, h[i] + 32768);
    px[i * 4] = Math.floor(v / 256);
    px[i * 4 + 1] = Math.floor(v) % 256;
    px[i * 4 + 2] = Math.floor((v - Math.floor(v)) * 256);
    px[i * 4 + 3] = 255;
  }
  const canvas = new OffscreenCanvas(size, size);
  canvas.getContext('2d').putImageData(new ImageData(px, size, size), 0, 0);
  return (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
}

// Quote della tessera z/x/y: alta risoluzione se c'è, altrimenti il livello migliore sotto, ingrandito
// (a zoom 15 di solito lo zoom 14; dove non c'è LiDAR lo zoom 12, che copre tutto il mondo).
// raw: la tessera originale (se esiste), per non ricodificarla.
// Se l'alta risoluzione c'è ma la rete non risponde e resta solo un rilievo che smussa i pendii
// (sotto lo zoom 14, ~3 m): allora info.coarse = true, e l'app lo dice.
const FINE_Z = 14;
async function heightsFor(z, x, y, info = {}) {
  let failed = false;
  for (let lz = z; lz >= Math.min(z, 12); lz--) {
    const dz = z - lz;
    let buf = null;
    try { buf = await demTile(lz, x >> dz, y >> dz); } catch (err) {
      if (lz <= 12) throw err;
      failed = true;
    }
    if (!buf) continue;
    if (failed && lz < Math.min(z, FINE_Z)) info.coarse = true;
    const t = await heightsOf(buf);
    if (!dz) return { raw: buf, ...t };
    const n = t.size / 2 ** dz;
    return { size: t.size, h: upsampleHeights(t.h, t.size, (x % 2 ** dz) * n, (y % 2 ** dz) * n, n, t.size) };
  }
  return null;
}

async function dem({ z, x, y }, info) {
  if (z <= 12) {
    const buf = await demTile(z, x, y);
    if (!buf) throw new Error('rilievo mancante');
    return buf;
  }
  const t = await heightsFor(z, x, y, info);
  if (!t) throw new Error('rilievo mancante');
  return t.raw ?? encodeTerrarium(t.h, t.size);
}

// Pendenze della tessera z/x/y: dal rilievo migliore che c'è (vedi heightsFor).
// A zoom 15 (~1,6 m) si sfoca appena, circa 2 m, per togliere sassi e rumore.
// A zoom 11-12 il rilievo è già mediato e nasconderebbe parte dei pendii ripidi: si calcola
// un livello più in dettaglio e si tiene il valore più ripido.
const SMOOTH_15 = 1.2; // pixel
async function slope({ z, x, y }, info) {
  let px = null, size = 512;
  if (z <= 12) {
    const kids = await Promise.all([0, 1, 2, 3].map((k) => heightsFor(z + 1, x * 2 + (k & 1), y * 2 + (k >> 1), info)));
    if (kids.every((t) => !t)) return empty();
    size = kids.find(Boolean).size;
    px = new Uint8ClampedArray(size * size * 4);
    kids.forEach((t, k) => { if (t) shrinkSlope(slopeFromHeights(t.h, size, z + 1, y * 2 + (k >> 1)), size, px, k & 1, k >> 1); });
  } else {
    const t = await heightsFor(z, x, y, info);
    if (!t) return empty();
    size = t.size;
    px = slopeFromHeights(z > FINE_Z && t.raw ? smoothHeights(t.h, size, SMOOTH_15) : t.h, size, z, y);
  }
  const canvas = new OffscreenCanvas(size, size);
  canvas.getContext('2d').putImageData(new ImageData(px, size, size), 0, 0);
  return (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
}

// Quota, pendenza e esposizione per una lista di punti [lon, lat, lon, lat, ...].
// Ritorna Float32Array(3n) = [quota, pendenza, esposizione] per punto (NaN se manca il rilievo).
async function sample({ z, pts }, info) {
  const n = pts.length / 2;
  const out = new Float32Array(n * 3).fill(NaN);
  const groups = new Map();
  for (let i = 0; i < n; i++) {
    const t = lonLatToTile(pts[i * 2], pts[i * 2 + 1], z);
    const tx = Math.floor(t.x), ty = Math.floor(t.y), key = `${tx}/${ty}`;
    if (!groups.has(key)) groups.set(key, { tx, ty, items: [] });
    groups.get(key).items.push({ i, fx: t.x - tx, fy: t.y - ty });
  }
  const list = [...groups.values()];
  for (let k = 0; k < list.length; k += 6) {
    await Promise.all(list.slice(k, k + 6).map(async (g) => {
      const t = await heightsFor(z, g.tx, g.ty, info);
      if (!t) return;
      for (const it of g.items) {
        const r = terrainAt(t.h, t.size, z, g.ty, it.fx * t.size, it.fy * t.size);
        out[it.i * 3] = r.ele; out[it.i * 3 + 1] = r.slope; out[it.i * 3 + 2] = r.aspect;
      }
    }));
  }
  return out.buffer;
}

// Terreno attorno a ogni punto (vedi risk.js). pts = [lon, lat, ...]; ritorna Float32Array(n * RISK_STRIDE).
async function risk({ z, pts }, info) {
  const n = pts.length / 2;
  const keys = new Map();
  for (let i = 0; i < n; i++) {
    const lon = pts[i * 2], lat = pts[i * 2 + 1];
    const dx = 280 / (111320 * Math.cos((lat * Math.PI) / 180)), dy = 280 / 110574;
    const a = lonLatToTile(lon - dx, lat + dy, z), b = lonLatToTile(lon + dx, lat - dy, z);
    for (let tx = Math.floor(a.x); tx <= Math.floor(b.x); tx++) for (let ty = Math.floor(a.y); ty <= Math.floor(b.y); ty++) keys.set(`${tx}/${ty}`, [tx, ty]);
  }
  const cache = new Map();
  const list = [...keys.values()];
  for (let k = 0; k < list.length; k += 6) {
    await Promise.all(list.slice(k, k + 6).map(async ([tx, ty]) => { cache.set(`${tx}/${ty}`, await heightsFor(z, tx, ty, info)); }));
  }
  const heightAt = makeHeightAt(z, (tx, ty) => cache.get(`${tx}/${ty}`) || null, lonLatToTile);
  const out = new Float32Array(n * RISK_STRIDE).fill(NaN);
  for (let i = 0; i < n; i++) out.set(riskAt(heightAt, pts[i * 2], pts[i * 2 + 1]), i * RISK_STRIDE);
  return out.buffer;
}

// Percorso a minor sforzo da a a b ([lon, lat]), per il disegno assistito.
// Ritorna Float32Array [metri su pendii oltre la soglia, lon, lat, lon, lat, ...].
async function gridFor(a, b, info) {
  const spec = gridSpec(a, b);
  let z = 14, keys = [];
  for (; z >= 12; z--) {
    const t0 = lonLatToTile(spec.west, spec.north, z), t1 = lonLatToTile(spec.east, spec.south, z);
    keys = [];
    for (let tx = Math.floor(t0.x); tx <= Math.floor(t1.x); tx++) for (let ty = Math.floor(t0.y); ty <= Math.floor(t1.y); ty++) keys.push([tx, ty]);
    if (keys.length <= 36) break;
  }
  if (keys.length > 36) throw new Error('tratto troppo lungo');
  const cache = new Map();
  for (let k = 0; k < keys.length; k += 6) {
    await Promise.all(keys.slice(k, k + 6).map(async ([tx, ty]) => { cache.set(`${tx}/${ty}`, await heightsFor(z, tx, ty, info)); }));
  }
  const heightAt = makeHeightAt(z, (tx, ty) => cache.get(`${tx}/${ty}`) || null, lonLatToTile);
  const h = new Float32Array(spec.nx * spec.ny);
  for (let r = 0; r < spec.ny; r++) for (let c = 0; c < spec.nx; c++) { const [lon, lat] = cellToLonLat(spec, c, r); h[r * spec.nx + c] = heightAt(lon, lat); }
  return { spec, grid: { h, nx: spec.nx, ny: spec.ny, cellX: spec.cellX, cellY: spec.cellY } };
}

async function route({ a, b, maxDeg }, info) {
  const { spec, grid } = await gridFor(a, b, info);
  const path = findPath(grid, lonLatToCell(spec, a[0], a[1]), lonLatToCell(spec, b[0], b[1]), { maxDeg });
  if (!path) throw new Error('nessun percorso');
  const over = steepMeters(grid, path, maxDeg);
  const ll = path.map(([c, r]) => cellToLonLat(spec, c, r));
  const simple = simplify(ll, (spec.cellX * 0.8) / 111320);
  simple[0] = a; simple[simple.length - 1] = b;
  const out = new Float32Array(1 + simple.length * 2);
  out[0] = over;
  simple.forEach((p, i) => { out[1 + i * 2] = p[0]; out[2 + i * 2] = p[1]; });
  return out.buffer;
}

// Carte swisstopo oltre confine: dove la carta non ha dati è tutta bianca. Si rende trasparente
// ogni quadratino di BLOCK×BLOCK pixel completamente bianco, ma solo fuori dal confine svizzero
// (dentro, il bianco è carta vera).
const BLOCK = 16;
const WHITE = 245;
function clearEmptyBlocks(img, insideMask, size) {
  const d = img.data;
  for (let by = 0; by < size; by += BLOCK) {
    for (let bx = 0; bx < size; bx += BLOCK) {
      let blank = true;
      for (let y = by; y < by + BLOCK && blank; y++) {
        for (let x = bx; x < bx + BLOCK; x++) {
          const i = (y * size + x) * 4;
          if (d[i] < WHITE || d[i + 1] < WHITE || d[i + 2] < WHITE) { blank = false; break; }
        }
      }
      if (!blank) continue;
      for (let y = by; y < by + BLOCK; y++) {
        for (let x = bx; x < bx + BLOCK; x++) {
          const i = (y * size + x) * 4;
          if (!insideMask[i + 3]) d[i + 3] = 0;
        }
      }
    }
  }
}

function fillRing(ctx, z, x, y, size, ring) {
  ctx.beginPath();
  ringInTile(z, x, y, size, ring).forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
  ctx.closePath();
  ctx.fill();
}

// Senza rete e senza la tessera esatta: usa quella di zoom più basso già salvata (sfocata, ma c'è).
async function parentFallback(url) {
  const m = /^(.*\/)(\d+)\/(\d+)\/(\d+)\.(jpeg|png)$/.exec(url);
  if (!m) return null;
  const z = +m[2], x = +m[3], y = +m[4];
  for (let k = 1; k <= 5 && z - k >= 0; k++) {
    const hit = await caches.match(`${m[1]}${z - k}/${x >> k}/${y >> k}.${m[5]}`, { ignoreVary: true });
    if (!hit) continue;
    const buf = await hit.arrayBuffer();
    if (!buf.byteLength) continue;
    const bmp = await createImageBitmap(new Blob([buf]));
    const size = 256;
    const c = new OffscreenCanvas(size, size);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    const bs = bmp.width;
    ctx.drawImage(bmp, (x & (2 ** k - 1)) * (bs / 2 ** k), (y & (2 ** k - 1)) * (bs / 2 ** k), bs / 2 ** k, bs / 2 ** k, 0, 0, size, size);
    return (await c.convertToBlob({ type: 'image/png' })).arrayBuffer();
  }
  return null;
}

async function ch(job) {
  try {
    return await chTile(job);
  } catch (err) {
    const fb = await parentFallback(job.url).catch(() => null);
    if (fb) return fb;
    throw err;
  }
}

async function chTile({ url, z, x, y, ring }) {
  const area = RINGS[ring] || RINGS.exact;
  const kind = classifyTile(z, x, y, 256, area);
  if (kind === 'out') return empty();
  // tutta dentro la Svizzera vera: la tessera così com'è
  if (classifyTile(z, x, y, 256, RINGS.exact) === 'in') {
    const res = await cfetch(url);
    if (!res.ok) return empty();
    const buf = await res.arrayBuffer();
    return buf.byteLength ? buf : empty(); // vuota = "niente dati" salvato dalla zona offline
  }
  const bmp = await loadBitmap(url);
  if (!bmp) return empty();
  const size = bmp.width;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  // ritaglio sulla zona (confine esatto per foto e dettaglio, +15 km per le carte)
  ctx.globalCompositeOperation = 'destination-in';
  fillRing(ctx, z, x, y, size, area);
  ctx.globalCompositeOperation = 'source-over';
  if (ring === 'wide') {
    const m = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true });
    fillRing(m, z, x, y, size, RINGS.exact);
    const img = ctx.getImageData(0, 0, size, size);
    clearEmptyBlocks(img, m.getImageData(0, 0, size, size).data, size);
    ctx.putImageData(img, 0, 0);
  }
  return (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
}

self.onmessage = async (e) => {
  const { id, job } = e.data;
  const info = { coarse: false };
  try {
    const data = job.type === 'ch' ? await ch(job) : job.type === 'probe' ? await probe(job) : job.type === 'dem' ? await dem(job, info) : job.type === 'sample' ? await sample(job, info) : job.type === 'risk' ? await risk(job, info) : job.type === 'route' ? await route(job, info) : await slope(job, info);
    self.postMessage({ id, data, coarse: info.coarse }, [data]);
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
