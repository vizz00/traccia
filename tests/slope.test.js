import { test } from 'node:test';
import assert from 'node:assert/strict';
import { terrariumHeight, metersPerPixel, slopeColor, slopeImage, pixelLat, upsampleHeights, slopeFromHeights, smoothHeights } from '../js/slope.js';

const encode = (h) => {
  const v = h + 32768;
  const r = Math.floor(v / 256), g = Math.floor(v - r * 256), b = Math.round((v - Math.floor(v)) * 256);
  return [r, g, b, 255];
};

test('quota terrarium', () => {
  assert.equal(terrariumHeight(128, 0, 0), 0);
  assert.equal(terrariumHeight(...encode(4478).slice(0, 3)), 4478);
});

test('metri per pixel', () => {
  assert.ok(Math.abs(metersPerPixel(0, 0) - 156543.03) < 0.1);
  assert.ok(metersPerPixel(14, 46) < metersPerPixel(14, 0));
});

test('colori pendenze', () => {
  assert.equal(slopeColor(25), null);
  assert.deepEqual(slopeColor(32).slice(0, 3), [245, 228, 0]);
  assert.deepEqual(slopeColor(37).slice(0, 3), [243, 146, 0]);
  assert.deepEqual(slopeColor(42).slice(0, 3), [227, 6, 19]);
  assert.deepEqual(slopeColor(50).slice(0, 3), [166, 76, 166]);
});

// Piano inclinato di un angolo noto: il centro della tessera deve avere quel colore.
function plane(deg, z, y, size = 16) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let row = 0; row < size; row++) {
    const cell = metersPerPixel(z, pixelLat(z, y, row, size), size);
    for (let col = 0; col < size; col++) {
      const h = 2000 + col * cell * Math.tan((deg * Math.PI) / 180);
      rgba.set(encode(h), (row * size + col) * 4);
    }
  }
  return rgba;
}

test('piano a 20° resta trasparente, 33° giallo, 43° rosso', () => {
  const z = 18, y = 92000, size = 16; // tessera piccola per il test: scala coerente con size
  const center = ((size / 2) * size + size / 2) * 4;
  assert.equal(slopeImage(plane(20, z, y), size, z, y)[center + 3], 0);
  assert.deepEqual([...slopeImage(plane(33, z, y), size, z, y).slice(center, center + 3)], [245, 228, 0]);
  assert.deepEqual([...slopeImage(plane(43, z, y), size, z, y).slice(center, center + 3)], [227, 6, 19]);
});

test('ingrandimento delle quote: un piano resta un piano', () => {
  const src = 8, h = new Float32Array(src * src);
  for (let y = 0; y < src; y++) for (let x = 0; x < src; x++) h[y * src + x] = 100 + 10 * x;
  const up = upsampleHeights(h, src, 2, 2, 4, 8); // pezzo 4×4 ingrandito a 8×8
  // al centro la pendenza in x è 10 m per pixel sorgente = 5 m per pixel nuovo
  assert.ok(Math.abs(up[4 * 8 + 4] - up[4 * 8 + 3] - 5) < 1e-4);
});

import { shrinkSlope, SLOPE_CLASSES as CLS } from '../js/slope.js';
test('pendenze rimpicciolite: vince il pixel più ripido', () => {
  const px = new Uint8ClampedArray(4 * 4 * 4);
  px.set(CLS[3].rgba, 0); // giallo in (0,0)
  px.set(CLS[1].rgba, (1 * 4 + 1) * 4); // rosso in (1,1)
  const out = new Uint8ClampedArray(4 * 4 * 4);
  shrinkSlope(px, 4, out, 1, 0);
  assert.deepEqual([...out.subarray(2 * 4, 2 * 4 + 4)], CLS[1].rgba);
  assert.equal(out[3 * 4 + 3], 0);
});

test('bordo della tessera: un pendio uniforme non perde pendenza (niente righe tra le tessere)', () => {
  const n = 32, z = 15, y = 11700;
  const cell = metersPerPixel(z, pixelLat(z, y, 16, n), n);
  const h = new Float32Array(n * n);
  const k = Math.tan((42 * Math.PI) / 180) * cell;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) h[r * n + c] = 3000 - (c + r) * k * Math.SQRT1_2;
  for (const g of [h, smoothHeights(h, n, 1.2)]) {
    const px = slopeFromHeights(g, n, z, y);
    for (let i = 0; i < n * n; i++) assert.deepEqual([...px.slice(i * 4, i * 4 + 3)], [227, 6, 19], `pixel ${i}`);
  }
});

test('smoothHeights: toglie un sasso isolato, lascia il pendio', () => {
  const n = 32;
  const h = new Float32Array(n * n).fill(100);
  h[16 * n + 16] = 103;
  const s = smoothHeights(h, n, 1.2);
  assert.ok(s[16 * n + 16] < 100.5);
  assert.ok(Math.abs(s[0] - 100) < 1e-3);
});
