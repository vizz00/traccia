// Neve dal satellite: copertura nevosa giornaliera VIIRS (NASA GIBS, dati aperti, senza chiave).
// Pixel di circa 400 m: dice dove c'è neve in generale, non su un singolo pendio.
// Dove il satellite non vede neve il pixel è trasparente: terreno nudo oppure nuvole (non si distinguono).

export const SNOW_LAYER = 'VIIRS_NOAA20_NDSI_Snow_Cover';
export const SNOW_MAXZ = 8; // GIBS: GoogleMapsCompatible_Level8
export const SNOW_DAYS = 4; // la foto di un giorno ha buchi (nuvole, orbita): si riempiono con i 3 giorni prima
export const SNOW_MIN_FRAC = 30; // da qui in su un pixel conta come "neve"
const BASE = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';
export const SNOW_HOST = 'gibs.earthdata.nasa.gov';

export const gibsUrl = (date, z, x, y) => `${BASE}/${SNOW_LAYER}/default/${date}/GoogleMapsCompatible_Level8/${z}/${y}/${x}.png`;
// URL del protocollo snow:// (la data è dentro l'indirizzo, così ogni data ha le sue tessere)
export const snowTiles = (date) => `snow://${date}/{z}/{x}/{y}`;
export function parseSnowUrl(u) {
  const m = /^snow:\/\/(\d{4}-\d{2}-\d{2})\/(\d+)\/(\d+)\/(\d+)$/.exec(u);
  return m ? { date: m[1], z: +m[2], x: +m[3], y: +m[4] } : null;
}

// La tavolozza GIBS dà un colore per ogni percentuale di neve (1-100): il canale verde scende
// da 240 (poca neve) a ~120 (tanta). Qui basta una stima a scaglioni.
export function snowFraction(r, g, b, a) {
  if (a < 128) return 0;
  return g >= 240 ? 10 : g >= 210 ? 30 : g >= 180 ? 50 : g >= 150 ? 70 : 90;
}

// Ricolora una tessera GIBS: azzurro-bianco, più opaco dove c'è più neve.
export function recolor(rgba) {
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const f = snowFraction(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]);
    if (f < 10) continue;
    out[i] = 120; out[i + 1] = 205; out[i + 2] = 255;
    out[i + 3] = Math.round(70 + 1.7 * f);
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

export const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
export const shiftDay = (date, n) => isoDay(Date.parse(date + 'T00:00:00Z') + n * 864e5);

// Data più recente con tessere pubblicate (oggi è spesso ancora vuoto: si scende fino a 6 giorni).
export async function latestDate(fetchFn, now = Date.now()) {
  for (let n = 1; n < 8; n++) { // oggi il satellite non è ancora passato: si parte da ieri
    const d = isoDay(now - n * 864e5);
    try {
      const r = await fetchFn(gibsUrl(d, 6, 33, 22));
      if (r.ok) return d;
    } catch { /* prossima data */ }
  }
  return null;
}

// Neve su ogni punto della traccia. loadTile(date,z,x,y) -> RGBA 256x256 (Uint8ClampedArray) o null.
// Ritorna per punto: frazione 0-100, oppure NaN se la tessera manca.
export async function sampleSnow(points, date, loadTile) {
  const cache = new Map();
  const out = new Array(points.length).fill(NaN);
  for (let i = 0; i < points.length; i++) {
    const t = lonLatToTilePx(points[i].lon, points[i].lat, SNOW_MAXZ);
    const key = `${t.x}/${t.y}`;
    if (!cache.has(key)) cache.set(key, loadTile(date, SNOW_MAXZ, t.x, t.y).catch(() => null));
    const px = await cache.get(key);
    if (!px) continue;
    const o = (t.py * 256 + t.px) * 4;
    out[i] = snowFraction(px[o], px[o + 1], px[o + 2], px[o + 3]);
  }
  return out;
}

// Riassunto per la gita. frac: frazione per punto; d: distanza (m); ele: quota (m).
export function snowSummary(frac, d, ele) {
  let total = 0, snow = 0, valid = 0;
  const snowEle = [];
  for (let i = 0; i < frac.length - 1; i++) {
    const len = d[i + 1] - d[i];
    total += len;
    if (!Number.isFinite(frac[i])) continue;
    valid += len;
    if (frac[i] >= SNOW_MIN_FRAC) { snow += len; if (Number.isFinite(ele[i])) snowEle.push(ele[i]); }
  }
  snowEle.sort((a, b) => a - b);
  const low = snowEle.length ? Math.round(snowEle[Math.floor(snowEle.length * 0.1)] / 50) * 50 : null;
  return { total, snow, valid, pct: valid ? snow / valid : null, lowEle: low };
}

// Unisce le foto di più giorni (la più recente per prima): dove manca neve si prende il giorno prima.
export function composite(layers) {
  const out = new Uint8ClampedArray(layers[0].length);
  for (let i = 0; i < out.length; i += 4) {
    for (const l of layers) {
      if (l[i + 3] >= 128) { out[i] = l[i]; out[i + 1] = l[i + 1]; out[i + 2] = l[i + 2]; out[i + 3] = l[i + 3]; break; }
    }
  }
  return out;
}

// ---- Parte che usa il browser (non testata a mano: serve la rete) ----
export const snowState = { date: null, listeners: [] };
export function setSnowDate(d) { snowState.date = d; snowState.listeners.forEach((f) => f(d)); }
let latestP = null;
export function ensureSnowDate() {
  latestP ||= latestDate((u) => fetch(u)).then((d) => { if (d && !snowState.date) setSnowDate(d); return snowState.date; });
  return latestP;
}

export async function fetchSnowTile(date, z, x, y) {
  const r = await fetch(gibsUrl(date, z, x, y));
  if (!r.ok) throw new Error(`neve ${r.status}`);
  return createImageBitmap(await r.blob());
}
async function dayPixels(date, z, x, y) {
  const bmp = await fetchSnowTile(date, z, x, y);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  return g.getImageData(0, 0, bmp.width, bmp.height).data;
}
export async function snowPixels(date, z, x, y) {
  const days = Array.from({ length: SNOW_DAYS }, (_, n) => shiftDay(date, -n));
  const got = await Promise.all(days.map((d) => dayPixels(d, z, x, y).catch(() => null)));
  const ok = got.filter(Boolean);
  if (!ok.length) throw new Error('neve: nessuna foto');
  return composite(ok);
}
// Protocollo MapLibre: tessera ricolorata come PNG.
export async function snowProtocol(params) {
  const p = parseSnowUrl(params.url);
  if (!p) throw new Error('snow url');
  const px = await snowPixels(p.date, p.z, p.x, p.y);
  const c = new OffscreenCanvas(256, 256);
  const g = c.getContext('2d');
  g.putImageData(new ImageData(recolor(px), 256, 256), 0, 0);
  return { data: await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer() };
}
