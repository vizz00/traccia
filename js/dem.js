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

// Rilievo già visto: si tiene per rivederlo senza rete (al massimo MAX_SEEN tessere, circa 60 MB).
const SEEN_CACHE = 'traccia-dem-v1';
const MAX_SEEN = 400;
let kept = 0;
async function keep(key, data) {
  if (typeof caches === 'undefined') return;
  try {
    const c = await caches.open(SEEN_CACHE);
    await c.put(key, new Response(data.slice(0)));
    if (++kept % 40 !== 1) return;
    const keys = await c.keys();
    for (let i = 0; i < keys.length - MAX_SEEN; i++) await c.delete(keys[i]);
  } catch { /* spazio pieno: pazienza */ }
}

// ArrayBuffer della tessera, oppure null se non c'è (fuori dalla zona ad alta risoluzione).
// Se la rete manca lancia un errore: chi chiama deve sapere che il rilievo è incompleto.
// strict: download di una zona offline, che salva la tessera nella cache della zona.
export async function demTile(z, x, y, signal, strict = false) {
  if (typeof caches !== 'undefined') {
    try {
      const hit = await caches.match(demKey(z, x, y));
      if (hit) return hit.headers.get('x-dem') === 'none' ? null : await hit.arrayBuffer();
    } catch { /* niente cache: si va in rete */ }
  }
  const name = archiveName(z, x, y);
  try {
    const r = await archive(name).getZxy(z, x, y, signal);
    if (r?.data && !strict) keep(demKey(z, x, y), r.data);
    return r?.data ?? null;
  } catch (err) {
    // archivio inesistente per quella zona (404/403) = niente alta risoluzione.
    if (z > 12 && !signal?.aborted && /\b(404|403)\b/.test(String(err?.message))) return null;
    // Errore di rete: PMTiles ricorderebbe il fallimento fino al riavvio, quindi si butta l'archivio.
    archives.delete(name);
    throw err;
  }
}
