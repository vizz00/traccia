// Calcolo delle pendenze da una tessera di rilievo "terrarium" (256×256).
// Funzioni pure: le usa slope-worker.js e i test.

const EARTH_CIRC = 40075016.686;

// Quota in metri dal colore di un pixel terrarium.
export function terrariumHeight(r, g, b) {
  return r * 256 + g + b / 256 - 32768;
}

// Latitudine (gradi) di una riga di pixel nella tessera z/y.
export function pixelLat(z, y, row, size = 256) {
  const n = Math.PI - (2 * Math.PI * (y + (row + 0.5) / size)) / 2 ** z;
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}

// Metri per pixel a quella latitudine.
export function metersPerPixel(z, lat, size = 256) {
  return (EARTH_CIRC * Math.cos((lat * Math.PI) / 180)) / (size * 2 ** z);
}

// Colori: stessa scala di swisstopo / HORSPISTE.
export const SLOPE_CLASSES = [
  { min: 45, rgba: [166, 76, 166, 235] }, // viola
  { min: 40, rgba: [227, 6, 19, 225] }, // rosso
  { min: 35, rgba: [243, 146, 0, 215] }, // arancio
  { min: 30, rgba: [245, 228, 0, 200] }, // giallo
];

export function slopeColor(deg) {
  for (const c of SLOPE_CLASSES) if (deg >= c.min) return c.rgba;
  return null;
}

// Quote (Float32Array) dai pixel terrarium.
export function heightsFromRgba(rgba, size) {
  const h = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) h[i] = terrariumHeight(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
  return h;
}

// Lettura di una griglia di quote anche appena fuori dal bordo: lì si prosegue la pendenza del bordo
// (riflessione: 2·bordo − punto simmetrico). Ripetere l'ultimo pixel dimezzerebbe la pendenza sul bordo
// e lascerebbe righe "meno ripide" tra una tessera e l'altra.
function heightReader(h, size) {
  const last = size - 1;
  const inRow = (r, x) => {
    if (x < 0) return 2 * h[r] - h[r + Math.min(last, -x)];
    if (x > last) return 2 * h[r + last] - h[r + Math.max(0, 2 * last - x)];
    return h[r + x];
  };
  return (x, y) => {
    if (y < 0) return 2 * inRow(0, x) - inRow(Math.min(last, -y) * size, x);
    if (y > last) return 2 * inRow(last * size, x) - inRow(Math.max(0, 2 * last - y) * size, x);
    return inRow(y * size, x);
  };
}

// Sfocatura leggera (gaussiana, sigma in pixel) delle quote: a 1,6 m il rilievo ha sassi e rumore
// che riempirebbero la mappa di puntini.
export function smoothHeights(h, size, sigma) {
  const R = Math.ceil(sigma * 3);
  const k = Array.from({ length: 2 * R + 1 }, (_, i) => Math.exp(-((i - R) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((a, v) => a + v, 0);
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const pass = (src, dx, dy) => {
    const at = heightReader(src, size);
    const out = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const c = dx ? x : y, i = y * size + x;
        let v = 0;
        if (c >= R && c < size - R) {
          const step = dx + dy * size;
          for (let j = -R; j <= R; j++) v += k[j + R] * src[i + j * step];
        } else {
          for (let j = -R; j <= R; j++) v += k[j + R] * at(x + j * dx, y + j * dy);
        }
        out[i] = v;
      }
    }
    return out;
  };
  return pass(pass(h, 1, 0), 0, 1);
}

// Ritaglia un pezzo quadrato (sx, sy, lato n) di una griglia di quote e lo ingrandisce a "size"
// con interpolazione bilineare (si interpolano le quote, non i colori).
export function upsampleHeights(h, srcSize, sx, sy, n, size) {
  const out = new Float32Array(size * size);
  const at = heightReader(h, srcSize);
  for (let row = 0; row < size; row++) {
    const fy = sy + ((row + 0.5) * n) / size - 0.5;
    const y0 = Math.floor(fy), ty = fy - y0;
    for (let col = 0; col < size; col++) {
      const fx = sx + ((col + 0.5) * n) / size - 0.5;
      const x0 = Math.floor(fx), tx = fx - x0;
      const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx;
      const bot = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
      out[row * size + col] = top * (1 - ty) + bot * ty;
    }
  }
  return out;
}

// Quote → immagine colorata delle pendenze (Uint8ClampedArray RGBA).
// Metodo di Horn sui 3×3 vicini; ai bordi si prosegue la pendenza (heightReader).
export function slopeFromHeights(h, size, z, y) {
  const out = new Uint8ClampedArray(size * size * 4);
  const at = heightReader(h, size);
  for (let row = 0; row < size; row++) {
    const cell = metersPerPixel(z, pixelLat(z, y, row, size), size);
    for (let col = 0; col < size; col++) {
      const a = at(col - 1, row - 1), b = at(col, row - 1), c = at(col + 1, row - 1);
      const d = at(col - 1, row), f = at(col + 1, row);
      const g = at(col - 1, row + 1), hh = at(col, row + 1), k = at(col + 1, row + 1);
      const dzdx = (c + 2 * f + k - (a + 2 * d + g)) / (8 * cell);
      const dzdy = (g + 2 * hh + k - (a + 2 * b + c)) / (8 * cell);
      const deg = (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI;
      const color = slopeColor(deg);
      if (color) out.set(color, (row * size + col) * 4);
    }
  }
  return out;
}

// Pendenze (Uint8ClampedArray RGBA) rimpicciolite di 2: ogni pixel prende il più ripido dei quattro,
// così da lontano i pendii ripidi non spariscono nella media. Scrive nel quadrante (qx, qy) di `out`.
export function shrinkSlope(rgba, size, out, qx, qy) {
  const half = size / 2;
  const rank = (i) => (rgba[i + 3] ? SLOPE_CLASSES.length - SLOPE_CLASSES.findIndex((c) => c.rgba[0] === rgba[i] && c.rgba[1] === rgba[i + 1]) : 0);
  for (let y = 0; y < half; y++) {
    for (let x = 0; x < half; x++) {
      const a = (y * 2 * size + x * 2) * 4, b = a + size * 4;
      let best = a, r = rank(a);
      for (const i of [a + 4, b, b + 4]) { const k = rank(i); if (k > r) { r = k; best = i; } }
      if (r) out.set(rgba.subarray(best, best + 4), ((qy * half + y) * size + qx * half + x) * 4);
    }
  }
}

export function slopeImage(rgba, size, z, y) {
  return slopeFromHeights(heightsFromRgba(rgba, size), size, z, y);
}

// Quota, pendenza e esposizione in un punto di una tessera (px, py = pixel con decimali).
// Pendenza col metodo di Horn; esposizione = direzione verso cui scende il pendio, gradi da nord in senso orario.
export function terrainAt(h, size, z, y, px, py) {
  const at = heightReader(h, size);
  const col = Math.min(size - 1, Math.max(0, Math.floor(px)));
  const row = Math.min(size - 1, Math.max(0, Math.floor(py)));
  const cell = metersPerPixel(z, pixelLat(z, y, row, size), size);
  const a = at(col - 1, row - 1), b = at(col, row - 1), c = at(col + 1, row - 1);
  const d = at(col - 1, row), f = at(col + 1, row);
  const g = at(col - 1, row + 1), hh = at(col, row + 1), k = at(col + 1, row + 1);
  const dzdx = (c + 2 * f + k - (a + 2 * d + g)) / (8 * cell); // verso est
  const dzdy = (g + 2 * hh + k - (a + 2 * b + c)) / (8 * cell); // verso sud
  const slope = (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI;
  const aspect = slope < 0.5 ? NaN : (((Math.atan2(-dzdx, dzdy) * 180) / Math.PI) + 360) % 360;
  // quota: interpolazione bilineare tra i quattro pixel intorno
  const fx = px - 0.5, fy = py - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  const ele = (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
  return { ele, slope, aspect };
}

// Coordinate geografiche → posizione (con decimali) nella griglia di tessere di zoom z.
export function lonLatToTile(lon, lat, z) {
  const n = 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: ((lon + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
}
