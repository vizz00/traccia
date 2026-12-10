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

// rgba: Uint8ClampedArray dei pixel DEM. Restituisce un nuovo Uint8ClampedArray colorato.
// Metodo di Horn sui 3×3 vicini; ai bordi si ripete l'ultimo pixel.
export function slopeImage(rgba, size, z, y) {
  const h = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) h[i] = terrariumHeight(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
  const out = new Uint8ClampedArray(size * size * 4);
  const at = (x, yy) => h[Math.min(size - 1, Math.max(0, yy)) * size + Math.min(size - 1, Math.max(0, x))];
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
