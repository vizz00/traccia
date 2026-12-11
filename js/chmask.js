// Ritaglia le tessere swisstopo sul confine svizzero (esatto, o allargato di 3 km), così non si vede
// più il rettangolo: dentro swisstopo, fuori la mappa OSM. Funzioni pure (testate).
import { CH_EXACT, CH_WIDE } from './ch-border.js';

export const RINGS = { exact: CH_EXACT, wide: CH_WIDE };
const CH_RING = CH_EXACT;

export function lonToTileX(lon, z) { return ((lon + 180) / 360) * 2 ** z; }
export function latToTileY(lat, z) {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z;
}

// Anello in coordinate pixel della tessera z/x/y.
export function ringInTile(z, x, y, size = 256, ring = CH_RING) {
  return ring.map(([lon, lat]) => [(lonToTileX(lon, z) - x) * size, (latToTileY(lat, z) - y) * size]);
}

function pointInRing(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Il segmento attraversa il quadrato [0,size]²? (basta che un estremo sia dentro o che tagli un lato)
function segHitsBox(a, b, size) {
  const inBox = ([px, py]) => px >= 0 && px <= size && py >= 0 && py <= size;
  if (inBox(a) || inBox(b)) return true;
  const edges = [[[0, 0], [size, 0]], [[size, 0], [size, size]], [[size, size], [0, size]], [[0, size], [0, 0]]];
  const cross = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return edges.some(([c, d]) => cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0);
}

// 'in' (tutta in Svizzera), 'out' (tutta fuori) o 'edge' (va ritagliata).
export function classifyTile(z, x, y, size = 256, ring = CH_RING) {
  const pts = ringInTile(z, x, y, size, ring);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [px, py] of pts) { minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); maxY = Math.max(maxY, py); }
  if (maxX < 0 || maxY < 0 || minX > size || minY > size) return 'out';
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) if (segHitsBox(pts[j], pts[i], size)) return 'edge';
  return pointInRing(size / 2, size / 2, pts) ? 'in' : 'out';
}
