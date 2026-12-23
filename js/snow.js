// Neve dal satellite: prodotti Copernicus (CLMS) letti dal servizio Sentinel Hub di Copernicus Data Space.
//  - copertura nevosa FSC, Sentinel-2, 20 m (neve a terra, anche nel bosco)
//  - neve bagnata SWS, Sentinel-1 radar, 60 m (di notte e con le nuvole)
// Gli identificativi delle due "configurazioni" sono pubblici (non sono password); il servizio
// gratuito ha un tetto mensile di richieste.
export const SH_ID = { fsc: '13cba49c-56ea-4c07-97e2-2a478c098ac6', sws: '85443361-daf5-4bcb-bc87-c0cb3f8eb2bd' };
export const SH_LAYER = { fsc: '1_FSCOG', sws: 'wsm' };
export const SNOW_MAXZ = 13; // oltre, si ingrandisce
export const SAMPLE_Z = 12; // per la traccia: pixel di circa 40 m
export const SNOW_DAYS = 3; // il server prende, per ogni pixel, la foto più recente di questi giorni
export const SNOW_MIN_FRAC = 25; // da qui in su un pixel è neve
export const SNOW_HOST = 'sh.dataspace.copernicus.eu';

export const shUrl = (product, from, to, z, x, y) =>
  `https://${SNOW_HOST}/ogc/wmts/${SH_ID[product]}?REQUEST=GetTile&SERVICE=WMTS&VERSION=1.0.0&LAYER=${SH_LAYER[product]}&STYLE=default&TILEMATRIXSET=PopularWebMercator256&TILEMATRIX=${z}&TILEROW=${y}&TILECOL=${x}&FORMAT=image/png&TIME=${from}/${to}`;
// URL del protocollo snow:// (prodotto e data stanno dentro l'indirizzo)
export const snowTiles = (product, date) => `snow://${product}/${date}/{z}/{x}/{y}`;
export function parseSnowUrl(u) {
  const m = /^snow:\/\/(fsc|sws)\/(\d{4}-\d{2}-\d{2})\/(\d+)\/(\d+)\/(\d+)$/.exec(u);
  return m ? { product: m[1], date: m[2], z: +m[3], x: +m[4], y: +m[5] } : null;
}

export const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
export const shiftDay = (date, n) => isoDay(Date.parse(date + 'T00:00:00Z') + n * 864e5);

// Colori del servizio (legenda): nero→blu scuro = 0% neve, fino al bianco = 100%;
// grigio = nuvola o ombra; viola = acqua; trasparente = nessun dato.
// Ritorna: 0-100 = percentuale di neve, -1 = nuvola, -2 = acqua o nessun dato.
export function snowClass(r, g, b, a) {
  if (a < 128) return -2;
  if (Math.abs(r - g) < 6 && Math.abs(g - b) < 6 && r > 112 && r < 144) return -1;
  if (b - g > 70 && r > 80) return -2;
  return Math.max(0, Math.min(100, Math.round(((r + g + b) / 3 / 245) * 100)));
}

// Ricolora una tessera FSC: solo la neve, azzurro-bianco, più opaco dove ce n'è di più.
export function recolor(rgba) {
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const f = snowClass(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]);
    if (f < SNOW_MIN_FRAC) continue;
    out[i] = 130; out[i + 1] = 210; out[i + 2] = 255;
    out[i + 3] = Math.round(90 + 1.5 * f);
  }
  return out;
}

// Neve bagnata (radar): il servizio colora tutto (verde acqua = neve asciutta/assenza di neve, grigio = ombra radar).
// Qui resta solo la neve bagnata (magenta) e, molto leggera, l'ombra radar (dove il radar non vede).
export function recolorWet(rgba) {
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    if (rgba[i + 3] < 128) continue;
    if (r > 200 && b > 200 && g < 90) { out[i] = 255; out[i + 1] = 40; out[i + 2] = 220; out[i + 3] = 235; }
    else if (r < 70 && g < 70 && b < 70) { out[i] = 30; out[i + 1] = 30; out[i + 2] = 40; out[i + 3] = 70; }
  }
  return out;
}

export function lonLatToTilePx(lon, lat, z) {
  const n = 2 ** z;
  const fx = ((lon + 180) / 360) * n;
  const rad = (lat * Math.PI) / 180;
  const fy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
  const x = Math.floor(fx), y = Math.floor(fy);
  return { x, y, px: Math.min(255, Math.floor((fx - x) * 256)), py: Math.min(255, Math.floor((fy - y) * 256)) };
}

// Data più recente con foto sulle Alpi occidentali (la tessera di un solo giorno non è vuota).
// Oggi di solito non c'è ancora: il prodotto arriva con qualche giorno di ritardo.
export async function latestDate(fetchSize, now = Date.now()) {
  for (let n = 0; n < 12; n++) {
    const d = isoDay(now - n * 864e5);
    try {
      if ((await fetchSize(shUrl('fsc', d, d, 7, 66, 45))) > 2000) return d;
    } catch { /* prossima data */ }
  }
  return null;
}

// Neve su ogni punto della traccia. loadTile(date,z,x,y) -> RGBA 256x256 o null.
// Ritorna per punto: 0-100 neve, -1 nuvola, -2 acqua/nessun dato, NaN tessera mancante.
export async function sampleSnow(points, date, loadTile) {
  const cache = new Map();
  const out = new Array(points.length).fill(NaN);
  for (let i = 0; i < points.length; i++) {
    const t = lonLatToTilePx(points[i].lon, points[i].lat, SAMPLE_Z);
    const key = `${t.x}/${t.y}`;
    if (!cache.has(key)) cache.set(key, loadTile(date, SAMPLE_Z, t.x, t.y).catch(() => null));
    const px = await cache.get(key);
    if (!px) continue;
    const o = (t.py * 256 + t.px) * 4;
    out[i] = snowClass(px[o], px[o + 1], px[o + 2], px[o + 3]);
  }
  return out;
}

// Riassunto per la gita. frac: valore per punto; d: distanza (m); ele: quota (m).
// Parte del percorso che il satellite ha visto davvero (senza nuvole).
export const seenShare = (sum) => (sum.total ? sum.clear / sum.total : 0);
export function snowSummary(frac, d, ele) {
  let total = 0, snow = 0, bare = 0, cloud = 0, unknown = 0;
  const snowEle = [];
  for (let i = 0; i < frac.length - 1; i++) {
    const len = d[i + 1] - d[i];
    total += len;
    const f = frac[i];
    if (!Number.isFinite(f) || f === -2) unknown += len;
    else if (f === -1) cloud += len;
    else if (f >= SNOW_MIN_FRAC) { snow += len; if (Number.isFinite(ele[i])) snowEle.push(ele[i]); }
    else bare += len;
  }
  snowEle.sort((a, b) => a - b);
  const low = snowEle.length ? Math.round(snowEle[Math.floor(snowEle.length * 0.1)] / 50) * 50 : null;
  const clear = snow + bare;
  return { total, snow, bare, cloud, unknown, clear, pct: clear ? snow / clear : null, lowEle: low };
}

// ---- Parte che usa il browser (serve la rete: non si prova a mano) ----
export const snowState = { date: null, latest: null, listeners: [] };
export function setSnowDate(d) { snowState.date = d; snowState.listeners.forEach((f) => f(d)); }
const LATEST_KEY = 'traccia-snow-latest';
let latestP = null, latestOn = null;
// Cerca la data una volta al giorno. 'no-store': la prova non deve finire tra le tessere salvate,
// altrimenti un giorno ancora vuoto resterebbe "vuoto" per sempre.
export function ensureSnowDate() {
  const today = isoDay(Date.now());
  if (latestP && latestOn === today) return latestP;
  latestOn = today;
  latestP = latestDate(async (u) => { const r = await fetch(u, { cache: 'no-store' }); return r.ok ? (await r.blob()).size : 0; })
    .then((found) => {
      let d = found;
      try {
        if (d) localStorage.setItem(LATEST_KEY, d);
        else d = localStorage.getItem(LATEST_KEY); // senza rete: l'ultima data trovata
      } catch { /* ok */ }
      if (!found) latestOn = null; // si riprova alla prossima richiesta
      const follow = !snowState.date || snowState.date === snowState.latest; // non si tocca un giorno scelto a mano
      snowState.latest = d;
      if (d && follow && d !== snowState.date) setSnowDate(d);
      return snowState.date;
    });
  return latestP;
}

async function pixelsOf(blob) {
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  return g.getImageData(0, 0, bmp.width, bmp.height).data;
}
async function fetchPng(product, date, z, x, y) {
  const r = await fetch(shUrl(product, shiftDay(date, 1 - SNOW_DAYS), date, z, x, y));
  if (!r.ok) throw new Error(`neve ${r.status}`);
  return r.blob();
}
export async function snowPixels(date, z, x, y) {
  const bmp = await createImageBitmap(await fetchPng('fsc', date, z, x, y));
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  return g.getImageData(0, 0, bmp.width, bmp.height).data;
}
// Protocollo MapLibre: neve ricolorata (fsc) oppure neve bagnata com'è (sws).
export async function snowProtocol(params) {
  const p = parseSnowUrl(params.url);
  if (!p) throw new Error('snow url');
  const px = p.product === 'sws' ? await pixelsOf(await fetchPng('sws', p.date, p.z, p.x, p.y)) : await snowPixels(p.date, p.z, p.x, p.y);
  const c = new OffscreenCanvas(256, 256);
  c.getContext('2d').putImageData(new ImageData((p.product === 'sws' ? recolorWet : recolor)(px), 256, 256), 0, 0);
  return { data: await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer() };
}
