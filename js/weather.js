// Meteo per un punto e una quota (Open-Meteo): neve fresca, temperatura, zero termico, vento.
// Dati del modello meteo, non misurati.
import { levelFor, windUrl } from './wind.js';
import { romeDate } from './avalanche.js';

export const POLVERE_URL = 'https://vizz00.github.io/polvere/';
export const polvereLink = (hash, text) => `<p class="ext-link"><a href="${POLVERE_URL}${hash}" target="_blank" rel="noopener">${text} ›</a></p>`;
// Polvere apre la pagina "Aggiungi un posto" già sul punto (quote e nome si compilano da soli).
export function polverePointHash(at) {
  if (!at || !Number.isFinite(at.lat) || !Number.isFinite(at.lon)) return '';
  const q = new URLSearchParams({ lat: at.lat.toFixed(4), lon: at.lon.toFixed(4) });
  if (Number.isFinite(at.ele)) q.set('quota', String(Math.round(at.ele)));
  if (at.name) q.set('nome', at.name);
  return `#/posto/punto?${q}`;
}

const API = 'https://api.open-meteo.com/v1/forecast';
const CACHE_KEY = 'traccia.weather.v2'; // v2: ore e sole per gli orari della gita
const MAX_AGE_MS = 30 * 60 * 1000;
const HOURS = [6, 9, 12, 15, 18];
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
export const dirName = (deg) => DIRS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

export function weatherUrl(lat, lon, ele, level) {
  const q = new URLSearchParams({
    latitude: lat.toFixed(3),
    longitude: lon.toFixed(3),
    elevation: String(Math.round(ele)),
    hourly: `temperature_2m,snowfall,cloud_cover,freezing_level_height,wind_speed_${level}hPa,wind_direction_${level}hPa`,
    daily: 'sunrise,sunset',
    past_days: '3',
    forecast_days: '3',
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
  const dayStr = (n) => romeDate(new Date(`${day}T12:00:00Z`), n);
  const tomorrow = dayStr(1);
  const at = (s) => T.indexOf(s);
  const rows = HOURS.map((hh) => {
    const i = at(`${day}T${String(hh).padStart(2, '0')}:00`);
    return i < 0 ? null : { h: hh, temp: temp?.[i], zt: zt?.[i], wind: ws?.[i], dir: wd?.[i], snow: snow?.[i] };
  }).filter(Boolean);
  const dayIdx = (d) => T.map((t, i) => (t.startsWith(d) ? i : -1)).filter((i) => i >= 0);
  const tmw = dayIdx(tomorrow);
  const pick = (arr, idx) => fin(idx.map((i) => arr?.[i]));
  const ztDay = fin(rows.map((r) => r.zt));
  // Tre giorni: oggi, domani, dopodomani. Temperatura media e nuvolosità del giorno (6-18), neve e vento su tutto il giorno.
  const days = [0, 1, 2].map((n) => {
    const d = dayStr(n);
    const all = dayIdx(d);
    if (!all.length) return null;
    const dayH = all.filter((i) => { const hh = +T[i].slice(11, 13); return hh >= 6 && hh <= 18; });
    const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
    let wi = all[0];
    all.forEach((i) => { if ((ws?.[i] ?? -1) > (ws?.[wi] ?? -1)) wi = i; });
    return {
      date: d,
      temp: mean(pick(temp, dayH)),
      cloud: mean(pick(h.cloud_cover, dayH)),
      snow: sum(pick(snow, all)),
      wind: ws?.[wi],
      dir: wd?.[wi],
    };
  }).filter(Boolean);
  // Per gli orari: temperatura e nuvole ora per ora di oggi e domani, con alba e tramonto (ore decimali).
  const hourOf = (t) => (t ? +t.slice(11, 13) + +t.slice(14, 16) / 60 : NaN);
  const sun = json.daily;
  const outlook = [day, tomorrow].map((d) => {
    const k = sun?.time?.indexOf(d) ?? -1;
    if (k < 0) return null;
    return { date: d, sunrise: hourOf(sun.sunrise?.[k]), sunset: hourOf(sun.sunset?.[k]), hours: dayIdx(d).map((i) => ({ h: +T[i].slice(11, 13), temp: temp?.[i], cloud: h.cloud_cover?.[i] })) };
  }).filter((d) => d && Number.isFinite(d.sunset) && Number.isFinite(d.sunrise));
  return {
    outlook,
    level,
    now: { temp: temp?.[now], zt: zt?.[now], wind: ws?.[now], dir: wd?.[now] },
    snow24: sum(snow.slice(Math.max(0, now - 23), now + 1)),
    snow72: sum(snow.slice(Math.max(0, now - 71), now + 1)),
    next24: sum(snow.slice(now + 1, now + 25)),
    rows,
    days,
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
const ICON = {
  snow: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#9cc9ff" stroke-width="1.8" stroke-linecap="round"><path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9.5 3.7 12 6l2.5-2.3M9.5 20.3 12 18l2.5 2.3M3 10.8l3.200.6-.9 3M21 10.8l-3.200.6.9 3M3 13.200l3.200-.6-.9-3M21 13.200l-3.200-.6.9-3"/></svg>',
  sun: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#ffc94a" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.600M12 18.900v2.600M2.500 12h2.600M18.900 12h2.600M5.300 5.300l1.800 1.800M16.900 16.900l1.800 1.800M5.300 18.700l1.800-1.800M16.900 7.100l1.800-1.800"/></svg>',
  part: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8.500" r="3.200" stroke="#ffc94a"/><path d="M9 2v1.200M3 8.500h1.200M4.800 4.300l.9.9M13.200 4.300l-.9.9" stroke="#ffc94a"/><path d="M8 19h9.500a3.300 3.300 0 0 0 .2-6.600A4.500 4.500 0 0 0 9 13.200 3 3 0 0 0 8 19Z" stroke="#b8c6d8"/></svg>',
  cloud: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#b8c6d8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18h10.500a3.600 3.600 0 0 0 .3-7.200A5.300 5.300 0 0 0 7.500 9.500 4.300 4.300 0 0 0 7 18Z"/></svg>',
  wind: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#ffc94a" stroke-width="1.8" stroke-linecap="round"><path d="M3 9h10a2.500 2.500 0 1 0-2.400-3M3 13h14a2.500 2.500 0 1 1-2.400 3M3 17h6"/></svg>',
};
const WEEKDAY = new Intl.DateTimeFormat('it-IT', { weekday: 'short', timeZone: 'UTC' });
const dayLabel = (d) => { const dt = new Date(`${d}T12:00:00Z`); const w = WEEKDAY.format(dt); return `${w.charAt(0).toUpperCase()}${w.slice(1).replace('.', '')} ${dt.getUTCDate()}`; };
export function skyIcon(d) {
  if (d.snow >= 0.3) return ICON.snow;
  return d.cloud < 35 ? ICON.sun : d.cloud < 75 ? ICON.part : ICON.cloud;
}
// Tre colonne come in Polvere: giorno, temperatura, cielo, neve, vento (freccia = verso dove soffia).
export function daysGrid(days) {
  return `<div class="wx-days">${days.map((d, i) => `<div class="wx-day"><b${i === 0 ? ' class="today"' : ''}>${dayLabel(d.date)}</b><span class="wx-t">${n0(d.temp)}°</span>
    <span class="wx-sky">${skyIcon(d)}${d.wind >= 40 ? ICON.wind : ''}</span>
    <span class="wx-snow">${d.snow >= 0.3 ? `<strong>${d.snow >= 9.5 ? Math.round(d.snow) : d.snow.toFixed(1).replace('.', ',').replace(',0', '')}</strong> cm` : '·'}</span>
    <span class="wx-wind">${Number.isFinite(d.dir) ? `<i style="transform:rotate(${Math.round(d.dir + 180)}deg)">▲</i>` : ''}${n0(d.wind)}</span></div>`).join('')}</div>`;
}

export function weatherBody(w, ele, at = null) {
  const s = w.summary;
  let h = (s.days?.length ? daysGrid(s.days) : '') + `<div class="wx-top">
    <div><b>${cm(s.snow24)}</b><span>neve ultime 24 h</span></div>
    <div><b>${cm(s.snow72)}</b><span>ultime 72 h</span></div>
    <div><b>${cm(s.next24)}</b><span>prossime 24 h</span></div>
  </div>
  <p class="gita-sub">Ora a ${n0(ele)} m: ${n0(s.now.temp)}°C, zero termico a ${n0(s.now.zt)} m${Number.isFinite(s.now.wind) ? `, vento ${n0(s.now.wind)} km/h da ${dirName(s.now.dir)}` : ''}${w.stale ? ' (dati salvati, non aggiornati)' : ''}.</p>`;
  if (s.rows.length) {
    h += `<table class="wx-table"><thead><tr><th>Oggi</th><th>°C</th><th>0 °C</th><th>vento</th><th>neve</th></tr></thead><tbody>${s.rows.map((r) => `<tr><td>${String(r.h).padStart(2, '0')}:00</td><td>${n0(r.temp)}°</td><td>${n0(r.zt)} m</td><td>${n0(r.wind)} ${Number.isFinite(r.dir) ? dirName(r.dir) : ''}</td><td>${cm(r.snow)}</td></tr>`).join('')}</tbody></table>`;
  }
  return h + polvereLink(polverePointHash(at), 'Previsioni a 10 giorni in Polvere') + '<p class="gita-note">Modello meteo Open-Meteo alla quota indicata, non misurato. Vento a circa ' + (s.level === 850 ? 1500 : s.level === 800 ? 2000 : s.level === 750 ? 2500 : s.level === 700 ? 3000 : 4200) + ' m.</p>';
}
