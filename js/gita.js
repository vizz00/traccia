// Gita: apri un GPX, vedi la traccia sulla mappa, il profilo colorato per pendenza e l'analisi.
import { parseGPX } from './gpx.js';
import { resample, smooth, gainLoss, estimateHours, BANDS, bandOf, MUNTER, munterFor, kmPerBand, sections, aspectBins, SECTORS } from './track.js';

import { snowState, ensureSnowDate, snowPixels, sampleSnow, snowSummary, seenShare, SNOW_MIN_FRAC } from './snow.js';
import { RISK_STRIDE } from './risk.js';
import { classifyHazards } from './hazards.js';
import { windFor, windLoaded, TRANSPORT_KMH } from './wind.js';
import { weatherFor, weatherBody } from './weather.js';
import { bulletinForPoint, applyToTrack, noProblemsText, romeDate, dayText, zoneLabel, DANGER_COLORS } from './avalanche.js';

const STORE = 'traccia-gpx';
const WARN = '#0b2a9c';
const TRAP = '#d9480f'; // arancio scuro: terreno trappola (a lato della traccia)
const CORN = '#c2188f'; // magenta: creste e cornici (a lato della traccia)
const WIND = '#00c2d1'; // ciano: si vede anche quando i tratti coincidono con quelli del bollettino
const TERRAIN_Z = 14;
const fmtKm = (m) => `${(m / 1000).toFixed(m < 10000 ? 2 : 1).replace('.', ',')} km`;
const fmtM = (m) => `${Math.round(m)} m`;
function fmtH(h) {
  const mins = Math.round(h * 60);
  return `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, '0')}`;
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function initGita({ map, maplibregl, runJob, toast }) {
  const $ = (id) => document.getElementById(id);
  const openSheet = $('gpx-sheet'), card = $('gita-card'), body = $('gita-body');
  const fileInput = $('gpx-file'), urlInput = $('gpx-url'), btn = $('btn-gpx');
  // Basta lo stile: 'load' aspetta tutte le tessere, e con poca rete la traccia non comparirebbe.
  let mapLoaded = map.loaded();
  map.once('style.load', () => { mapLoaded = true; });
  let G = null; // gita corrente
  let limitMode = 'auto'; // 'auto' = dal bollettino; oppure 2, 3, 4 scelto a mano
  let avDay = 0; // 0 = oggi, 1 = domani
  // Sezioni a scomparsa: open = aperta, on = disegnata su mappa e profilo. Si ricordano.
  const SEC_KEY = 'traccia-sections-2';
  const SEC = { meteo: { open: false, on: true }, warn: { open: false, on: true }, wind: { open: false, on: false }, trap: { open: false, on: false }, cor: { open: false, on: false } };
  try { const sv = JSON.parse(localStorage.getItem(SEC_KEY)); for (const k in SEC) if (sv?.[k]) Object.assign(SEC[k], { open: !!sv[k].open, on: typeof sv[k].on === 'boolean' ? sv[k].on : SEC[k].on }); } catch { /* ok */ }
  const saveSec = () => { try { localStorage.setItem(SEC_KEY, JSON.stringify(SEC)); } catch { /* ok */ } };
  const CHEV = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>';
  function section(key, title, cls, body, sum = '') {
    const st = SEC[key];
    return `<div class="sec${st.open ? ' open' : ''}"><div class="sec-head">
      <button type="button" class="sec-toggle" data-sec-toggle="${key}" aria-expanded="${st.open}">${CHEV}<i class="av-key ${cls}"></i><span>${title}</span><em>${sum}</em></button>
      ${key === 'meteo' || key === 'warn' ? '' : `<button type="button" class="sw" role="switch" data-sec-on="${key}" aria-checked="${st.on}" aria-label="Mostra su mappa e profilo: ${esc(title)}"><u></u></button>`}
    </div>${st.open ? `<div class="sec-body">${body}</div>` : ''}</div>`;
  }
  let tab = 'av'; // scheda aperta: 'av' (bollettino e stime), 'wx' (meteo e neve), 'sl' (pendenze)
  const TABS = [['av', 'Valanghe'], ['wx', 'Meteo e neve'], ['sl', 'Pendenze']];
  let cursor = null; // indice del campione evidenziato
  let cursorMarker = null, startMarker = null, endMarker = null;

  // ---------- Apertura ----------
  function showSheet(open) {
    openSheet.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  }
  btn.addEventListener('click', () => {
    if (G && openSheet.hidden && card.hidden) { card.hidden = false; return; }
    if (G && openSheet.hidden) { showSheet(true); return; }
    showSheet(openSheet.hidden);
  });
  $('gpx-close').addEventListener('click', () => showSheet(false));
  $('gpx-pick').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0];
    fileInput.value = '';
    if (f) loadText(await f.text(), f.name.replace(/\.gpx$/i, ''));
  });
  $('gpx-url-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (urlInput.value.trim()) loadUrl(urlInput.value.trim());
  });
  const dropEl = $('drop-hint');
  window.addEventListener('dragover', (e) => { e.preventDefault(); dropEl.hidden = false; });
  window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) dropEl.hidden = true; });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dropEl.hidden = true;
    const f = e.dataTransfer?.files?.[0];
    if (f) loadText(await f.text(), f.name.replace(/\.gpx$/i, ''));
  });
  async function loadUrl(url) {
    try {
      toast('Scarico il GPX…');
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      loadText(await res.text(), decodeURIComponent(url.split('/').pop().split('?')[0]).replace(/\.gpx$/i, ''), url);
    } catch (err) {
      toast('Link non scaricabile, forse il sito lo blocca. Scarica il file e aprilo da File.');
    }
  }

  function loadText(text, fallbackName, persist = true) {
    let gpx;
    try { gpx = parseGPX(text); } catch (err) { return toast(err.message); }
    showSheet(false);
    if (persist) { try { localStorage.setItem(STORE, JSON.stringify({ text, name: fallbackName })); } catch { /* troppo grande */ } }
    start(gpx, fallbackName);
  }

  function fitPadding() {
    const wide = window.innerWidth >= 700;
    return wide ? { top: 70, left: 500, right: 90, bottom: 60 } : { top: 70, left: 40, right: 80, bottom: window.innerHeight * 0.58 + 24 } /* la scheda arriva al 58% */;
  }

  // ---------- Costruzione della gita ----------
  async function start(gpx, fallbackName) {
    const s = resample(gpx.points, 20);
    const hasEle = s.filter((p) => Number.isFinite(p.ele)).length > s.length * 0.9;
    const timed = gpx.points[0].time != null && gpx.points[gpx.points.length - 1].time != null;
    G = {
      name: gpx.name || fallbackName || 'Gita',
      s, d: s.map((p) => p.d), total: s[s.length - 1].d,
      gpxEle: hasEle ? smooth(s.map((p) => p.ele), 2) : null,
      ele: hasEle ? smooth(s.map((p) => p.ele), 2) : s.map(() => NaN),
      slope: s.map(() => NaN), aspect: s.map(() => NaN),
      recorded: timed ? (gpx.points[gpx.points.length - 1].time - gpx.points[0].time) / 3600000 : null,
      terrain: 'loading',
    };
    cursor = null;
    tab = 'av';
    drawOnMap();
    render();
    card.hidden = false;
    const b = G.s.reduce((a, p) => [Math.min(a[0], p.lon), Math.min(a[1], p.lat), Math.max(a[2], p.lon), Math.max(a[3], p.lat)], [180, 90, -180, -90]);
    map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: fitPadding(), duration: 800, maxZoom: 15 });
    const mine = G;
    // Con le quote nel GPX bollettino, meteo e neve non aspettano il rilievo.
    if (G.gpxEle) loadOfficial(mine);
    await loadTerrain(mine);
    if (G === mine && !G.gpxEle) loadOfficial(mine);
  }
  function loadOfficial(mine) {
    loadAvalanche(mine);
    loadSnow(mine);
    loadWeather(mine);
  }
  async function loadTerrain(mine) {
    try {
      const pts = new Float64Array(G.s.length * 2);
      G.s.forEach((p, i) => { pts[i * 2] = p.lon; pts[i * 2 + 1] = p.lat; });
      const { data, coarse } = await runJob({ type: 'sample', z: TERRAIN_Z, pts });
      if (G !== mine) return;
      G.coarse = coarse;
      const f = new Float32Array(data);
      const n = G.s.length;
      const dem = Array.from({ length: n }, (_, i) => f[i * 3]);
      G.slope = smooth(Array.from({ length: n }, (_, i) => f[i * 3 + 1]), 1);
      G.aspect = Array.from({ length: n }, (_, i) => f[i * 3 + 2]);
      if (!G.gpxEle && dem.some(Number.isFinite)) { G.ele = smooth(dem, 2); G.eleFromDem = true; }
      G.terrain = G.slope.some(Number.isFinite) ? 'ok' : 'none';
    } catch (err) {
      if (G === mine) G.terrain = 'none';
    }
    if (G !== mine) return;
    computeAv();
    drawOnMap();
    render();
    loadWind(mine);
    loadRisk(mine);
  }
  // Tornata la rete: si completa quello che mancava.
  let completing = false;
  async function complete() {
    const mine = G;
    if (!mine || completing || !navigator.onLine) return;
    const redo = mine.terrain === 'none' || mine.coarse;
    if (redo) {
      completing = true;
      try { await loadTerrain(mine); } finally { completing = false; }
      if (G !== mine) return;
    }
    const lacks = (x) => x?.status === 'error' || x?.stale;
    const again = redo && !mine.gpxEle; // senza quote nel GPX il punto più alto si conosce solo ora
    if (again || lacks(mine.av)) loadAvalanche(mine);
    if (again || lacks(mine.meteo)) loadWeather(mine);
    if (again || lacks(mine.snow)) loadSnow(mine);
    if (!redo && lacks(mine.wind)) loadWind(mine);
  }
  window.addEventListener('online', complete);
  // App riaperta il giorno dopo: "Oggi" dev'essere oggi.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (!G?.av?.day || G.av.day === romeDate(new Date(), avDay)) { complete(); return; }
    loadAvalanche(G);
    loadWeather(G);
    loadWind(G);
  });

  // ---------- Bollettino valanghe ----------
  let avSeq = 0;
  async function loadAvalanche(mine) {
    const ask = ++avSeq; // vale solo l'ultima richiesta (Oggi/Domani toccati in fretta)
    mine.av = { status: 'loading' };
    render();
    const e = mine.ele;
    let k = 0;
    e.forEach((v, i) => { if (Number.isFinite(v) && (!Number.isFinite(e[k]) || v > e[k])) k = i; });
    const p = mine.s[k];
    const day = romeDate(new Date(), avDay);
    try {
      const r = await bulletinForPoint(p.lat, p.lon, { day });
      if (G !== mine || ask !== avSeq) return;
      mine.av = !r ? { status: 'none' } : !r.bulletin ? { status: 'empty', zone: r.zone, day } : { status: 'ok', ...r };
    } catch (err) {
      if (G !== mine || ask !== avSeq) return;
      mine.av = { status: 'error' };
    }
    computeAv();
    drawOnMap();
    render();
  }
  async function loadRisk(mine) {
    if (mine.terrain !== 'ok') return;
    mine.risk = { status: 'loading' };
    render();
    try {
      const pts = new Float64Array(mine.s.length * 2);
      mine.s.forEach((p, i) => { pts[i * 2] = p.lon; pts[i * 2 + 1] = p.lat; });
      const { data, coarse } = await runJob({ type: 'risk', z: TERRAIN_Z, pts });
      if (G !== mine) return;
      mine.coarse ||= coarse;
      mine.risk = { status: 'ok', data: new Float32Array(data) };
      computeHz();
    } catch (err) {
      if (G !== mine) return;
      mine.risk = { status: 'error' };
    }
    drawOnMap();
    render();
  }
  function computeHz() {
    if (G?.risk?.status !== 'ok') { if (G) G.hz = null; return; }
    G.hz = classifyHazards(G.risk.data, G.ele, G.slope, G.wind?.status === 'ok' ? G.wind.summary : null);
  }
  async function loadWeather(mine) {
    const e = mine.ele.filter(Number.isFinite);
    if (!e.length) return;
    const top = Math.max(...e);
    const k = mine.ele.findIndex((v) => v === top);
    mine.meteo = { status: 'loading', ele: top, lat: mine.s[k].lat, lon: mine.s[k].lon };
    render();
    try {
      const r = await weatherFor(mine.s[k].lat, mine.s[k].lon, top);
      if (G !== mine) return;
      mine.meteo = { status: 'ok', ele: top, lat: mine.s[k].lat, lon: mine.s[k].lon, ...r };
    } catch (err) {
      if (G !== mine) return;
      mine.meteo = { status: 'error', ele: top };
    }
    render();
  }
  function meteoHtml() {
    const m = G.meteo;
    if (!m) return '';
    const body = m.status === 'loading' ? '<p class="gita-sub">Scarico il meteo…</p>' : m.status === 'error' ? '<p class="gita-sub">Meteo non raggiungibile ora.</p>' : weatherBody(m, m.ele, { lat: m.lat, lon: m.lon, ele: m.ele, name: G.name });
    return `<h3>Meteo a ${Math.round(m.ele)} m</h3>${body}`;
  }
  // ---------- Neve dal satellite lungo la traccia ----------
  async function loadSnow(mine) {
    mine.snow = { status: 'loading' };
    render();
    try {
      const date = snowState.date || await ensureSnowDate();
      if (!date) throw new Error('nessuna data');
      const frac = await sampleSnow(mine.s, date, snowPixels);
      if (G !== mine) return;
      if (!frac.some(Number.isFinite)) throw new Error('nessuna tessera');
      mine.snow = { status: 'ok', date, frac, sum: snowSummary(frac, mine.d, mine.ele) };
    } catch (err) {
      if (G !== mine) return;
      mine.snow = { status: 'error' };
    }
    render();
  }
  snowState.listeners.push(() => { if (G?.snow && G.snow.status !== 'loading') loadSnow(G); });
  const fmtDay = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('it-IT', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  // Solo a parole e solo dove NON c'è neve (foto Sentinel-2 degli ultimi giorni): niente colori.
  function snowHtml() {
    const n = G.snow;
    if (!n || n.status !== 'ok' || !n.sum.clear) return '';
    const km = (m) => (m / 1000).toFixed(1).replace('.', ',');
    const flag = n.frac.map((f) => (f >= 0 && f < SNOW_MIN_FRAC ? 1 : 0));
    const bare = sections(flag, G.d, G.ele, 1, 60, 40);
    if (!bare.length) return '';
    const day = fmtDay(n.date);
    const seen = seenShare(n.sum);
    const part = seen < 0.9 ? ` Il satellite ha visto solo il ${Math.max(1, Math.round(seen * 100))}% del percorso: il resto era coperto da nuvole o senza dati.` : '';
    if (n.sum.snow === 0 && !part) return `<div class="snow-note"><b>Senza neve</b><p class="gita-sub">Sul percorso il satellite non vede neve (foto del ${day}).</p></div>`;
    const items = bare.slice(0, 6).map((b) => `<li>km ${km(b.d0)} – ${km(b.d1)} · ${km(b.len)} km${Number.isFinite(b.ele0) ? ` · ${Math.round(b.ele0)}→${Math.round(b.ele1)} m` : ''}</li>`).join('');
    return `<div class="snow-note"><b>Tratti senza neve</b><ul>${items}</ul><p class="gita-sub">Dal satellite, foto del ${day}.${part}</p></div>`;
  }
  async function loadWind(mine) {
    const e = mine.ele.filter(Number.isFinite);
    if (!e.length || mine.terrain !== 'ok') { mine.wind = { status: 'none' }; return; }
    const top = Math.max(...e);
    let k = mine.ele.findIndex((v) => v === top);
    mine.wind = { status: 'loading', ele: top };
    render();
    try {
      const r = await windFor(mine.s[k].lat, mine.s[k].lon, top);
      if (G !== mine) return;
      mine.wind = { status: 'ok', ele: top, ...r };
      mine.windc = windLoaded(r.summary, mine.ele, mine.slope, mine.aspect);
      computeHz();
    } catch (err) {
      if (G !== mine) return;
      mine.wind = { status: 'error', ele: top };
    }
    drawOnMap();
    render();
  }
  function computeAv() {
    const a = G.av;
    G.avc = a?.status === 'ok' ? applyToTrack(a.bulletin, G.ele, G.slope, G.aspect, 30) : null;
  }
  // Soglia di pendenza per punto (automatica) o unica (scelta a mano).
  function limits() {
    if (limitMode !== 'auto') return MUNTER[limitMode];
    if (!G.avc) return MUNTER[3];
    return G.avc.grade.map((g) => munterFor(g ?? 3));
  }
  const autoOn = () => limitMode === 'auto' && !!G.avc;

  // ---------- Sulla mappa ----------
  const SEG_COLORS = ['#1fbf5f', '#1fbf5f', '#1fbf5f', '#f5e400', '#f39200', '#e30613', '#a64ca6'];
  function ensureLayers() {
    if (map.getSource('gita')) return;
    map.addSource('gita', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addSource('gita-trap', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addSource('gita-cor', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addSource('gita-wind', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addSource('gita-warn', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addSource('gita-seg', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'gita-wind', type: 'line', source: 'gita-wind', layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': WIND, 'line-opacity': 0.95, 'line-width': ['interpolate',['linear'],['zoom'],8,16,12,24,16,36] } });
    map.addLayer({ id: 'gita-warn', type: 'line', source: 'gita-warn', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': WARN, 'line-opacity': 0.9, 'line-width': ['interpolate',['linear'],['zoom'],8,10,12,16,16,24] } });
    const side = (id, color, off) => map.addLayer({ id, type: 'line', source: id, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': ['interpolate',['linear'],['zoom'],8,3,12,5,16,8], 'line-offset': ['interpolate',['linear'],['zoom'],8,off * 0.5,12,off,16,off * 1.6] } });
    side('gita-trap', TRAP, -9);
    side('gita-cor', CORN, 9);
    map.addLayer({ id: 'gita-casing', type: 'line', source: 'gita', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': ['interpolate',['linear'],['zoom'],8,5,12,9,16,14], 'line-opacity': 0.95 } });
    map.addLayer({ id: 'gita-line', type: 'line', source: 'gita', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1fbf5f', 'line-width': ['interpolate',['linear'],['zoom'],8,3,12,5.5,16,8.5] } });
    map.addLayer({
      id: 'gita-seg', type: 'line', source: 'gita-seg', layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': ['match', ['get', 'b'], 3, SEG_COLORS[3], 4, SEG_COLORS[4], 5, SEG_COLORS[5], 6, SEG_COLORS[6], '#1fbf5f'], 'line-width': ['interpolate',['linear'],['zoom'],8,3,12,5.5,16,8.5] },
    });
  }
  function dot(cls) {
    const el = document.createElement('div');
    el.className = cls;
    return el;
  }
  function drawOnMap() {
    const apply = () => {
      ensureLayers();
      const coords = G ? G.s.map((p) => [p.lon, p.lat]) : [];
      map.getSource('gita').setData(G ? { type: 'Feature', geometry: { type: 'LineString', coordinates: coords } } : { type: 'FeatureCollection', features: [] });
      const feats = [];
      if (G && G.terrain === 'ok') {
        for (let i = 0; i < coords.length - 1; i++) {
          const b = bandOf(Math.max(G.slope[i] || 0, G.slope[i + 1] || 0));
          if (b >= 3) feats.push({ type: 'Feature', properties: { b }, geometry: { type: 'LineString', coordinates: [coords[i], coords[i + 1]] } });
        }
      }
      const warn = [];
      if (G?.avc) {
        for (let i = 0; i < coords.length - 1; i++) {
          if (G.avc.hit[i].length || G.avc.hit[i + 1].length) warn.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [coords[i], coords[i + 1]] } });
        }
      }
      const wind = [];
      if (G?.windc && SEC.wind.on) {
        for (let i = 0; i < coords.length - 1; i++) {
          if (G.windc.on[i] || G.windc.on[i + 1]) wind.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [coords[i], coords[i + 1]] } });
        }
      }
      const pairs = (arr) => {
        const f = [];
        for (let i = 0; arr && i < coords.length - 1; i++) if (arr[i] || arr[i + 1]) f.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [coords[i], coords[i + 1]] } });
        return { type: 'FeatureCollection', features: f };
      };
      map.getSource('gita-trap').setData(pairs(G?.hz && SEC.trap.on && G.hz.trap.map((v, i) => v || G.hz.runout[i])));
      map.getSource('gita-cor').setData(pairs(SEC.cor.on ? G?.hz?.cornice : null));
      map.getSource('gita-wind').setData({ type: 'FeatureCollection', features: wind });
      map.getSource('gita-warn').setData({ type: 'FeatureCollection', features: warn });
      map.getSource('gita-seg').setData({ type: 'FeatureCollection', features: feats });
      for (const m of [startMarker, endMarker]) m?.remove();
      startMarker = endMarker = null;
      if (G) {
        startMarker = new maplibregl.Marker({ element: dot('gita-pin gita-start') }).setLngLat(coords[0]).addTo(map);
        endMarker = new maplibregl.Marker({ element: dot('gita-pin gita-end') }).setLngLat(coords[coords.length - 1]).addTo(map);
      }
    };
    if (mapLoaded) apply(); else map.once('style.load', apply);
  }
  function setCursor(i) {
    cursor = i;
    if (i == null) { cursorMarker?.remove(); cursorMarker = null; } else {
      const p = G.s[i];
      if (!cursorMarker) cursorMarker = new maplibregl.Marker({ element: dot('gita-cursor') }).setLngLat([p.lon, p.lat]).addTo(map);
      else cursorMarker.setLngLat([p.lon, p.lat]);
    }
    updateReadout();
  }

  // ---------- Pannello ----------
  const stats = () => {
    const up = gainLoss(G.ele, 3);
    const hours = estimateHours(G.total, up.up, up.down);
    const e = G.ele.filter(Number.isFinite);
    return { ...up, hours, min: Math.min(...e), max: Math.max(...e), hasEle: e.length > 0 };
  };

  function render() {
    if (!G) { card.hidden = true; return; }
    const st = stats();
    const loading = G.terrain === 'loading';
    let html = `
      <div class="gita-head">
        <h2>${esc(G.name)}</h2>
        <button type="button" class="icon-btn" id="gita-fold" aria-label="Riduci" aria-expanded="${!card.classList.contains('folded')}">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
        </button>
        <button type="button" class="icon-btn" id="gita-close" aria-label="Chiudi la gita">
          <svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
      </div>
      <div class="gita-stats">
        <div><b>${fmtKm(G.total)}</b><span>distanza</span></div>
        <div><b>${st.hasEle ? '+' + fmtM(st.up) : '–'}</b><span>salita</span></div>
        <div><b>${st.hasEle ? (st.down >= 1 ? '−' : '') + fmtM(Math.abs(st.down)) : '–'}</b><span>discesa</span></div>
        <div><b>${st.hasEle ? fmtH(st.hours) : '–'}</b><span>tempo circa</span></div>
      </div>
      <p class="gita-sub">${st.hasEle ? `Quota ${fmtM(st.min)} – ${fmtM(st.max)}${G.eleFromDem ? ' (dal rilievo, il GPX non ha quote)' : ''}` : 'Il GPX non ha quote e il rilievo non è disponibile.'}${G.recorded ? ` · registrato: ${fmtH(G.recorded)}` : ''}</p>
      <div class="gita-profile" id="gita-profile"><svg id="gita-svg" role="img" aria-label="Profilo altimetrico colorato per pendenza"></svg><div class="gita-readout" id="gita-readout">Scorri sul profilo per vedere quota e pendenza</div></div>`;
    if (loading) html += '<p class="gita-sub">Calcolo le pendenze dal rilievo…</p>';
    else if (G.terrain === 'none') html += '<p class="gita-sub">Pendenze non disponibili (rilievo non raggiungibile o fuori copertura). Riprova con la rete.</p>';
    // Sopra le schede: vale per il profilo, le stime e le pendenze.
    else if (G.coarse) html += '<p class="gita-sub"><b>Rilievo poco preciso:</b> la rete non ha risposto e le pendenze possono essere sottostimate.</p>';
    html += tabsHtml();
    body.innerHTML = html;
    $('gita-close').addEventListener('click', clearGita);
    const fold = $('gita-fold');
    fold.addEventListener('click', () => {
      const folded = card.classList.toggle('folded');
      fold.setAttribute('aria-expanded', String(!folded));
      fitProfile();
    });
    drawProfile();
    bindAnalysis();
    updateReadout();
  }

  // Bollettino, meteo e neve non dipendono dal rilievo: si vedono anche mentre si carica o se manca.
  function tabsHtml() {
    const ok = G.terrain === 'ok';
    const need = (what) => `<p class="gita-sub">${G.terrain === 'loading' ? 'Aspetto il rilievo…' : what}</p>`;
    return `
      <div class="chips gita-tabs" role="group" aria-label="Sezioni della gita">${TABS.map(([k, t]) => `<button type="button" class="chip" data-tab="${k}" aria-pressed="${k === tab}">${t}</button>`).join('')}</div>
      ${tab === 'av' ? bulletinHtml() + (ok ? estimates() : '') : tab === 'wx' ? (meteoHtml() || need('Senza le quote niente meteo.')) + snowHtml() : ok ? slopesHtml() : need('Senza il rilievo niente pendenze.')}`;
  }
  function slopesHtml() {
    const km = kmPerBand(G.slope, G.d);
    const lim = limits();
    const secs = sections(G.slope, G.d, G.ele, lim);
    const bins = aspectBins(G.slope, G.aspect, G.d, 30);
    const binsMax = Math.max(...bins);
    const steep = km.slice(3).reduce((a, b) => a + b, 0);
    return `
      <h3>Pendenza del terreno</h3>
      <div class="gita-grid">
        ${BANDS.slice(3).map((b, i) => `<div class="gita-km"><i style="background:${b.color}"></i><span>${b.label}</span><b>${km[i + 3].toFixed(2).replace('.', ',')} km</b></div>`).join('')}
      </div>
      <p class="gita-sub">${steep > 0 ? `${steep.toFixed(2).replace('.', ',')} km su ${(G.total / 1000).toFixed(2).replace('.', ',')} sopra i 30° (pendenza del terreno, non della traccia).` : 'Nessun tratto sopra i 30°.'}</p>
      <h4>Riduzione elementare (Munter)</h4>
      <div class="chips" role="group" aria-label="Grado di pericolo">
        <button type="button" class="chip" data-grade="auto" aria-pressed="${limitMode === 'auto'}">Auto${G.avc ? '' : ' (grado 3)'}</button>
        ${[2, 3, 4].map((g) => `<button type="button" class="chip" data-grade="${g}" aria-pressed="${g === limitMode}">Grado ${g} · ≥${MUNTER[g]}°</button>`).join('')}
      </div>
      <p class="gita-sub">${autoOn() ? 'La soglia segue il grado del bollettino alla quota di ogni punto (35° dove è 3 Marcato, 30° dove è 4 Forte…).' : limitMode === 'auto' ? 'Senza bollettino si usa il grado 3: scegli tu il grado se serve.' : 'Soglia scelta a mano.'}</p>
      ${secs.length ? `<ul class="gita-secs">${secs.map((s, i) => `
        <li><button type="button" data-sec="${i}">
          <b>km ${(s.d0 / 1000).toFixed(1).replace('.', ',')} – ${(s.d1 / 1000).toFixed(1).replace('.', ',')}</b>
          <span>${fmtM(s.len)} · max ${Math.round(s.max)}° · ${Number.isFinite(s.ele0) ? `${Math.round(s.ele0)}→${Math.round(s.ele1)} m` : ''}${autoOn() ? ` · soglia ${Math.round(Math.min(...lim.slice(s.i0, s.i1 + 1)))}°` : ''}</span>
        </button></li>`).join('')}</ul>`
        : `<p class="gita-sub">Nessun tratto lungo almeno 30 m sopra la soglia.</p>`}
      <h4>Esposizione dei pendii sopra 30°</h4>
      ${binsMax > 0 ? `<div class="gita-aspect" role="img" aria-label="Esposizione">${bins.map((v, i) => `
        <div><u style="height:${Math.max(3, (v / binsMax) * 100)}%"></u><span>${SECTORS[i]}</span><em>${Math.round(v)} m</em></div>`).join('')}</div>`
        : '<p class="gita-sub">Nessun pendio sopra 30° lungo la traccia.</p>'}
      <p class="gita-note">Calcolato dal rilievo Mapterhorn (LiDAR dove c'è). Non sostituisce il bollettino né la valutazione sul posto.</p>`;
  }

  function warnSections() {
    if (!G.avc) return [];
    const flag = G.avc.hit.map((h) => (h.length ? 1 : 0));
    return sections(flag, G.d, G.ele, 1, 30, 25).map((s) => {
      const ks = new Set();
      for (let i = s.i0; i <= s.i1; i++) G.avc.hit[i]?.forEach((k) => ks.add(k));
      return { ...s, ks: [...ks] };
    });
  }
  const secOf = (arr, minLen = 40, gap = 15) => sections(arr, G.d, G.ele, 1, minLen, gap).map((s) => ({ ...s, max: Math.max(...G.slope.slice(s.i0, s.i1 + 1).filter(Number.isFinite)) }));
  function hazardSections() {
    if (!G.hz) return { trap: [], cor: [] };
    return { trap: secOf(G.hz.trap.map((v, i) => v || G.hz.runout[i])), cor: secOf(G.hz.cornice) };
  }
  function terrainHtml() {
    const r = G.risk;
    if (!r) return '';
    const msg = (t) => `<p class="gita-sub">${t}</p>`;
    if (r.status === 'loading') return section('trap', 'Terreno trappola', 'av-trap', msg('Leggo il rilievo attorno alla traccia…'), '…') + section('cor', 'Creste e cornici', 'av-cor', msg('Leggo il rilievo attorno alla traccia…'), '…');
    if (r.status === 'error' || !G.hz) return section('trap', 'Terreno trappola', 'av-trap', msg('Rilievo attorno alla traccia non disponibile.')) + section('cor', 'Creste e cornici', 'av-cor', msg('Rilievo attorno alla traccia non disponibile.'));
    const hz = hazardSections();
    const item = (s, attr, i, extra) => `<li><button type="button" ${attr}="${i}"><b>km ${(s.d0 / 1000).toFixed(1).replace('.', ',')} – ${(s.d1 / 1000).toFixed(1).replace('.', ',')}</b><span>${fmtM(s.len)}${Number.isFinite(s.ele0) ? ` · ${Math.round(s.ele0)}→${Math.round(s.ele1)} m` : ''}${extra}</span></button></li>`;
    const kind = (s) => { let a = 0, b = 0; for (let i = s.i0; i <= s.i1; i++) { a += G.hz.trap[i]; b += G.hz.runout[i]; } return a >= b ? 'canale o conca sotto pendii ripidi' : 'arrivo di valanghe sotto pendii ripidi'; };
    const note = '<p class="gita-note">Stima dal rilievo (10 m, raggio 250 m): più affidabile dove c\'è il LiDAR. Non vede grandezza delle cornici, né canali stretti o rocce.</p>';
    const trap = (hz.trap.length
      ? `<p class="gita-sub">Tratti in canale o conca, o dolci ai piedi di pendii ≥30°: una valanga qui si ferma e si accumula (arancio a sinistra della traccia).</p><ul class="gita-secs">${hz.trap.map((s, i) => item(s, 'data-trap', i, ' · ' + kind(s))).join('')}</ul>`
      : '<p class="gita-sub">Nessun tratto in canale, conca o arrivo di valanghe.</p>') + note;
    const w = G.wind?.status === 'ok' && G.wind.summary.total >= 150;
    const cor = (hz.cor.length
      ? `<p class="gita-sub">Tratti su una cresta con un lato ripido, o sotto una cresta (magenta a destra della traccia). ${w ? 'Solo dove il lato è sottovento rispetto al vento di questi giorni.' : 'Senza vento recente significativo: sono tutti i lati, non solo sottovento.'}</p><ul class="gita-secs">${hz.cor.map((s, i) => item(s, 'data-cor', i, ' · ' + (G.hz.cornice.slice(s.i0, s.i1 + 1).includes(1) ? 'sulla cresta: possibili cornici' : 'sotto una cresta: crollo di cornici'))).join('')}</ul>`
      : '<p class="gita-sub">Nessun tratto su creste o sotto creste con cornici probabili.</p>') + note;
    const n = (k) => (k ? `${k} ${k === 1 ? 'tratto' : 'tratti'}` : 'nessuno');
    return section('trap', 'Terreno trappola', 'av-trap', trap, n(hz.trap.length)) + section('cor', 'Creste e cornici', 'av-cor', cor, n(hz.cor.length));
  }
  function windSections() {
    if (!G.windc) return [];
    return sections(G.windc.on, G.d, G.ele, 1, 30, 25).map((s) => ({ ...s, max: Math.max(...G.slope.slice(s.i0, s.i1 + 1).filter(Number.isFinite)) }));
  }
  const SECS8 = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  const SEC_FROM = { N: 'nord', NE: 'nord-est', E: 'est', SE: 'sud-est', S: 'sud', SO: 'sud-ovest', O: 'ovest', NO: 'nord-ovest' };
  function windHtml() {
    const w = G.wind;
    if (!w || w.status === 'none') return '';
    let sum = '…';
    if (w.status === 'error') sum = 'non disponibile';
    else if (w.status === 'ok') sum = w.summary.total < 150 ? 'vento debole' : `da ${SEC_FROM[w.summary.from]} · ${windSections().length} tratti`;
    return section('wind', 'Accumuli da vento', 'av-dash', windBody(), sum);
  }
  function windBody() {
    const w = G.wind;
    let h = '';
    if (w.status === 'loading') return h + '<p class="gita-sub">Scarico il vento degli ultimi 3 giorni…</p>';
    if (w.status === 'error') return h + '<p class="gita-sub">Vento non raggiungibile ora.</p>';
    const sm = w.summary;
    const secs = windSections();
    h += sm.total < 150
      ? `<p class="gita-sub">Negli ultimi 3 giorni il vento in quota (circa ${Math.round(w.ele)} m) è stato debole: massimo ${Math.round(sm.max)} km/h, ${sm.strongHours} h sopra ${TRANSPORT_KMH} km/h. Accumuli poco probabili.</p>`
      : `<p class="gita-sub">Ultime 72 h a circa ${Math.round(w.ele)} m: vento prevalente da ${SEC_FROM[sm.from]}, massimo ${Math.round(sm.max)} km/h, ${sm.strongHours} h sopra ${TRANSPORT_KMH} km/h${w.stale ? ' (dati salvati, non aggiornati)' : ''}. Accumuli probabili sui pendii ≥30° rivolti a ${SEC_FROM[SECS8[(SECS8.indexOf(sm.from) + 4) % 8]]} (sottovento), sopra 1800 m.</p>`;
    if (sm.total >= 150) {
      h += secs.length
        ? `<ul class="gita-secs">${secs.map((s, i) => `<li><button type="button" data-wind="${i}"><b>km ${(s.d0 / 1000).toFixed(1).replace('.', ',')} – ${(s.d1 / 1000).toFixed(1).replace('.', ',')}</b><span>${fmtM(s.len)} · max ${Math.round(s.max)}° · ${Number.isFinite(s.ele0) ? `${Math.round(s.ele0)}→${Math.round(s.ele1)} m` : ''}</span></button></li>`).join('')}</ul>`
        : '<p class="gita-sub">Nessun tratto della traccia su pendii sottovento ≥30°.</p>';
    }
    return h + '<p class="gita-note">Vento del modello meteo, non misurato. Non vede creste, cornici né dove la neve si è davvero depositata.</p>';
  }
  // Il bollettino è un dato ufficiale, non una stima: sempre aperto e sempre disegnato.
  // Le tre sezioni stimate, sotto un'unica intestazione.
  function estimates() {
    const html = windHtml() + terrainHtml();
    return html ? `<h3>Stime</h3><p class="gita-sub">Calcolate dal vento del modello meteo e dal rilievo: non sono dati ufficiali.</p>${html}` : '';
  }
  function bulletinHtml() {
    return '<h3>Bollettino valanghe</h3>' + bulletinBody();
  }
  function bulletinBody() {
    const a = G.av;
    const dayBtns = `<div class="chips" role="group" aria-label="Giorno">${[0, 1].map((n) => `<button type="button" class="chip" data-day="${n}" aria-pressed="${n === avDay}">${n ? 'Domani' : 'Oggi'}</button>`).join('')}</div>`;
    let h = '';
    if (!a || a.status === 'loading') return h + '<p class="gita-sub">Cerco il bollettino della zona…</p>' + dayBtns;
    if (a.status === 'none') return h + '<p class="gita-sub">Nessun bollettino EAWS qui: scegli tu il grado nella scheda Pendenze.</p>';
    if (a.status === 'error') return h + `<p class="gita-sub">Bollettino non raggiungibile ora. Scegli tu il grado nella scheda Pendenze.</p>${dayBtns}`;
    if (a.status === 'empty') return h + `<p class="gita-sub">Bollettino di ${esc(a.zone?.name ? a.zone.name : a.zone.id)} non ancora pubblicato per ${avDay ? 'domani' : 'oggi'}.</p>${dayBtns}`;
    const b = a.bulletin;
    const zoneName = b.zoneName || a.zone.name || a.zone.id;
    const badge = (r) => { const c = DANGER_COLORS[r.level] || ['#2a4a3a', '#fff']; return `<i class="av-lvl" style="background:${c[0]};color:${c[1]}">${r.level ?? '–'}${esc(r.sub || '')}</i>`; };
    const rows = b.periods.map((p) => `
      ${b.periods.length > 1 ? `<p class="gita-sub av-per">${esc(p.label)}</p>` : ''}
      ${p.rows.map((r) => `<div class="av-row">${badge(r)}<span><b>${esc(r.label)}</b> ${esc(r.where)}</span></div>`).join('')}`).join('');
    const probs = G.avc?.problems || [];
    h += `${dayBtns}
      <p class="gita-sub"><b>${esc(zoneLabel(zoneName))}</b> · ${esc(dayText(a.day))}${a.stale ? ' · copia salvata, non aggiornata' : ''}</p>
      ${rows}
      ${b.headline[0] ? `<p class="gita-sub">${esc(b.headline[0])}</p>` : ''}
      ${probs.length ? `<h4>Problemi valanghivi</h4><ul class="av-probs">${probs.map((p) => `<li><b>${esc(p.label)}</b>${p.period ? ` (${esc(p.period)})` : ''} <span>${esc(p.where)}${p.aspects ? ' · ' + esc(p.aspects) : ''}${p.size ? ' · valanghe ' + esc(p.size) : ''}</span></li>`).join('')}</ul>` : `<p class="gita-sub">${noProblemsText(b)}</p>`}`;
    const w = warnSections();
    if (probs.length && G.terrain === 'ok') {
      const wb = w.length
        ? `<p class="gita-sub">Tratti con pendenza ≥30° su esposizione e quota dei problemi (evidenziati in blu scuro sulla mappa).</p><ul class="gita-secs">${w.map((s, i) => `
          <li><button type="button" data-warn="${i}"><b>km ${(s.d0 / 1000).toFixed(1).replace('.', ',')} – ${(s.d1 / 1000).toFixed(1).replace('.', ',')}</b>
          <span>${fmtM(s.len)} · ${Number.isFinite(s.ele0) ? `${Math.round(s.ele0)}→${Math.round(s.ele1)} m · ` : ''}${s.ks.map((k) => esc(probs[k].label)).join(', ')}</span></button></li>`).join('')}</ul>`
        : '<p class="gita-sub">Nessun tratto della traccia cade sui pendii segnalati.</p>';
      h += section('warn', 'Tratti sui pendii segnalati', '', wb, w.length ? String(w.length) : '0');
    }
    h += `<p class="gita-note">Fonte: ${esc(b.provider || 'servizio valanghe ufficiale')} via EAWS (CC BY 4.0), pubblicato ${b.publicationTime ? esc(new Date(b.publicationTime).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })) : ''}. Quota del limite del bosco stimata a 2000 m. Controlla sempre il bollettino completo.</p>`;
    return h;
  }

  // Cambiata scheda, si riparte dal suo inizio. La riga è "sticky": per sapere dov'è davvero la si stacca un attimo.
  function toTabTop() {
    const t = body.querySelector('.gita-tabs');
    t.style.position = 'static';
    const y = t.offsetTop - 64;
    t.style.position = '';
    if (card.scrollTop > y) card.scrollTop = y;
  }
  function bindAnalysis() {
    body.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; render(); toTabTop(); }));
    body.querySelectorAll('[data-grade]').forEach((b) => b.addEventListener('click', () => { limitMode = b.dataset.grade === 'auto' ? 'auto' : +b.dataset.grade; const y = body.scrollTop; render(); body.scrollTop = y; }));
    body.querySelectorAll('[data-sec-toggle]').forEach((b) => b.addEventListener('click', () => { const k = b.dataset.secToggle; SEC[k].open = !SEC[k].open; saveSec(); const y = body.scrollTop; render(); body.scrollTop = y; }));
    body.querySelectorAll('[data-sec-on]').forEach((b) => b.addEventListener('click', () => { const k = b.dataset.secOn; SEC[k].on = !SEC[k].on; saveSec(); const y = body.scrollTop; drawOnMap(); render(); body.scrollTop = y; }));
    body.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => { avDay = +b.dataset.day; loadAvalanche(G); }));
    if (G.terrain !== 'ok') return;
    const secs = sections(G.slope, G.d, G.ele, limits());
    const warns = warnSections();
    const winds = windSections();
    const hzs = hazardSections();
    body.querySelectorAll('[data-sec], [data-warn], [data-wind], [data-trap], [data-cor]').forEach((b) => b.addEventListener('click', () => {
      const s = b.dataset.trap != null ? hzs.trap[+b.dataset.trap] : b.dataset.cor != null ? hzs.cor[+b.dataset.cor] : b.dataset.wind != null ? winds[+b.dataset.wind] : b.dataset.warn != null ? warns[+b.dataset.warn] : secs[+b.dataset.sec];
      const part = G.s.slice(s.i0, s.i1 + 1);
      const bb = part.reduce((a, p) => [Math.min(a[0], p.lon), Math.min(a[1], p.lat), Math.max(a[2], p.lon), Math.max(a[3], p.lat)], [180, 90, -180, -90]);
      map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: { ...fitPadding(), top: 90 }, maxZoom: 16, duration: 700 });
      setCursor(Math.round((s.i0 + s.i1) / 2));
    }));
  }

  // Profilo: colonne colorate per fascia di pendenza.
  let geo = null;
  let drawnW = 0; // larghezza vera all'ultimo disegno: 0 = la scheda era nascosta o ridotta
  function drawProfile() {
    const svg = $('gita-svg');
    if (!svg) return;
    drawnW = svg.parentElement.clientWidth;
    const W = Math.max(260, drawnW), H = 150, L = 38, Rr = 6, T = 8, B = 18;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('width', W); svg.setAttribute('height', H);
    const e = G.ele.filter(Number.isFinite);
    if (!e.length) { svg.innerHTML = '<text x="10" y="40" fill="#9cbfa9" font-size="12">Nessuna quota disponibile</text>'; geo = null; return; }
    let lo = Math.min(...e), hi = Math.max(...e);
    if (hi - lo < 40) { const m = (hi + lo) / 2; lo = m - 20; hi = m + 20; }
    const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
    const x = (d) => L + (d / G.total) * (W - L - Rr);
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const base = H - B;
    const paths = BANDS.map(() => '');
    let last = G.ele.findIndex(Number.isFinite);
    for (let i = last + 1; i < G.s.length; i++) {
      if (!Number.isFinite(G.ele[i])) continue;
      const b = G.terrain === 'ok' ? Math.max(0, bandOf(Math.max(G.slope[last] || 0, G.slope[i] || 0))) : 1;
      paths[b] += `M${x(G.d[last]).toFixed(1)} ${base}V${y(G.ele[last]).toFixed(1)}L${x(G.d[i]).toFixed(1)} ${y(G.ele[i]).toFixed(1)}V${base}Z`;
      last = i;
    }
    let warnBars = '';
    if (G.avc) {
      // Filo bianco sopra la striscia: il blu scuro da solo non si stacca dal fondo verde.
      for (let i = 0; i < G.s.length - 1; i++) {
        if (G.avc.hit[i].length) warnBars += `<rect x="${(x(G.d[i]) - 1).toFixed(1)}" y="${base - 6.5}" width="${(x(G.d[i + 1]) - x(G.d[i]) + 2).toFixed(1)}" height="6.5" fill="#fff"/>`;
      }
      for (let i = 0; i < G.s.length - 1; i++) {
        if (G.avc.hit[i].length) warnBars += `<rect x="${x(G.d[i]).toFixed(1)}" y="${base - 5}" width="${Math.max(1, x(G.d[i + 1]) - x(G.d[i]) + 0.4).toFixed(1)}" height="5" fill="${WARN}"/>`;
      }
    }
    if (G.windc && SEC.wind.on) {
      for (let i = 0; i < G.s.length - 1; i++) {
        if (G.windc.on[i]) warnBars += `<rect x="${x(G.d[i]).toFixed(1)}" y="${base - 11}" width="${Math.max(1, x(G.d[i + 1]) - x(G.d[i]) + 0.4).toFixed(1)}" height="5" fill="${WIND}"/>`;
      }
    }
    if (G.hz) {
      const rowBars = (arr, y, color) => {
        let o = '';
        for (let i = 0; i < G.s.length - 1; i++) if (arr[i]) o += `<rect x="${x(G.d[i]).toFixed(1)}" y="${y}" width="${Math.max(1, x(G.d[i + 1]) - x(G.d[i]) + 0.4).toFixed(1)}" height="5" fill="${color}"/>`;
        return o;
      };
      if (SEC.trap.on) warnBars += rowBars(G.hz.trap.map((v, i) => v || G.hz.runout[i]), base - 17, TRAP);
      if (SEC.cor.on) warnBars += rowBars(G.hz.cornice, base - 23, CORN);
    }
    const nice = [0.5, 1, 2, 5, 10, 20, 25, 50].find((s) => G.total / 1000 / s <= 6) || 50;
    let ticks = '';
    for (let k = 0; k * nice * 1000 <= G.total; k++) {
      const tx = x(k * nice * 1000);
      ticks += `<line x1="${tx}" x2="${tx}" y1="${base}" y2="${base + 4}" stroke="#9cbfa9"/><text x="${tx}" y="${H - 3}" fill="#9cbfa9" font-size="10" text-anchor="${k === 0 ? 'start' : 'middle'}">${k * nice}${k === 0 ? ' km' : ''}</text>`;
    }
    svg.innerHTML =
      paths.map((d, i) => d ? `<path d="${d}" fill="${BANDS[i].color}" stroke="${BANDS[i].color}" stroke-width=".6" ${G.terrain === 'ok' ? '' : 'opacity=".55"'}/>` : '').join('') +
      `<text x="${L - 4}" y="${y(hi - pad) + 4}" fill="#9cbfa9" font-size="10" text-anchor="end">${Math.round(hi - pad)}</text>
       <text x="${L - 4}" y="${y(lo + pad) + 3}" fill="#9cbfa9" font-size="10" text-anchor="end">${Math.round(lo + pad)}</text>
       <line x1="${L}" x2="${W - Rr}" y1="${base}" y2="${base}" stroke="#23503a"/>${ticks}
       ${warnBars}
       <line id="gita-cur" x1="0" x2="0" y1="${T}" y2="${base}" stroke="#fff" stroke-width="1.5" visibility="hidden"/>`;
    geo = { x, W, L, Rr };
    const pr = $('gita-profile');
    const move = (ev) => {
      const r = svg.getBoundingClientRect();
      const px = (ev.clientX - r.left) * (W / r.width);
      const d = Math.min(G.total, Math.max(0, ((px - L) / (W - L - Rr)) * G.total));
      let i = Math.round((d / G.total) * (G.s.length - 1));
      i = Math.min(G.s.length - 1, Math.max(0, i));
      setCursor(i);
    };
    pr.onpointerdown = (ev) => { pr.setPointerCapture(ev.pointerId); move(ev); pr.onpointermove = move; };
    pr.onpointerup = pr.onpointercancel = () => { pr.onpointermove = null; };
  }
  function updateReadout() {
    const r = $('gita-readout'), cur = $('gita-cur');
    if (!r) return;
    if (cursor == null || !G) { r.textContent = 'Scorri sul profilo per vedere quota e pendenza'; if (cur) cur.setAttribute('visibility', 'hidden'); return; }
    if (cur && geo) { const px = geo.x(G.d[cursor]); cur.setAttribute('x1', px); cur.setAttribute('x2', px); cur.setAttribute('visibility', 'visible'); }
    const sl = G.slope[cursor], asp = G.aspect[cursor];
    r.innerHTML = `<b>km ${(G.d[cursor] / 1000).toFixed(2).replace('.', ',')}</b>` +
      (Number.isFinite(G.ele[cursor]) ? ` · ${Math.round(G.ele[cursor])} m` : '') +
      (Number.isFinite(sl) ? ` · pendio ${Math.round(sl)}°${Number.isFinite(asp) ? ' ' + SECTORS[Math.round(asp / 45) % 8] : ''}` : '');
  }
  // Il profilo si ridisegna quando cambia la larghezza, anche se la scheda torna in vista dopo i Livelli.
  function fitProfile() {
    const w = $('gita-profile')?.clientWidth;
    if (!G || !w || w === drawnW) return;
    drawProfile();
    updateReadout();
  }
  new ResizeObserver(fitProfile).observe(body);

  function clearGita() {
    G = null; cursor = null;
    cursorMarker?.remove(); cursorMarker = null;
    drawOnMap();
    card.hidden = true;
    try { localStorage.removeItem(STORE); } catch { /* ok */ }
  }

  // ---------- Avvio: link ?gpx=… oppure ultima gita ----------
  const q = new URLSearchParams(location.search).get('gpx');
  if (q) loadUrl(q);
  else {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE));
      if (saved?.text) loadText(saved.text, saved.name, false);
    } catch { /* niente */ }
  }

  // Apre come gita un percorso già noto: points = [{lat, lon, ele?}]
  function openPoints(points, name) {
    if (!points || points.length < 2) return toast('Percorso troppo corto.');
    showSheet(false);
    start({ name, points }, name);
  }

  return { loadText, loadUrl, openPoints, clearGita, get state() { return G; } };
}
