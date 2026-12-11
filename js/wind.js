// Vento degli ultimi 3 giorni (Open-Meteo, livello di pressione vicino alla quota della cresta)
// e stima dei pendii sottovento, dove la neve ventata si accumula. Stima dal rilievo e dal vento
// del modello: non sa dove la neve si è davvero depositata.

const API = 'https://api.open-meteo.com/v1/forecast';
const CACHE_KEY = 'traccia.wind.v1';
const MAX_AGE_MS = 60 * 60 * 1000;
// Livelli di pressione e quota approssimata (m).
const LEVELS = [[850, 1500], [800, 2000], [750, 2500], [700, 3000], [600, 4200]];
export const TRANSPORT_KMH = 25; // sopra questa velocità il vento trasporta neve
const SECTORS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];

export function levelFor(ele) {
  return LEVELS.reduce((best, l) => (Math.abs(l[1] - ele) < Math.abs(best[1] - ele) ? l : best))[0];
}

export function windUrl(lat, lon, level, pastDays = 3) {
  const q = new URLSearchParams({
    latitude: lat.toFixed(3),
    longitude: lon.toFixed(3),
    hourly: `wind_speed_${level}hPa,wind_direction_${level}hPa`,
    past_days: String(pastDays),
    forecast_days: '1',
    timezone: 'GMT',
  });
  return `${API}?${q}`;
}

// Dalla risposta Open-Meteo alle ore passate: [{ speed (km/h), dir (gradi, da dove soffia) }].
export function parseWind(json, level, now = Date.now()) {
  const h = json?.hourly;
  if (!h?.time) return [];
  const sp = h[`wind_speed_${level}hPa`], dr = h[`wind_direction_${level}hPa`];
  const out = [];
  h.time.forEach((t, i) => {
    if (new Date(`${t}:00Z`).getTime() > now) return;
    if (Number.isFinite(sp?.[i]) && Number.isFinite(dr?.[i])) out.push({ speed: sp[i], dir: dr[i] });
  });
  return out;
}

// Quanto vento ha trasportato neve e da quali direzioni.
// bins[k] = peso (km/h sopra la soglia, sommato sulle ore) per la direzione di provenienza k*45°.
export function summarizeWind(hours) {
  const bins = SECTORS.map(() => 0);
  let strongHours = 0, max = 0;
  for (const { speed, dir } of hours) {
    if (speed > max) max = speed;
    if (speed < TRANSPORT_KMH) continue;
    strongHours++;
    bins[Math.round((((dir % 360) + 360) % 360) / 45) % 8] += speed - (TRANSPORT_KMH - 10);
  }
  const total = bins.reduce((a, b) => a + b, 0);
  let top = 0;
  bins.forEach((v, k) => { if (v > bins[top]) top = k; });
  return { bins, total, strongHours, max, hours: hours.length, from: total > 0 ? SECTORS[top] : null };
}

// Quota del vento "trasportante" che ha caricato un pendio con questa esposizione (0-1).
// Il pendio sottovento guarda dalla parte opposta a quella da cui soffia il vento.
export function leeScore(bins, aspect) {
  const total = bins.reduce((a, b) => a + b, 0);
  if (!(total > 0) || !Number.isFinite(aspect)) return 0;
  let s = 0;
  bins.forEach((w, k) => {
    const lee = (k * 45 + 180) % 360;
    let diff = Math.abs(lee - aspect) % 360;
    if (diff > 180) diff = 360 - diff;
    s += w * Math.max(0, 1 - diff / 67.5);
  });
  return s / total;
}

// Punti della traccia caricati dal vento: pendio >= minSlope, sottovento, oltre minEle.
// Ritorna array di 0/1 (e un punteggio 0-1 per punto).
export function windLoaded(summary, ele, slope, aspect, { minSlope = 30, minEle = 1800, minScore = 0.4, minTotal = 150 } = {}) {
  const score = ele.map((m, i) => (slope[i] >= minSlope && Number.isFinite(m) && m >= minEle ? leeScore(summary.bins, aspect[i]) : 0));
  const on = summary.total >= minTotal ? score.map((v) => (v >= minScore ? 1 : 0)) : score.map(() => 0);
  return { on, score };
}

function readStore() { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || 'null') || {}; } catch { return {}; } }

// Vento recente per un punto e una quota. { level, summary, stale }
export async function windFor(lat, lon, ele) {
  const level = levelFor(ele);
  const key = `${lat.toFixed(2)},${lon.toFixed(2)},${level}`;
  const store = readStore();
  const hit = store[key];
  if (hit && Date.now() - hit.savedAt < MAX_AGE_MS) return { level, summary: hit.summary, stale: false };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    const r = await fetch(windUrl(lat, lon, level), { signal: ctrl.signal }).finally(() => clearTimeout(timer));
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const summary = summarizeWind(parseWind(await r.json(), level));
    try {
      const keep = Object.entries(store).slice(-5);
      localStorage.setItem(CACHE_KEY, JSON.stringify({ ...Object.fromEntries(keep), [key]: { summary, savedAt: Date.now() } }));
    } catch { /* ignorato */ }
    return { level, summary, stale: false };
  } catch (err) {
    if (hit) return { level, summary: hit.summary, stale: true };
    throw err;
  }
}
