// Livello "Stazioni meteo": stazioni automatiche di MeteoSvizzera (dati aperti, CC BY).
// Elenco: ogd-smn_meta_stations.csv; ultimi valori di tutte: VQHA80.csv; dettaglio di una stazione: ogd-smn_<sigla>_t_now.csv.
// (La rete SLF/IMIS non permette l'uso da un'app web: manca l'intestazione CORS.)
import { historyHtml, shownDays, inRange, readAt, xOf, whenText, fmtT } from './station-chart.js';

const BASE = 'https://data.geo.admin.ch';
export const META_URL = `${BASE}/ch.meteoschweiz.ogd-smn/ogd-smn_meta_stations.csv`;
export const LATEST_URL = `${BASE}/ch.meteoschweiz.messwerte-aktuell/VQHA80.csv`;
export const nowUrl = (abbr) => `${BASE}/ch.meteoschweiz.ogd-smn/${abbr.toLowerCase()}/ogd-smn_${abbr.toLowerCase()}_t_now.csv`;

export function parseCsv(text) {
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const head = lines[0].replace(/^﻿/, '').split(';');
  return lines.slice(1).map((l) => Object.fromEntries(l.split(';').map((v, i) => [head[i], v])));
}

const num = (v) => (v === undefined || v === '' || v === '-' ? null : Number.isFinite(+v) ? +v : null);

// Elenco stazioni -> GeoJSON di punti.
export function stationsGeoJSON(rows) {
  const features = [];
  for (const r of rows) {
    const lat = num(r.station_coordinates_wgs84_lat);
    const lon = num(r.station_coordinates_wgs84_lon);
    if (lat == null || lon == null || !r.station_abbr) continue;
    features.push({ type: 'Feature', properties: { abbr: r.station_abbr, name: r.station_name, ele: num(r.station_height_masl), label: '' }, geometry: { type: 'Point', coordinates: [lon, lat] } });
  }
  return { type: 'FeatureCollection', features };
}

// "202612141110" (UTC) -> Date
export function parseStamp(s) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(s || '');
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])) : null;
}
// "14.12.2026 11:10" (UTC) -> Date
export function parseDotStamp(s) {
  const m = /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2})$/.exec(s || '');
  return m ? new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5])) : null;
}

// VQHA80: ultimo valore di temperatura e vento per sigla. Ritorna { map, time }.
export function parseLatest(text) {
  const out = new Map();
  let time = null;
  for (const r of parseCsv(text)) {
    const t = parseStamp(r.Date);
    if (t && (!time || t > time)) time = t;
    out.set(r['Station/Location'], { temp: num(r.tre200s0), wind: num(r.fu3010z0), time: t });
  }
  return { map: out, time };
}

// File "t_now" di una stazione: ultima riga e, per la neve, l'ultimo valore presente.
export function parseNow(text) {
  const rows = parseCsv(text);
  if (!rows.length) return null;
  const last = rows[rows.length - 1];
  const latestOf = (k) => { for (let i = rows.length - 1; i >= 0; i--) { const v = num(rows[i][k]); if (v != null) return v; } return null; };
  return {
    time: parseDotStamp(last.reference_timestamp),
    temp: latestOf('tre200s0'),
    wind: latestOf('fu3010z0'),
    gust: latestOf('fu3010z1'),
    dir: latestOf('dkl010z0'),
    snow: latestOf('htoauts0'), // cm; null = la stazione non lo misura
    humidity: latestOf('ure200s0'),
  };
}

const compass = (d) => ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round((((d % 360) + 360) % 360) / 45) % 8];
const fmt = (d) => new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(d);

// Altre stazioni (Valle d'Aosta, Piemonte, Lombardia, SLF): le legge lo stesso servizio gratuito di Polvere
// (Cloudflare Worker) con i permessi che i siti originali non danno.
// Dati: Dati Meteo Asti (CC BY 2.5 IT), Centro Funzionale VdA (CC BY 4.0), Arpa Piemonte (CC BY 4.0), SLF, ARPA Lombardia (CC BY 4.0), MeteoSvizzera.
export const NETWORK_URL = 'https://crimson-fog-a5fa.riccardovizzolini0.workers.dev/';

// "2026-12-14 13:00:42" oppure "14/12/2026 13:00" (ora locale italiana) -> ISO UTC
export function romeToUtc(v) {
  if (!v) return null;
  const s = String(v).replace(/^(\d{2})\/(\d{2})\/(\d{4})/, '$3-$2-$1');
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) { const d = new Date(s); return Number.isNaN(d.getTime()) ? null : d.toISOString(); }
  const naive = new Date(`${String(s).replace(' ', 'T')}Z`);
  if (Number.isNaN(naive.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(naive);
  const g = (t) => +parts.find((p) => p.type === t).value;
  const asRome = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'));
  return new Date(naive.getTime() - (asRome - Date.UTC(naive.getUTCFullYear(), naive.getUTCMonth(), naive.getUTCDate(), naive.getUTCHours(), naive.getUTCMinutes()))).toISOString();
}

const rad = (d) => (d * Math.PI) / 180;
const distM = (a, b) => 12742000 * Math.asin(Math.sqrt(Math.sin(rad(b[1] - a[1]) / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(rad(b[0] - a[0]) / 2) ** 2));

// Risposta del servizio -> punti, senza quelli già presenti (stessa posizione entro 200 m, es. MeteoSvizzera).
// Fonte da citare, dal prefisso dell'id (senza prefisso noto: Dati Meteo Asti).
export function sourceOf(id) {
  const i = String(id);
  if (i.startsWith('slf-')) return 'SLF';
  if (i.startsWith('lom-')) return 'ARPA Lombardia (CC BY 4.0)';
  if (i.startsWith('arpa-')) return 'Arpa Piemonte (CC BY 4.0)';
  if (i.startsWith('vda-')) return 'Centro Funzionale VdA (CC BY 4.0)';
  if (i.startsWith('smn-')) return 'MeteoSvizzera';
  return 'Dati Meteo Asti (CC BY 2.5 IT)';
}

// Oltre queste ore una misura non è più "attuale" (alcune reti arrivano con 4-9 ore di ritardo).
export const OLD_H = 12;
export const isOld = (time, now = Date.now()) => !time || now - new Date(time).getTime() > OLD_H * 3600000;

export function networkFeatures(json, existing = [], now = Date.now()) {
  const out = [];
  const have = existing.map((f) => f.geometry.coordinates);
  for (const st of json?.stations || []) {
    if (!Number.isFinite(st.lat) || !Number.isFinite(st.lon)) continue;
    const c = [st.lon, st.lat];
    if (have.some((h) => distM(h, c) < 200)) continue;
    have.push(c);
    const time = romeToUtc(st.ts) || '';
    const old = isOld(time, now);
    out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: {
      abbr: String(st.id), name: String(st.n || '').trim(), ele: st.alt ?? null, src: 'rete',
      label: st.t != null && !old ? `${Math.round(st.t)}°` : '', old,
      temp: st.t ?? null, wind: st.avg ?? null, gust: st.gust ?? null, dir: st.dir ?? null, snow: st.snow == null ? null : Math.max(0, st.snow), s24: st.s24 ?? null, source: sourceOf(st.id), time,
    } });
  }
  return out;
}

const hourlyUrl = (abbr, part) => `${BASE}/ch.meteoschweiz.ogd-smn/${abbr.toLowerCase()}/ogd-smn_${abbr.toLowerCase()}_h_${part}.csv`;

// File orari MeteoSvizzera -> [[secondi, temperatura, neve al suolo]] degli ultimi 30 giorni.
// `tail` è la coda del file annuale: la prima riga può essere tagliata e si scarta.
export function parseHourly(head, tail, now = Date.now()) {
  const names = String(head).split(/\r?\n/)[0].trim().split(';');
  const iD = names.indexOf('reference_timestamp'), iT = names.indexOf('tre200h0'), iSnow = names.indexOf('htoauths');
  const hours = new Map();
  for (const line of `${tail}\n${head}`.split('\n')) {
    const c = line.trim().split(';');
    if (c.length !== names.length) continue;
    const at = parseDotStamp(c[iD])?.getTime();
    if (!at || at < now - 30 * 86400000) continue;
    const t = num(c[iT]), s = iSnow >= 0 ? num(c[iSnow]) : null;
    if (t != null || s != null) hours.set(at / 1000, [at / 1000, t, s == null ? null : Math.max(0, Math.round(s))]);
  }
  return [...hours.values()].sort((a, b) => a[0] - b[0]);
}

// Storico di una stazione: { source, maxDays?, points }. Le stazioni della rete dal servizio di Polvere, le svizzere da MeteoSvizzera.
export async function loadHistory(p, get = fetch) {
  if (p.src === 'rete') {
    const r = await get(`${NETWORK_URL}?h=${encodeURIComponent(p.abbr)}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    if (!Array.isArray(j.points)) throw new Error('storico non disponibile');
    return { ...j, source: sourceOf(p.abbr) };
  }
  const ok = async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text(); };
  // Del file annuale (più di 1 MB) bastano gli ultimi 130 kB; se il browser rifiuta la richiesta, si legge tutto.
  const url = hourlyUrl(p.abbr, 'recent');
  const tail = get(url, { headers: { Range: 'bytes=-130000' } }).then(ok).catch(() => get(url).then(ok));
  const [now, recent] = await Promise.all([get(hourlyUrl(p.abbr, 'now')).then(ok), tail]);
  return { source: 'MeteoSvizzera', points: parseHourly(now, recent) };
}

// Riquadro dello storico dentro il fumetto: periodo scelto e lettura sotto il dito.
export function mountHistory(box, data, state) {
  const draw = () => { box.innerHTML = historyHtml(data, state.days); };
  const read = (e) => {
    const plot = e.target.closest?.('[data-sh-plot]');
    if (!plot) return;
    const from = +plot.dataset.from, to = +plot.dataset.to;
    const svg = plot.querySelector('svg');
    const r = svg.getBoundingClientRect();
    const pt = readAt(inRange(data.points, shownDays(data, state.days), to), (e.clientX - r.left) / r.width, from, to);
    if (!pt) return;
    for (const el of plot.querySelectorAll('[data-val]')) {
      const v = pt[+el.dataset.val];
      const i = el.dataset.val;
      el.innerHTML = `<small>${whenText(pt[0])}</small> <b>${v == null ? '–' : i === '1' ? fmtT(v) : i === '3' ? `${String(v).replace('.', ',')} mm` : `${v} cm`}</b>`;
    }
    for (const line of plot.querySelectorAll('[data-cursor]')) {
      line.setAttribute('x1', xOf(pt[0], from, to));
      line.setAttribute('x2', xOf(pt[0], from, to));
      line.style.display = '';
    }
  };
  box.addEventListener('pointerdown', read);
  box.addEventListener('pointermove', read);
  box.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-sh-days]');
    if (!b) return;
    state.days = +b.dataset.shDays;
    draw();
  });
  draw();
}

export function popupHtml(p, d) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const head = `<strong>${esc(p.name)}</strong><br><small>${p.ele ?? '?'} m · ${p.src === 'rete' ? 'rete di stazioni' : 'MeteoSvizzera'}</small>`;
  if (!d) return `${head}<p>Misure non disponibili ora.</p>`;
  const rows = [];
  if (isOld(d.time)) rows.push(d.time ? '<b class="st-old">Stazione ferma: valori vecchi</b>' : '<b class="st-old">Data della misura sconosciuta</b>');
  if (d.temp != null) rows.push(`Temperatura <b>${d.temp.toFixed(1).replace('.', ',')} °C</b>`);
  rows.push(d.snow != null ? `Neve al suolo <b>${Math.round(d.snow)} cm</b>` : 'Neve al suolo: non misurata qui');
  if (d.s24 != null) rows.push(`Neve nelle ultime 24 h <b>${Math.round(d.s24)} cm</b>`);
  if (d.wind != null) rows.push(`Vento <b>${Math.round(d.wind)} km/h</b>${d.dir != null ? ` da ${compass(d.dir)}` : ''}${d.gust != null ? `, raffiche ${Math.round(d.gust)}` : ''}`);
  return `${head}<p>${rows.join('<br>')}</p>${d.time ? `<small>Misura del ${fmt(d.time)}</small>` : ''}${p.source ? `<br><small>Fonte: ${esc(p.source)}</small>` : ''}`;
}

const REFRESH_MS = 10 * 60 * 1000;

export function initStations({ map, maplibregl, id = 'stations', onAge, toast, coverCard }) {
  let loadedAt = 0, triedAt = 0;
  let loading = false;
  const pages = ['', '?p=2', '?p=3', '?p=4', '?p=5', '?p=6'];
  const last = pages.map(() => null); // ultima risposta buona di ogni pagina del servizio

  async function text(url, latin1 = false) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return latin1 ? new TextDecoder('windows-1252').decode(await r.arrayBuffer()) : r.text();
  }

  const fromProps = (p) => ({ temp: p.temp, wind: p.wind, gust: p.gust, dir: p.dir, snow: p.snow, s24: p.s24, time: p.time ? new Date(p.time) : null });

  async function load() {
    if (loading || Date.now() - loadedAt < REFRESH_MS) return;
    triedAt = Date.now();
    loading = true;
    try {
      const gj = stationsGeoJSON(parseCsv(await text(META_URL, true)));
      if (!loadedAt) map.getSource(id)?.setData(gj); // la prima volta i punti compaiono subito
      loadedAt = Date.now();
      try {
        const get = (u) => fetch(u, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        // ?p=2: le altre SLF. ?p=3: Centro Funzionale VdA. ?p=4, 5, 6: Arpa Piemonte.
        const parts = await Promise.all(pages.map((q) => get(`${NETWORK_URL}${q}`)));
        parts.forEach((x, i) => { if (x) last[i] = x; });
        const all = { stations: last.flatMap((x) => x?.stations || []) };
        gj.features.push(...networkFeatures(all, gj.features));
      } catch { /* resta la Svizzera */ }
      try {
        const { map: latest, time } = parseLatest(await text(LATEST_URL));
        for (const f of gj.features) {
          if (f.properties.src) continue; // le altre hanno già l'etichetta
          const v = latest.get(f.properties.abbr);
          f.properties.label = v && v.temp != null && !isOld(v.time) ? `${Math.round(v.temp)}°` : '';
        }
        if (time) onAge?.(time);
      } catch { /* senza i valori restano i punti */ }
      map.getSource(id)?.setData(gj);
    } catch {
      if (!loadedAt) toast?.('Stazioni meteo non raggiungibili ora.');
    }
    loading = false;
  }

  const state = { days: 3 };
  map.on('click', `${id}-dot`, async (e) => {
    const p = e.features?.[0]?.properties;
    if (!p || document.body.classList.contains('drawing')) return; // in disegno il tocco aggiunge un punto
    const at = e.features[0].geometry.coordinates;
    const root = document.createElement('div');
    root.innerHTML = '<div></div><div class="st-history"><p class="sh-none">Carico lo storico…</p></div>';
    const [now, box] = root.children;
    now.innerHTML = p.src === 'rete' ? popupHtml(p, fromProps(p)) : popupHtml(p, null).replace('Misure non disponibili ora.', 'Carico…');
    // La stazione va in basso: sopra resta posto per i grafici.
    map.easeTo({ center: at, offset: [0, map.getContainer().clientHeight * 0.38] });
    const uncover = coverCard?.();
    const popup = new maplibregl.Popup({ closeButton: true, anchor: 'bottom', maxWidth: 'min(360px, calc(100vw - 20px))', className: 'st-popup' }).setLngLat(at).setDOMContent(root).addTo(map);
    if (uncover) popup.on('close', uncover);
    if (p.src !== 'rete') {
      text(nowUrl(p.abbr)).then(parseNow).catch(() => null).then((d) => { now.innerHTML = popupHtml(p, d); });
    }
    try { mountHistory(box, await loadHistory(p), state); }
    catch { box.innerHTML = '<p class="sh-none">Storico non disponibile ora.</p>'; }
  });
  map.on('mouseenter', `${id}-dot`, () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', `${id}-dot`, () => { map.getCanvas().style.cursor = ''; });
  // Ad app aperta (o riaperta dopo ore) le misure si rinnovano, se il livello è acceso.
  const refresh = () => { if (!document.hidden && loadedAt && Date.now() - triedAt > REFRESH_MS / 2 && map.getLayoutProperty(`${id}-dot`, 'visibility') === 'visible') load(); };
  document.addEventListener('visibilitychange', refresh);
  setInterval(refresh, 60 * 1000);
  return { load };
}
