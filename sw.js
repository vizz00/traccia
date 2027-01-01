// Service worker: rende l'app installabile e apribile anche senza rete,
// e tiene le tessere di mappa già viste per usarle offline.
// Quando cambi i file dell'app, aumenta il numero di VERSION.
const VERSION = 'v67';
const CACHE = `traccia-shell-${VERSION}`;
const TILE_CACHE = 'traccia-tiles-v1';
const FONT_CACHE = 'traccia-fonts-v1';
// Tessere tenute al massimo (poi si tolgono le più vecchie). ~20 kB l'una: circa 300 MB.
const MAX_TILES = 15000;

const SHELL = [
  './',
  'index.html',
  'css/style.css',
  'js/app.js',
  'js/layers.js',
  'js/snow.js',
  'js/slope.js',
  'js/slope-worker.js',
  'js/chmask.js',
  'js/ch-border.js',
  'js/osm-style.js',
  'js/dem.js',
  'js/gpx.js',
  'js/track.js',
  'js/gita.js',
  'js/routepick.js',
  'js/avalanche.js',
  'js/avalmap.js',
  'js/stations.js',
  'js/station-chart.js',
  'js/search.js',
  'js/wind.js',
  'js/weather.js',
  'js/point.js',
  'js/risk.js',
  'js/hazards.js',
  'js/draw.js',
  'js/route.js',
  'js/offline.js',
  'js/plan.js',
  'js/share.js',
  'js/saved.js',
  'js/archive.js',
  'js/archive-core.js',
  'js/archive-worker.js',
  'vendor/pmtiles.mjs',
  'vendor/maplibre-gl.mjs',
  'vendor/maplibre-gl-worker.mjs',
  'vendor/maplibre-gl.css',
  'vendor/maplibre-contour.min.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

const TILE_HOSTS = [
  'wmts.geo.admin.ch',
  'tiles.openfreemap.org',
  'server.arcgisonline.com',
  's3.amazonaws.com',
];
const SNOW_HOST = 'sh.dataspace.copernicus.eu';
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
const NET_WAIT_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('traccia-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

let trimming = false;
let added = 0;
async function trimTiles() {
  if (trimming) return;
  trimming = true;
  try {
    const cache = await caches.open(TILE_CACHE);
    const keys = await cache.keys();
    const extra = keys.length - MAX_TILES;
    for (let i = 0; i < extra; i++) await cache.delete(keys[i]);
  } finally { trimming = false; }
}

// Tessere: prima la copia salvata (cache normale o zone offline scaricate, che non si
// cancellano mai da sole), altrimenti la rete (e la si salva).
// cache: 'no-store' = download di una zona offline: lo salva offline.js nella cache della zona.
async function tile(request) {
  if (request.cache === 'no-store') return fetch(request);
  const hit = await caches.match(request, { ignoreVary: true });
  if (hit) return hit;
  const cache = await caches.open(TILE_CACHE);
  const res = await fetch(request);
  if (res.ok) {
    cache.put(request, res.clone());
    if (++added % 200 === 0) trimTiles();
  }
  return res;
}

// Neve dal satellite: la stessa tessera si completa nei giorni dopo, quindi vale la copia di oggi;
// quelle dei giorni prima servono solo senza rete.
async function snowTile(request) {
  if (request.cache === 'no-store') return fetch(request);
  const name = `traccia-snow-${new Date().toISOString().slice(0, 10)}`;
  const cache = await caches.open(name);
  const hit = await cache.match(request, { ignoreVary: true });
  if (hit) return hit;
  try {
    const res = await fetch(request);
    if (res.ok) {
      cache.put(request, res.clone());
      const old = (await caches.keys()).filter((k) => k.startsWith('traccia-snow-')).sort().slice(0, -3);
      for (const k of old) caches.delete(k);
    }
    return res;
  } catch (err) {
    const saved = await caches.match(request, { ignoreVary: true });
    if (saved) return saved;
    throw err;
  }
}

async function font(request) {
  const cache = await caches.open(FONT_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok || res.type === 'opaque') cache.put(request, res.clone());
  return res;
}

// File dell'app: la rete se risponde in fretta, altrimenti la copia salvata.
async function shell(request) {
  const cache = await caches.open(CACHE);
  const net = fetch(request).then((res) => {
    if (res.ok) cache.put(request, res.clone());
    return res;
  });
  const timeout = new Promise((resolve) => setTimeout(resolve, NET_WAIT_MS, null));
  try {
    const res = await Promise.race([net, timeout]);
    if (res) return res;
  } catch { /* offline */ }
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  return net;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range')) return; // rilievo PMTiles: pezzi di file, non si salvano qui
  const url = new URL(req.url);
  if (url.hostname === SNOW_HOST) event.respondWith(snowTile(req));
  else if (TILE_HOSTS.includes(url.hostname)) event.respondWith(tile(req));
  else if (FONT_HOSTS.includes(url.hostname)) event.respondWith(font(req));
  else if (url.origin === self.location.origin) event.respondWith(shell(req));
});
