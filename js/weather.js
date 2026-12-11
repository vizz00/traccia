// Meteo per un punto e una quota (Open-Meteo): neve fresca, temperatura, zero termico, vento.
// Dati del modello meteo, non misurati.
import { levelFor, windUrl } from './wind.js';
import { romeDate } from './avalanche.js';

export const POLVERE_URL = 'https://vizz00.github.io/polvere/';
export const polvereLink = (hash, text) => `<p class="ext-link"><a href="${POLVERE_URL}${hash}" target="_blank" rel="noopener">${text} ›</a></p>`;

const API = 'https://api.open-meteo.com/v1/forecast';
const CACHE_KEY = 'traccia.weather.v1';
const MAX_AGE_MS = 30 * 60 * 1000;
const HOURS = [6, 9, 12, 15, 18];
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
export const dirName = (deg) => DIRS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

export function weatherUrl(lat, lon, ele, level) {
  const q = new URLSearchParams({
    latitude: lat.toFixed(3),
    longitude: lon.toFixed(3),
    elevation: String(Math.round(ele)),
    hourly: `temperature_2m,snowfall,freezing_level_height,wind_speed_${level}hPa,wind_direction_${level}hPa`,
    past_days: '3',
    forecast_days: '2',
    timezone: 'Europe/Rome',
  });
  return `${API}?${q}`;
}

// "2026-12-11T12:00" nel fuso italiano.
export function romeNowString(date = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const g = (t) => p.find((x) => x.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:00`;
}

const sum = (a) => a.reduce((x, y) => x + (Number.isFinite(y) ? y : 0), 0);
const fin = (a) => a.filter(Number.isFinite);

export function parseWeather(json, level, nowStr = romeNowString()) {
  const h = json?.hourly;
  if (!h?.time?.length) return null;
  const T = h.time, temp = h.temperature_2m, snow = h.snowfall, zt = h.freezing_level_height;
  const ws = h[`wind_speed_${level}hPa`], wd = h[`wind_direction_${level}hPa`];
  let now = -1;
  T.forEach((t, i) => { if (t <= nowStr) now = i; });
  if (now < 0) return null;
  const day = nowStr.slice(0, 10);
  const tomorrow = romeDate(new Date(`${day}T12:00:00Z`), 1);
  const at = (s) => T.indexOf(s);
  const rows = HOURS.map((hh) => {
    const i = at(`${day}T${String(hh).padStart(2, '0')}:00`);
    return i < 0 ? null : { h: hh, temp: temp?.[i], zt: zt?.[i], wind: ws?.[i], dir: wd?.[i], snow: snow?.[i] };
  }).filter(Boolean);
  const dayIdx = (d) => T.map((t, i) => (t.startsWith(d) ? i : -1)).filter((i) => i >= 0);
  const tmw = dayIdx(tomorrow);
  const pick = (arr, idx) => fin(idx.map((i) => arr?.[i]));
  const ztDay = fin(rows.map((r) => r.zt));
  return {
    level,
    now: { temp: temp?.[now], zt: zt?.[now], wind: ws?.[now], dir: wd?.[now] },
    snow24: sum(snow.slice(Math.max(0, now - 23), now + 1)),
    snow72: sum(snow.slice(Math.max(0, now - 71), now + 1)),
    next24: sum(snow.slice(now + 1, now + 25)),
    rows,
    ztRange: ztDay.length ? [Math.min(...ztDay), Math.max(...ztDay)] : null,
    tomorrow: tmw.length
      ? { snow: sum(pick(snow, tmw)), zt: [Math.min(...pick(zt, tmw)), Math.max(...pick(zt, tmw))], wind: Math.max(...pick(ws, tmw)), tempMax: Math.max(...pick(temp, tmw)), tempMin: Math.min(...pick(temp, tmw)) }
      : null,
  };
}

function readStore() { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || 'null') || {}; } catch { return {}; } }

// { level, summary, stale }
export async function weatherFor(lat, lon, ele) {
  const level = levelFor(ele);
  const key = `${lat.toFixed(2)},${lon.toFixed(2)},${Math.round(ele / 100)},${level}`;
  const store = readStore();
  const hit = store[key];
  if (hit && Date.now() - hit.savedAt < MAX_AGE_MS) return { level, summary: hit.summary, stale: false };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    const r = await fetch(weatherUrl(lat, lon, ele, level), { signal: ctrl.signal }).finally(() => clearTimeout(timer));
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const summary = parseWeather(await r.json(), level);
    if (!summary) throw new Error('meteo vuoto');
    try {
      const keep = Object.entries(store).slice(-7);
      localStorage.setItem(CACHE_KEY, JSON.stringify({ ...Object.fromEntries(keep), [key]: { summary, savedAt: Date.now() } }));
    } catch { /* ignorato */ }
    return { level, summary, stale: false };
  } catch (err) {
    if (hit) return { level, summary: hit.summary, stale: true };
    throw err;
  }
}

const n0 = (v) => (Number.isFinite(v) ? Math.round(v) : '–');
const cm = (v) => (v >= 0.5 ? `${v.toFixed(v < 10 ? 1 : 0).replace('.', ',')} cm` : '0 cm');

// Riga riassuntiva per l'intestazione della sezione.
export function weatherSummaryText(w) {
  const s = w.summary;
  return `neve 24 h ${cm(s.snow24)} · 0° a ${n0(s.now.zt)} m`;
}

// HTML del meteo (senza intestazione). `ele` = quota del punto (m).
export function weatherBody(w, ele) {
  const s = w.summary;
  let h = `<div class="wx-top">
    <div><b>${cm(s.snow24)}</b><span>neve ultime 24 h</span></div>
    <div><b>${cm(s.snow72)}</b><span>ultime 72 h</span></div>
    <div><b>${cm(s.next24)}</b><span>prossime 24 h</span></div>
  </div>
  <p class="gita-sub">Ora a ${n0(ele)} m: ${n0(s.now.temp)}°C, zero termico a ${n0(s.now.zt)} m${Number.isFinite(s.now.wind) ? `, vento ${n0(s.now.wind)} km/h da ${dirName(s.now.dir)}` : ''}${w.stale ? ' (dati salvati, non aggiornati)' : ''}.</p>`;
  if (s.rows.length) {
    h += `<table class="wx-table"><thead><tr><th>Oggi</th><th>°C</th><th>0 °C</th><th>vento</th><th>neve</th></tr></thead><tbody>${s.rows.map((r) => `<tr><td>${String(r.h).padStart(2, '0')}:00</td><td>${n0(r.temp)}°</td><td>${n0(r.zt)} m</td><td>${n0(r.wind)} ${Number.isFinite(r.dir) ? dirName(r.dir) : ''}</td><td>${cm(r.snow)}</td></tr>`).join('')}</tbody></table>`;
  }
  if (s.tomorrow) {
    const t = s.tomorrow;
    h += `<p class="gita-sub">Domani: ${n0(t.tempMin)}…${n0(t.tempMax)}°C, zero termico ${n0(t.zt[0])}–${n0(t.zt[1])} m, vento fino a ${n0(t.wind)} km/h, neve ${cm(t.snow)}.</p>`;
  }
  return h + polvereLink('', 'Previsioni a 10 giorni e finestre di polvere in Polvere') + '<p class="gita-note">Modello meteo Open-Meteo alla quota indicata, non misurato. Vento a circa ' + (s.level === 850 ? 1500 : s.level === 800 ? 2000 : s.level === 750 ? 2500 : s.level === 700 ? 3000 : 4200) + ' m.</p>';
}
