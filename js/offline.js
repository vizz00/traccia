// Mappe offline: scarica una zona (mappa di base, rilievo per 3D/ombre/pendenze, livelli accesi)
// in una cache sua, che il service worker usa e non cancella mai da solo.
// La parte "piano" (quali tessere, quanto pesano) è pura e testata; il resto è l'interfaccia.
import { BASES, OVERLAYS, CH_BOUNDS, DEM_URL } from './layers.js';
import { OSM_SOURCE, GLYPHS } from './osm-style.js';
import { RINGS, classifyTile, lonToTileX, latToTileY } from './chmask.js';
import { demTile, demKey } from './dem.js';

export const ZONE_PREFIX = 'traccia-zone-';
const STORE = 'traccia-zones';
const MIN_Z = 6;
const MAX_TILES = 12000;
// peso medio stimato di una tessera (byte)
const AVG = { ch: 32000, chHi: 45000, sat: 30000, osm: 22000, terr: 60000, dem: 170000, ov: 6000, glyph: 60000 };
const FONTS = ['Noto Sans Regular', 'Noto Sans Italic', 'Noto Sans Bold'];
const RANGES = ['0-255', '256-511', '8192-8447'];

export function tileRange(bbox, z) {
  const [w, s, e, n] = bbox;
  const max = 2 ** z - 1;
  const cl = (v) => Math.min(max, Math.max(0, Math.floor(v)));
  return { x0: cl(lonToTileX(w, z)), x1: cl(lonToTileX(e, z)), y0: cl(latToTileY(n, z)), y1: cl(latToTileY(s, z)) };
}
function* tiles(bbox, z0, z1) {
  for (let z = z0; z <= z1; z++) {
    const r = tileRange(bbox, z);
    for (let x = r.x0; x <= r.x1; x++) for (let y = r.y0; y <= r.y1; y++) yield [z, x, y];
  }
}
const fill = (t, z, x, y) => t.replace('{z}', z).replace('{x}', x).replace('{y}', y);
const chUrlOf = (proto) => { // ch://layer.ext/ring/{z}/{x}/{y} -> url swisstopo
  const m = /^ch:\/\/([^/]+)\.(jpeg|png)\/(exact|wide)\//.exec(proto);
  return { tpl: `https://wmts.geo.admin.ch/1.0.0/${m[1]}/default/current/3857/{z}/{x}/{y}.${m[2]}`, ring: m[3] };
};
const touches = (bbox, b) => !(bbox[2] < b[0] || bbox[0] > b[2] || bbox[3] < b[1] || bbox[1] > b[3]);

// Piano di download: elenco di cose da scaricare + stima del peso.
// osmTiles: modello delle tessere OSM (dalla TileJSON), o null se non lo si conosce ancora.
export function planZone({ bbox, maxZ, baseId, overlaysOn = [], osmTiles = null }) {
  // conto grezzo prima (veloce): zona enorme = niente piano
  let raw = 0;
  for (let z = MIN_Z; z <= maxZ; z++) { const r = tileRange(bbox, z); raw += (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1); }
  if (raw > MAX_TILES * 2) return { items: [], bytes: raw * AVG.ch, tooBig: true, raw };
  const items = [];
  let bytes = 0;
  const add = (it, w) => { items.push(it); bytes += w; };
  const base = BASES.find((b) => b.id === baseId) || BASES[0];
  const outsideCH = (z, x, y) => classifyTile(z, x, y, 256, RINGS.exact) !== 'in';
  // mappa fuori dalla Svizzera
  if (base.world === 'osm') {
    for (const [z, x, y] of tiles(bbox, MIN_Z, Math.min(14, maxZ))) {
      if (!outsideCH(z, x, y)) continue;
      add({ url: fill(osmTiles || 'osm:{z}/{x}/{y}', z, x, y), osm: !osmTiles }, AVG.osm);
      if (z >= 8) add({ url: fill(DEM_URL, z, x, y) }, AVG.terr); // curve di livello
    }
    for (const f of FONTS) for (const r of RANGES) add({ url: GLYPHS.replace('{fontstack}', encodeURIComponent(f)).replace('{range}', r) }, AVG.glyph / 3);
  } else {
    for (const [z, x, y] of tiles(bbox, MIN_Z, Math.min(base.world.maxzoom, maxZ))) {
      if (outsideCH(z, x, y)) add({ url: fill(base.world.tiles[0], z, x, y) }, AVG.sat);
    }
  }
  // swisstopo
  if (touches(bbox, [CH_BOUNDS[0] - 0.25, CH_BOUNDS[1] - 0.2, CH_BOUNDS[2] + 0.25, CH_BOUNDS[3] + 0.2])) {
    for (const c of base.ch) {
      const { tpl, ring } = chUrlOf(c.tiles[0]);
      for (const [z, x, y] of tiles(bbox, Math.max(MIN_Z, c.minzoom ?? 0), Math.min(c.maxzoom, maxZ))) {
        if (classifyTile(z, x, y, 256, RINGS[ring]) === 'out') continue;
        add({ url: fill(tpl, z, x, y) }, z >= 16 ? AVG.chHi : AVG.ch);
      }
    }
    for (const o of OVERLAYS) {
      if (o.kind !== 'raster' || !overlaysOn.includes(o.id) || !touches(bbox, o.bounds || [-180, -90, 180, 90])) continue;
      for (const [z, x, y] of tiles(bbox, Math.max(MIN_Z, o.minzoom ?? 0), Math.min(o.maxzoom, maxZ))) add({ url: fill(o.tiles[0], z, x, y) }, AVG.ov);
    }
  }
  // rilievo Mapterhorn (tessere 512 px: servono fino a zoom 14) per 3D, ombre, pendenze, profilo
  for (const [z, x, y] of tiles(bbox, MIN_Z, 14)) add({ dem: [z, x, y] }, z >= 13 ? AVG.dem : AVG.dem * 0.6);
  return { items, bytes, tooBig: items.length > MAX_TILES };
}

export function mb(b) { return b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`; }

// ---------- Interfaccia ----------
export function initOffline({ map, settings, toast, runJob }) {
  const box = document.getElementById('offline-box');
  if (!box || !('caches' in window)) { if (box) box.hidden = true; return; }
  const est = box.querySelector('#off-est');
  const go = box.querySelector('#off-go');
  const goGita = box.querySelector('#off-gita');
  const bar = box.querySelector('#off-bar');
  const list = box.querySelector('#off-list');
  const detail = box.querySelector('#off-detail');
  let maxZ = 16;
  let busy = null;

  const load = () => { try { return JSON.parse(localStorage.getItem(STORE)) || []; } catch { return []; } };
  const save = (zones) => localStorage.setItem(STORE, JSON.stringify(zones));

  function viewBbox() {
    const b = map.getBounds();
    return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map((v) => +v.toFixed(5));
  }
  function gitaBbox() {
    const d = map.getSource('gita')?.serialize?.().data;
    const c = d?.geometry?.coordinates;
    if (!c?.length) return null;
    let w = 180, s = 90, e = -180, n = -90;
    for (const [lo, la] of c) { w = Math.min(w, lo); e = Math.max(e, lo); s = Math.min(s, la); n = Math.max(n, la); }
    const pad = 0.02; // ~1.5-2 km attorno alla traccia
    return [w - pad, s - pad * 0.7, e + pad, n + pad * 0.7];
  }
  const overlaysOn = () => OVERLAYS.filter((o) => settings.overlays[o.id]?.on).map((o) => o.id);
  const plan = (bbox) => planZone({ bbox, maxZ, baseId: settings.base, overlaysOn: overlaysOn() });

  function refresh() {
    if (box.closest('[hidden]') || busy) return;
    const p = plan(viewBbox());
    const baseName = BASES.find((b) => b.id === settings.base)?.title;
    est.textContent = p.tooBig
      ? `Zona visibile troppo grande (${p.items.length} tessere): avvicinati o scegli meno dettaglio.`
      : `Zona visibile: circa ${mb(p.bytes)} (${baseName}, rilievo e pendenze${overlaysOn().length ? ', livelli accesi' : ''}).`;
    go.disabled = p.tooBig;
    goGita.hidden = !gitaBbox();
  }

  function renderList() {
    const zones = load();
    list.innerHTML = '';
    for (const zn of zones) {
      const li = document.createElement('li');
      li.className = 'off-zone';
      const d = new Date(zn.date);
      li.innerHTML = `<button type="button" class="off-name"></button><span class="off-meta"></span><button type="button" class="chip off-fix" hidden>Completa</button><button type="button" class="chip off-del">Elimina</button>`;
      li.querySelector('.off-name').textContent = zn.name;
      li.querySelector('.off-meta').textContent = `${mb(zn.bytes)} · ${d.toLocaleDateString('it-CH')}${zn.probe ? ` · ${zn.probe}` : ''}${zn.done && zn.total ? ' · completa ✓' : zn.done ? ' · da verificare' : ` · INCOMPLETA${zn.missing ? ` (mancano ${zn.missing}/${zn.total})` : ''}${zn.lastErr ? ` · ${zn.lastErr}` : ''}`}`;
      const fix = li.querySelector('.off-fix');
      fix.hidden = !!(zn.done && zn.total);
      fix.addEventListener('click', () => run(zn, true));
      li.querySelector('.off-name').addEventListener('click', () => map.fitBounds([[zn.bbox[0], zn.bbox[1]], [zn.bbox[2], zn.bbox[3]]], { padding: 20, duration: 800 }));
      li.querySelector('.off-del').addEventListener('click', async () => {
        await caches.delete(ZONE_PREFIX + zn.id);
        save(load().filter((z) => z.id !== zn.id));
        renderList(); refresh();
      });
      list.append(li);
    }
    showUsage();
  }
  async function showUsage() {
    const u = box.querySelector('#off-usage');
    try {
      const { usage, quota } = await navigator.storage.estimate();
      u.textContent = `Spazio usato dall'app: ${mb(usage)} su ${mb(quota)} disponibili.`;
    } catch { u.textContent = ''; }
  }

  async function osmTemplate() {
    const res = await fetch(OSM_SOURCE.url);
    const tj = await res.clone().json();
    return { tpl: tj.tiles[0], res };
  }

  const keyOf = (it) => (it.dem ? demKey(...it.dem) : it.url);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Scarica gli elementi nella cache della zona. Ritorna { bytes, lastErr }.
  async function fetchAll(cache, items, label) {
    let i = 0, bytes = 0;
    let lastErr = '';
    const one = async (it) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          if (it.dem) {
            const buf = await demTile(it.dem[0], it.dem[1], it.dem[2], undefined, true);
            await cache.put(demKey(...it.dem), new Response(buf ?? '', { headers: buf ? {} : { 'x-dem': 'none' } }));
            bytes += buf?.byteLength ?? 0;
          } else {
            const res = await fetch(it.url, { cache: 'no-store' });
            if (res.status === 404 || res.status === 204) { // niente dati lì: lo si segna, così non si richiede
              await cache.put(it.url, new Response('', { headers: { 'x-empty': '1' } }));
              return true;
            }
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const blob = await res.blob();
            if (!blob.size) throw new Error('vuota');
            await cache.put(it.url, new Response(blob, { headers: { 'content-type': res.headers.get('content-type') || '' } }));
            bytes += blob.size;
          }
          return true;
        } catch (err) {
          lastErr = err?.name === 'QuotaExceededError' ? 'spazio pieno' : String(err?.message || err);
          if (err?.name === 'QuotaExceededError') { busy.stop = true; return false; }
          await sleep(500 * 2 ** attempt);
        }
      }
      return false;
    };
    const worker = async () => {
      while (!busy.stop && i < items.length) {
        await one(items[i++]);
        bar.value++;
        est.textContent = `${label} ${bar.value}/${bar.max} · ${mb(bytes)}`;
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    return { bytes, lastErr };
  }

  // Quali elementi del piano non sono davvero nella cache della zona?
  async function missingIn(cache, items) {
    const out = [];
    for (const it of items) if (!(await cache.match(keyOf(it)))) out.push(it);
    return out;
  }

  // Prova di lettura dal worker (lo stesso percorso che usa la mappa per le tessere swisstopo).
  async function probeZone(items) {
    const urls = items.filter((it) => it.url).map((it) => it.url);
    if (!urls.length || !runJob) return '';
    const pick = urls.filter((_, i) => i % Math.ceil(urls.length / 40) === 0).slice(0, 40);
    try {
      const { data } = await runJob({ type: 'probe', urls: pick });
      const ok = new Uint8Array(data).reduce((a, v) => a + v, 0);
      return ok === pick.length ? `lettura OK ${ok}/${pick.length}` : `LETTURA DAL WORKER KO ${ok}/${pick.length}`;
    } catch (err) { return `prova lettura fallita: ${err?.message || err}`; }
  }

  // Scarica (o completa) una zona: scarica, poi controlla davvero cosa manca e riprova (fino a 3 giri).
  async function run(zone, resume) {
    if (busy) return;
    if (!navigator.onLine) return toast('Serve la rete per scaricare.');
    try { await navigator.storage?.persist?.(); } catch { /* pazienza */ }
    const cache = await caches.open(ZONE_PREFIX + zone.id);
    let osm = null;
    if ((BASES.find((b) => b.id === zone.base) || BASES[0]).world === 'osm') {
      try { osm = await osmTemplate(); await cache.put(OSM_SOURCE.url, osm.res); } catch { toast('Mappa OSM non raggiungibile: scarico il resto.'); }
    }
    const plan0 = planZone({ bbox: zone.bbox, maxZ: zone.maxZ, baseId: zone.base, overlaysOn: zone.overlays || [], osmTiles: osm?.tpl });
    const items = plan0.items.filter((it) => !it.osm);
    busy = { stop: false };
    go.disabled = true; goGita.disabled = true;
    bar.hidden = false;
    let todo = resume ? await missingIn(cache, items) : items;
    let lastErr = '';
    for (let round = 1; round <= 3 && todo.length && !busy.stop; round++) {
      bar.max = todo.length; bar.value = 0;
      const r = await fetchAll(cache, todo, round === 1 ? 'Scarico…' : `Ricontrollo (giro ${round})…`);
      lastErr = r.lastErr || lastErr;
      todo = await missingIn(cache, todo);
      if (todo.length) await sleep(1500);
    }
    zone.missing = todo.length;
    zone.total = items.length;
    zone.probe = await probeZone(items);
    zone.lastErr = todo.length ? lastErr : '';
    zone.done = !busy.stop && !todo.length;
    try { zone.bytes = (await navigator.storage.estimate()).usage ?? zone.bytes; } catch { /* pazienza */ }
    save(load().map((z) => (z.id === zone.id ? zone : z)));
    busy = null; bar.hidden = true; go.disabled = false; goGita.disabled = false;
    toast(zone.done ? `Zona completa e verificata: ${items.length} tessere. Ora funziona anche senza rete.` : `Zona INCOMPLETA: mancano ${todo.length} tessere su ${items.length}${lastErr ? ` (${lastErr})` : ''}. Premi "Completa" con rete buona.`);
    renderList(); refresh();
  }

  async function download(bbox, name) {
    if (busy) return;
    const zone = { id: Date.now().toString(36), name, bbox, maxZ, base: settings.base, overlays: overlaysOn(), bytes: 0, date: Date.now(), done: false, missing: 0, total: 0 };
    save([...load(), zone]);
    renderList();
    await run(zone, false);
  }

  for (const b of detail.querySelectorAll('button')) {
    b.addEventListener('click', () => {
      maxZ = +b.dataset.z;
      for (const o of detail.querySelectorAll('button')) o.setAttribute('aria-pressed', String(o === b));
      refresh();
    });
  }
  const stamp = () => new Date().toLocaleDateString('it-CH', { day: 'numeric', month: 'short' });
  go.addEventListener('click', () => download(viewBbox(), `Zona del ${stamp()}`));
  goGita.addEventListener('click', () => {
    const bb = gitaBbox();
    if (!bb) return;
    const p = plan(bb);
    if (p.tooBig) return toast('La gita è troppo estesa per questo dettaglio: scegli meno dettaglio.');
    const title = document.querySelector('#gita-body h2')?.textContent?.trim();
    download(bb, title ? `Gita: ${title}` : `Gita del ${stamp()}`);
  });
  map.on('moveend', refresh);
  new MutationObserver(refresh).observe(document.getElementById('layers-panel'), { attributes: true, attributeFilter: ['hidden'] });
  renderList();
  refresh();
  return { refresh };
}
