// Livello "Stazioni meteo": stazioni automatiche di MeteoSvizzera (dati aperti, CC BY).
// Elenco: ogd-smn_meta_stations.csv; ultimi valori di tutte: VQHA80.csv; dettaglio di una stazione: ogd-smn_<sigla>_t_now.csv.
// (La rete SLF/IMIS non permette l'uso da un'app web: manca l'intestazione CORS.)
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
    out.set(r['Station/Location'], { temp: num(r.tre200s0), wind: num(r.fu3010z0) });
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

// Stazioni italiane dal file data/stations-it.json (aggiornato ogni 30 minuti da GitHub Actions).
export function italianFeatures(json) {
  const out = [];
  for (const st of json?.stations || []) {
    if (!Number.isFinite(st.lat) || !Number.isFinite(st.lon)) continue;
    out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [st.lon, st.lat] }, properties: {
      abbr: st.id, name: st.name, ele: st.ele ?? null, src: st.region || 'Italia',
      label: st.temp != null ? `${Math.round(st.temp)}°` : '',
      temp: st.temp ?? null, wind: st.wind ?? null, gust: st.gust ?? null, dir: st.dir ?? null, snow: st.snow ?? null, time: st.time || '',
    } });
  }
  return out;
}

export function popupHtml(p, d) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const head = `<strong>${esc(p.name)}</strong><br><small>${p.ele ?? '?'} m · ${esc(p.src && p.src !== 'CH' ? `ARPA ${p.src}` : 'MeteoSvizzera')}</small>`;
  if (!d) return `${head}<p>Misure non disponibili ora.</p>`;
  const rows = [];
  if (d.temp != null) rows.push(`Temperatura <b>${d.temp.toFixed(1)} °C</b>`);
  rows.push(d.snow != null ? `Neve al suolo <b>${Math.round(d.snow)} cm</b>` : 'Neve al suolo: non misurata qui');
  if (d.wind != null) rows.push(`Vento <b>${Math.round(d.wind)} km/h</b>${d.dir != null ? ` da ${compass(d.dir)}` : ''}${d.gust != null ? `, raffiche ${Math.round(d.gust)}` : ''}`);
  return `${head}<p>${rows.join('<br>')}</p>${d.time ? `<small>Misura del ${fmt(d.time)}</small>` : ''}`;
}

export function initStations({ map, maplibregl, id = 'stations', onAge, toast }) {
  let loaded = false;
  let loading = false;

  async function text(url, latin1 = false) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return latin1 ? new TextDecoder('windows-1252').decode(await r.arrayBuffer()) : r.text();
  }

  const fromProps = (p) => ({ temp: p.temp, wind: p.wind, gust: p.gust, dir: p.dir, snow: p.snow, time: p.time ? new Date(p.time) : null });

  async function load() {
    if (loaded || loading) return;
    loading = true;
    try {
      const gj = stationsGeoJSON(parseCsv(await text(META_URL, true)));
      map.getSource(id)?.setData(gj);
      loaded = true;
      try {
        const it = await (await fetch('data/stations-it.json', { cache: 'no-cache' })).json();
        gj.features.push(...italianFeatures(it));
        map.getSource(id)?.setData(gj);
        const t = it.stations.map((x) => x.time).filter(Boolean).sort().pop();
        if (t) onAge?.(new Date(t));
      } catch { /* solo Svizzera */ }
      try {
        const { map: latest, time } = parseLatest(await text(LATEST_URL));
        for (const f of gj.features) {
          if (f.properties.src) continue; // italiane: l'etichetta c'è già
          const v = latest.get(f.properties.abbr);
          f.properties.label = v && v.temp != null ? `${Math.round(v.temp)}°` : '';
        }
        map.getSource(id)?.setData(gj);
        if (time) onAge?.(time);
      } catch { /* senza i valori restano i punti */ }
    } catch {
      toast?.('Stazioni meteo non raggiungibili ora.');
    }
    loading = false;
  }

  map.on('click', `${id}-dot`, async (e) => {
    const p = e.features?.[0]?.properties;
    if (!p) return;
    if (p.src && p.src !== 'CH') {
      new maplibregl.Popup({ closeButton: true, maxWidth: '260px', className: 'st-popup' }).setLngLat(e.features[0].geometry.coordinates).setHTML(popupHtml(p, fromProps(p))).addTo(map);
      return;
    }
    const popup = new maplibregl.Popup({ closeButton: true, maxWidth: '260px', className: 'st-popup' }).setLngLat(e.features[0].geometry.coordinates).setHTML(popupHtml(p, null).replace('Misure non disponibili ora.', 'Carico…')).addTo(map);
    let d = null;
    try { d = parseNow(await text(nowUrl(p.abbr))); } catch { /* resta null */ }
    popup.setHTML(popupHtml(p, d));
  });
  map.on('mouseenter', `${id}-dot`, () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', `${id}-dot`, () => { map.getCanvas().style.cursor = ''; });
  return { load };
}
