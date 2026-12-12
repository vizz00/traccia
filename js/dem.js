// Rilievo Mapterhorn (terrarium, tessere 512 px in WebP, dentro archivi PMTiles):
// - zoom 0-12: tutto il mondo (archivio "planet");
// - zoom 13+: alta risoluzione (LiDAR, swissALTI3D in Svizzera) dove esiste, archivi "6-x-y".
import { PMTiles } from '../vendor/pmtiles.mjs';

const BASE = 'https://download.mapterhorn.com/';
export const DEM_TILE = 512;
export const DEM_ATTRIBUTION = '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a>';

const archives = new Map();
function archive(name) {
  if (!archives.has(name)) archives.set(name, new PMTiles(BASE + name + '.pmtiles'));
  return archives.get(name);
}

export function archiveName(z, x, y) {
  return z <= 12 ? 'planet' : `6-${x >> (z - 6)}-${y >> (z - 6)}`;
}

// Chiave delle tessere di rilievo salvate nelle zone offline (offline.js).
export const demKey = (z, x, y) => `https://dem.traccia.local/${z}/${x}/${y}`;

// ArrayBuffer della tessera, oppure null se non c'è (fuori dalla zona ad alta risoluzione).
export async function demTile(z, x, y, signal, strict = false) {
  if (typeof caches !== 'undefined') {
    try {
      const hit = await caches.match(demKey(z, x, y));
      if (hit) return hit.headers.get('x-dem') === 'none' ? null : await hit.arrayBuffer();
    } catch { /* niente cache: si va in rete */ }
  }
  try {
    const r = await archive(archiveName(z, x, y)).getZxy(z, x, y, signal);
    return r?.data ?? null;
  } catch (err) {
    // archivio inesistente per quella zona (404/403) = niente alta risoluzione; altri errori (rete) no.
    if (z > 12 && !signal?.aborted && (!strict || /\b(404|403)\b/.test(String(err?.message)))) return null;
    throw err;
  }
}
