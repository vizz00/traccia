// traccia. — mappa per escursioni e scialpinismo.
import * as maplibregl from '../vendor/maplibre-gl.mjs';
import {
  BASES, OVERLAYS, CH_BOUNDS, DEM_URL, CONTOUR_THRESHOLDS, mergeSettings, chUrl,
} from './layers.js';
// rettangolo che contiene la Svizzera +15 km
const CH_BOUNDS_WIDE = [CH_BOUNDS[0] - 0.22, CH_BOUNDS[1] - 0.15, CH_BOUNDS[2] + 0.22, CH_BOUNDS[3] + 0.15];
import { DEM_TILE, DEM_ATTRIBUTION } from './dem.js';
import { initGita } from './gita.js';
import { initRoutePick } from './routepick.js';
import { initMyTours } from './mytours.js';
import { initDraw } from './draw.js';
import { initPoint } from './point.js';
import { initAvalancheMap } from './avalmap.js';
import { initStations } from './stations.js';
import { initSearch } from './search.js';
import { snowProtocol, snowTiles, snowState, setSnowDate, ensureSnowDate, shiftDay, isoDay, SNOW_MAXZ } from './snow.js';
import { initOffline } from './offline.js';
import { OSM_SOURCE, GLYPHS, osmGround, osmLines, osmLabels, contourLabels } from './osm-style.js';

const STORE_KEY = 'traccia-settings';
const ACCENT = '#a9d9b6';

// ---------- Impostazioni salvate ----------
function loadSettings() {
  try { return mergeSettings(JSON.parse(localStorage.getItem(STORE_KEY))); } catch { return mergeSettings(null); }
}
const settings = loadSettings();

// Il bollettino sfuma fra zoom 11 e 13: da vicino resta solo la mappa.
const avalFill = (v) => ['interpolate', ['linear'], ['zoom'], 11, ['case', ['==', ['get', 'level'], 0], v * 0.3, v], 13, 0];
const avalLine = (v) => ['interpolate', ['linear'], ['zoom'], 11, Math.min(1, v + 0.2), 13, 0];

let saveTimer = 0;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch { /* spazio pieno: pazienza */ }
  }, 300);
}

// ---------- Pendenze calcolate (in sottofondo) ----------
const slopeWorkers = [0, 1, 2].map(() => new Worker(new URL('./slope-worker.js', import.meta.url), { type: 'module' }));
let nextId = 1, rr = 0;
const pending = new Map();
for (const w of slopeWorkers) {
  w.onmessage = (e) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.error) p.reject(new Error(e.data.error)); else p.resolve({ data: e.data.data, coarse: e.data.coarse });
  };
}
function runJob(job) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    slopeWorkers[rr++ % slopeWorkers.length].postMessage({ id, job });
  });
}
maplibregl.addProtocol('snow', snowProtocol);
maplibregl.addProtocol('slope', (params) => {
  // slope://z/x/y
  const [z, x, y] = params.url.replace('slope://', '').split('/').map(Number);
  return runJob({ type: 'slope', z, x, y }).then((r) => { if (r.coarse) coarseSlope(); return r; });
});
// Rete debole: qualche tessera delle pendenze viene dal rilievo grossolano. Lo si dice e si riprova.
let coarseTimer = 0, coarseTries = 0;
function coarseSlope() {
  if (coarseTimer) return;
  toast('Rete debole: pendenze poco precise, i pendii ripidi possono sembrare più dolci.');
  coarseTimer = setTimeout(() => {
    coarseTimer = 0;
    if (navigator.onLine && coarseTries++ < 5) map.getSource('slope')?.setTiles(['slope://{z}/{x}/{y}']);
  }, 20000);
}
window.addEventListener('online', () => { coarseTries = 0; map.getSource('slope')?.setTiles(['slope://{z}/{x}/{y}']); });
// Rilievo Mapterhorn per 3D e ombreggiatura
// (fino a zoom 12 tutto il mondo; 13-14 LiDAR dove c'è, altrimenti il livello sotto ingrandito)
maplibregl.addProtocol('dem', (params) => {
  const [z, x, y] = params.url.replace('dem://', '').split('/').map(Number);
  return runJob({ type: 'dem', z, x, y });
});
// swisstopo ritagliata sul confine svizzero
maplibregl.addProtocol('ch', (params) => {
  const t = chUrl(params.url);
  if (!t) return Promise.reject(new Error('url ch non valido'));
  return runJob({ type: 'ch', ...t });
});

// ---------- Curve di livello (maplibre-contour) ----------
const demSource = new window.mlcontour.DemSource({
  url: DEM_URL, encoding: 'terrarium', maxzoom: 14, worker: true, cacheSize: 200, timeoutMs: 15000,
});
demSource.setupMaplibre(maplibregl);

// ---------- Stile della mappa ----------
// Ordine dal basso: mappa OSM (o foto Esri) + rilievo + curve, poi swisstopo ritagliata sulla
// Svizzera (che copre tutto il resto lì dentro), poi i livelli, poi i nomi sulle foto aeree.
const OSM_BASE_IDS = [];
const SAT_LABEL_IDS = [];
function baseVisibility(baseId) {
  const isOsm = BASES.find((b) => b.id === baseId).world === 'osm';
  const vis = {};
  for (const id of OSM_BASE_IDS) vis[id] = isOsm;
  for (const id of SAT_LABEL_IDS) vis[id] = !isOsm;
  for (const b of BASES) {
    if (b.world !== 'osm') vis[`${b.id}-world`] = b.id === baseId;
    b.ch.forEach((_, i) => { vis[`${b.id}-ch-${i}`] = b.id === baseId; });
  }
  return vis;
}

function buildStyle() {
  const sources = {
    osm: OSM_SOURCE,
    dem: { type: 'raster-dem', tiles: ['dem://{z}/{x}/{y}'], encoding: 'terrarium', tileSize: DEM_TILE, maxzoom: 14, attribution: DEM_ATTRIBUTION },
    'dem-hs': { type: 'raster-dem', tiles: ['dem://{z}/{x}/{y}'], encoding: 'terrarium', tileSize: DEM_TILE, maxzoom: 14 },
    slope: { type: 'raster', tiles: ['slope://{z}/{x}/{y}'], tileSize: DEM_TILE, minzoom: 11, maxzoom: 15 },
    contours: {
      type: 'vector',
      tiles: [demSource.contourProtocolUrl({ thresholds: CONTOUR_THRESHOLDS, contourLayer: 'contours', elevationKey: 'ele', levelKey: 'level' })],
      maxzoom: 15,
    },
  };
  const layers = [{ id: 'bg', type: 'background', paint: { 'background-color': '#f4f2ec' } }];
  const osmBase = [
    ...osmGround(),
    { id: 'hillshade', type: 'hillshade', source: 'dem-hs', paint: { 'hillshade-exaggeration': 0.35, 'hillshade-shadow-color': '#3d3a33', 'hillshade-highlight-color': 'rgba(255,255,255,0.5)', 'hillshade-accent-color': '#3d3a33' } },
    {
      id: 'contours', type: 'line', source: 'contours', 'source-layer': 'contours', minzoom: 10,
      paint: { 'line-color': '#a0703f', 'line-opacity': ['match', ['get', 'level'], 1, 0.75, 0.45], 'line-width': ['match', ['get', 'level'], 1, 1.1, 0.55] },
    },
    ...osmLines(),
    ...contourLabels('contours'),
    ...osmLabels(),
  ];
  for (const l of osmBase) OSM_BASE_IDS.push(l.id);
  const satLabels = osmLabels('sat', { onPhoto: true });
  for (const l of satLabels) SAT_LABEL_IDS.push(l.id);

  // foto aeree fuori dalla Svizzera (sotto tutto)
  for (const b of BASES) {
    if (b.world === 'osm') continue;
    sources[`${b.id}-world`] = { type: 'raster', tiles: b.world.tiles, tileSize: 256, maxzoom: b.world.maxzoom, attribution: b.world.attribution };
    layers.push({ id: `${b.id}-world`, type: 'raster', source: `${b.id}-world` });
  }
  layers.push(...osmBase);
  for (const b of BASES) {
    b.ch.forEach((c, i) => {
      const id = `${b.id}-ch-${i}`;
      sources[id] = { type: 'raster', tiles: c.tiles, tileSize: 256, minzoom: c.minzoom ?? 0, maxzoom: c.maxzoom, bounds: CH_BOUNDS_WIDE, attribution: '© swisstopo' };
      layers.push({ id, type: 'raster', source: id, minzoom: c.minzoom ?? 0 });
    });
  }
  for (const o of OVERLAYS) {
    const s = settings.overlays[o.id];
    const visibility = s.on ? 'visible' : 'none';
    if (o.kind === 'raster') {
      sources[o.id] = { type: 'raster', tiles: o.tiles, tileSize: 256, minzoom: o.minzoom ?? 0, maxzoom: o.maxzoom, bounds: o.bounds, attribution: o.attribution };
      layers.push({ id: o.id, type: 'raster', source: o.id, layout: { visibility }, paint: { 'raster-opacity': s.opacity } });
    } else if (o.kind === 'avalanche') {
      sources[o.id] = { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: 'Bollettini © servizi valanghe, EAWS (CC BY 4.0)' };
      const col = ['match', ['get', 'level'], 1, '#ccff66', 2, '#ffff00', 3, '#ff9900', 4, '#ff0000', 5, '#1a1a1a', '#9aa5a0'];
      layers.push({ id: `${o.id}-fill`, type: 'fill', source: o.id, layout: { visibility }, paint: { 'fill-color': col, 'fill-opacity': avalFill(s.opacity) } });
      layers.push({ id: `${o.id}-line`, type: 'line', source: o.id, layout: { visibility }, paint: { 'line-color': '#fff', 'line-width': 1, 'line-opacity': avalLine(s.opacity) } });
    } else if (o.kind === 'stations') {
      sources[o.id] = { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: 'Stazioni © MeteoSvizzera' };
      layers.push({ id: `${o.id}-dot`, type: 'circle', source: o.id, layout: { visibility }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 5, 11, 9], 'circle-color': '#ffd24a', 'circle-stroke-color': '#0b1f16', 'circle-stroke-width': 2.5, 'circle-opacity': s.opacity, 'circle-stroke-opacity': s.opacity } });
      layers.push({ id: `${o.id}-label`, type: 'symbol', source: o.id, minzoom: 6, layout: { visibility, 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 14, 'text-offset': [0, -1.3], 'text-allow-overlap': false }, paint: { 'text-color': '#fff', 'text-halo-color': '#0b1f16', 'text-halo-width': 2, 'text-opacity': s.opacity } });
    } else if (o.kind === 'snow') {
      sources[o.id] = { type: 'raster', tiles: [snowTiles(o.product, snowState.date || shiftDay(isoDay(Date.now()), -4))], tileSize: 256, maxzoom: SNOW_MAXZ, attribution: o.attribution };
      layers.push({ id: o.id, type: 'raster', source: o.id, layout: { visibility }, paint: { 'raster-opacity': s.opacity, 'raster-resampling': 'linear' } });
    } else if (o.kind === 'tours') {
      sources[o.id] = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
      layers.push({ id: o.id, type: 'line', source: o.id, layout: { visibility, 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#7a1fa2', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.2, 14, 3], 'line-opacity': s.opacity } });
    } else if (o.kind === 'slope') {
      layers.push({ id: 'slope', type: 'raster', source: 'slope', layout: { visibility }, paint: { 'raster-opacity': s.opacity, 'raster-resampling': 'linear' } });
    }
  }
  layers.push(...satLabels);

  const vis = baseVisibility(settings.base);
  for (const l of layers) {
    if (l.id in vis) l.layout = { ...(l.layout || {}), visibility: vis[l.id] ? 'visible' : 'none' };
  }
  return { version: 8, glyphs: GLYPHS, sources, layers };
}

// ---------- Mappa ----------
const map = new maplibregl.Map({
  container: 'map',
  style: buildStyle(),
  center: settings.view.center,
  zoom: settings.view.zoom,
  bearing: settings.view.bearing,
  pitch: 0,
  maxPitch: 75,
  attributionControl: { compact: true },
  hash: false,
});
// Niente gesto a due dita per il 3D: si entra solo col pulsante.
map.touchPitch.disable();
map.dragRotate.disable();
map.keyboard.disableRotation();
map.addControl(new maplibregl.ScaleControl({ maxWidth: 110, unit: 'metric' }), 'bottom-left');

// iOS (app dalla Home): l'altezza reale arriva dopo l'avvio o dopo il ritorno all'app, quindi la mappa va ridimensionata.
{
  let t;
  const fit = () => { clearTimeout(t); t = setTimeout(() => map.resize(), 60); };
  window.addEventListener('resize', fit);
  window.addEventListener('orientationchange', fit);
  window.addEventListener('pageshow', fit);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) fit(); });
  window.visualViewport?.addEventListener('resize', fit);
  new ResizeObserver(fit).observe(document.getElementById('map'));
  [300, 1000, 2500].forEach((ms) => setTimeout(fit, ms));
}

// Attribuzione chiusa (solo il pulsante "i") e sempre richiusa: non copre la scala.
const closeAttrib = () => document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
map.once('load', closeAttrib);
setTimeout(closeAttrib, 600);

// Un solo pannello aperto alla volta: quando uno si apre, chiude gli altri.
{
  const ids = ['layers-panel', 'gpx-sheet', 'gita-card', 'point-card'];
  const els = ids.map((id) => document.getElementById(id));
  const obs = new MutationObserver((muts) => {
    for (const m of muts) {
      const t = m.target;
      if (t.id === 'gpx-sheet') document.getElementById('btn-gpx').setAttribute('aria-expanded', String(!t.hidden));
      if (t.hidden) continue;
      for (const o of els) {
        if (o === t || o.hidden) continue;
        if (o.id === 'layers-panel') {
          // la scheda del punto sotto ai livelli non torna: via anche il suo segnaposto
          if (cardUnder?.id === 'point-card' && t !== cardUnder) document.getElementById('point-close')?.click();
          cardUnder = null;
          openPanel(false);
        }
        else if (o.id === 'point-card' && t.id !== 'layers-panel') document.getElementById('point-close')?.click();
        else o.hidden = true;
      }
    }
  });
  els.forEach((e) => e && obs.observe(e, { attributes: true, attributeFilter: ['hidden'] }));
}

map.on('moveend', () => {
  const c = map.getCenter();
  settings.view = { center: [+c.lng.toFixed(5), +c.lat.toFixed(5)], zoom: +map.getZoom().toFixed(2), bearing: +map.getBearing().toFixed(1) };
  saveSettings();
});

// ---------- Neve dal satellite: data delle tessere ----------
snowState.listeners.push((d) => { for (const o of OVERLAYS) if (o.kind === 'snow') map.getSource(o.id)?.setTiles([snowTiles(o.product, d)]); });
ensureSnowDate();
document.addEventListener('visibilitychange', () => { if (!document.hidden) ensureSnowDate(); });

// ---------- Pannello livelli ----------
const panel = document.getElementById('layers-panel');
const baseRow = document.getElementById('base-row');
const overlayList = document.getElementById('overlay-list');

function setBase(id) {
  settings.base = id;
  for (const [layer, on] of Object.entries(baseVisibility(id))) map.setLayoutProperty(layer, 'visibility', on ? 'visible' : 'none');
  for (const btn of baseRow.querySelectorAll('button')) btn.setAttribute('aria-pressed', String(btn.dataset.base === id));
  saveSettings();
  offline?.refresh();
}

const layerIds = (o) => (o.kind === 'avalanche' ? [`${o.id}-fill`, `${o.id}-line`] : o.kind === 'stations' ? [`${o.id}-dot`, `${o.id}-label`] : [o.id]);

function setOverlayOn(o, on) {
  settings.overlays[o.id].on = on;
  for (const id of layerIds(o)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  if (o.kind === 'avalanche' && on) avalMap.update();
  if (o.kind === 'stations' && on) stationsLayer.load();
  if (o.kind === 'tours') tours.draw();
  saveSettings();
  updateLegend();
  offline?.refresh();
}

function setOverlayOpacity(o, v) {
  settings.overlays[o.id].opacity = v;
  if (o.kind === 'stations') {
    map.setPaintProperty(`${o.id}-dot`, 'circle-opacity', v); map.setPaintProperty(`${o.id}-dot`, 'circle-stroke-opacity', v); map.setPaintProperty(`${o.id}-label`, 'text-opacity', v);
  } else if (o.kind === 'avalanche') {
    map.setPaintProperty(`${o.id}-fill`, 'fill-opacity', avalFill(v));
    map.setPaintProperty(`${o.id}-line`, 'line-opacity', avalLine(v));
  } else map.setPaintProperty(o.id, o.kind === 'tours' ? 'line-opacity' : 'raster-opacity', v);
  saveSettings();
}

// Età dei dati di ogni livello, mostrata sotto il titolo nel menu.
const ages = Object.fromEntries(OVERLAYS.filter((o) => o.age).map((o) => [o.id, o.age]));
export function setAge(id, text) {
  ages[id] = text;
  const el = document.querySelector(`[data-age="${id}"]`);
  if (el) { el.textContent = text || ''; el.hidden = !text; }
}
const shortDate = (iso) => new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso));

function renderPanel() {
  baseRow.innerHTML = '';
  for (const b of BASES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip';
    btn.dataset.base = b.id;
    btn.textContent = b.title;
    btn.setAttribute('aria-pressed', String(b.id === settings.base));
    btn.addEventListener('click', () => setBase(b.id));
    baseRow.append(btn);
  }
  overlayList.innerHTML = '';
  const lists = new Map();
  const listFor = (g) => {
    if (!lists.has(g)) {
      const h = document.createElement('h3');
      h.textContent = g;
      const ul = document.createElement('ul');
      ul.className = 'overlays';
      overlayList.append(h, ul);
      lists.set(g, ul);
    }
    return lists.get(g);
  };
  for (const o of OVERLAYS) {
    const s = settings.overlays[o.id];
    const li = document.createElement('li');
    li.className = `overlay${s.on ? ' on' : ''}`;
    li.innerHTML = `
      <div class="overlay-head">
        <i class="overlay-key key-${o.id}" aria-hidden="true"></i>
        <span class="overlay-title">${o.title}</span>
        <button type="button" class="info-btn" aria-label="Cosa mostra ${o.title}" aria-expanded="false">i</button>
        <label class="switch"><input type="checkbox" ${s.on ? 'checked' : ''} aria-label="${o.title}"><span></span></label>
      </div>
      <p class="overlay-age" data-age="${o.id}" ${ages[o.id] ? '' : 'hidden'}>${ages[o.id] || ''}</p>
      <p class="overlay-info" hidden>${o.info}${o.legend ? `<span class="legend">${o.legend.map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join('')}</span>` : ''}</p>
      <label class="opacity" ${s.on ? '' : 'hidden'}>
        <span>Opacità</span>
        <input type="range" min="5" max="100" step="5" value="${Math.round(s.opacity * 100)}" aria-label="Opacità di ${o.title}">
        <output>${Math.round(s.opacity * 100)}%</output>
      </label>`;
    if (o.kind === 'snow' && o.product === 'fsc') {
      const row = document.createElement('div');
      row.className = 'snow-date';
      row.innerHTML = '<button type="button" class="chip" data-d="-1" aria-label="Giorno prima">‹</button><span></span><button type="button" class="chip" data-d="1" aria-label="Giorno dopo">›</button>';
      const label = row.querySelector('span');
      const upd = () => {
        const d = snowState.date;
        label.textContent = d ? `Foto fino al ${new Date(d + 'T12:00:00Z').toLocaleDateString('it-IT', { day: 'numeric', month: 'short', timeZone: 'UTC' })}` : 'cerco la data…';
        row.querySelector('[data-d="1"]').disabled = !d || d >= (snowState.latest || isoDay(Date.now()));
      };
      row.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (b && snowState.date) setSnowDate(shiftDay(snowState.date, +b.dataset.d));
      });
      snowState.listeners.push(upd);
      upd();
      ensureSnowDate().then(upd);
      li.querySelector('.overlay-head').after(row);
    }
    const check = li.querySelector('input[type=checkbox]');
    const opacity = li.querySelector('.opacity');
    const range = li.querySelector('input[type=range]');
    const out = li.querySelector('output');
    const infoBtn = li.querySelector('.info-btn');
    const info = li.querySelector('.overlay-info');
    check.addEventListener('change', () => { setOverlayOn(o, check.checked); opacity.hidden = !check.checked; li.classList.toggle('on', check.checked); });
    range.addEventListener('input', () => { out.textContent = `${range.value}%`; setOverlayOpacity(o, range.value / 100); });
    infoBtn.addEventListener('click', () => {
      info.hidden = !info.hidden;
      infoBtn.setAttribute('aria-expanded', String(!info.hidden));
    });
    listFor(o.group).append(li);
  }
}

// Legenda sulla mappa: solo per i colori accesi che senza numeri non si leggono.
const legendEl = document.getElementById('map-legend');
function updateLegend() {
  const z = map.getZoom();
  const shown = OVERLAYS.filter((o) => settings.overlays[o.id].on && ((o.kind === 'slope' && z >= 11) || (o.kind === 'avalanche' && z >= 6 && z < 12.5)));
  legendEl.innerHTML = shown.map((o) => `<p>${o.legend.filter(([, t]) => /^\d/.test(t)).map(([c, t]) => `<span><i style="background:${c}"></i>${o.kind === 'avalanche' ? t[0] : t}</span>`).join('')}</p>`).join('');
  legendEl.hidden = !shown.length;
}
map.on('zoomend', updateLegend);
updateLegend();

// Il menu livelli si apre sopra la gita (o il punto) e, chiudendolo, la scheda torna com'era.
let cardUnder = null;
function openPanel(open) {
  if (open && panel.hidden) cardUnder = ['gita-card', 'point-card'].map((id) => document.getElementById(id)).find((el) => !el.hidden) || null;
  panel.hidden = !open;
  if (!open && cardUnder) { cardUnder.hidden = false; cardUnder = null; }
  document.getElementById('btn-layers').setAttribute('aria-expanded', String(open));
}
// Il fumetto di una stazione sta sulla mappa, sotto le schede: su telefono la scheda aperta si toglie finché c'è il fumetto.
// Ritorna la funzione che la rimette, se nel frattempo non si è aperto altro.
function coverCard() {
  if (!panel.hidden) openPanel(false);
  if (window.innerWidth >= 1000) return () => {};
  const el = ['gita-card', 'point-card'].map((id) => document.getElementById(id)).find((c) => !c.hidden);
  if (!el) return () => {};
  el.hidden = true;
  return () => setTimeout(() => {
    const other = ['layers-panel', 'gpx-sheet', 'gita-card', 'point-card'].some((id) => !document.getElementById(id).hidden);
    if (!other && !document.body.classList.contains('drawing')) { if (el.firstElementChild.childElementCount) el.hidden = false; } else if (el.id === 'point-card' && el.hidden) document.getElementById('point-close')?.click();
  });
}
document.getElementById('btn-layers').addEventListener('click', () => openPanel(panel.hidden));
document.getElementById('panel-close').addEventListener('click', () => openPanel(false));
// Dopo gli altri ascoltatori del tocco: così point.js vede il foglio ancora aperto e quel tocco serve solo a chiuderlo.
map.on('click', () => setTimeout(() => {
  if (!panel.hidden) openPanel(false);
  document.getElementById('gpx-sheet').hidden = true;
}));
renderPanel();
const avalMap = initAvalancheMap({ map, toast, onAge: (t) => setAge('avalanche', t ? `Bollettino pubblicato il ${shortDate(t)}` : '') });
map.once('style.load', () => avalMap.update());
initSearch({ map, maplibregl, toast, findTours: (q) => tours.search(q) });
const stationsLayer = initStations({ map, maplibregl, toast, coverCard, onAge: (t) => setAge('stations', `Misure delle ${new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(t)}`) });
map.once('style.load', () => { if (settings.overlays.stations.on) stationsLayer.load(); });

// ---------- Posizione ----------
const locBtn = document.getElementById('btn-locate');
let watchId = null;
let follow = false;
let me = null;
// Segnale perso: il punto diventa grigio (ultima posizione nota) e si continua a cercare.
let lost = false;
function setLost(v) {
  lost = v;
  if (v) gita.setPosition(null);
  me?.getElement().classList.toggle('stale', v);
}
function showMe(pos) {
  const ll = [pos.coords.longitude, pos.coords.latitude];
  if (!me) {
    const el = document.createElement('div');
    el.className = 'me-dot';
    me = new maplibregl.Marker({ element: el }).setLngLat(ll).addTo(map);
  } else me.setLngLat(ll);
  if (follow) map.easeTo({ center: ll, zoom: Math.max(map.getZoom(), 14), duration: 600 });
  follow = false;
  setLost(false);
  locBtn.classList.add('active');
  gita.setPosition(pos.coords);
}
locBtn.addEventListener('click', () => {
  if (!('geolocation' in navigator)) return toast('Posizione non disponibile su questo dispositivo.');
  follow = true;
  if (me && watchId !== null) {
    map.easeTo({ center: me.getLngLat(), zoom: Math.max(map.getZoom(), 14), duration: 600 });
    follow = false;
    return;
  }
  if (watchId === null) startWatch();
});
function startWatch() {
  watchId = navigator.geolocation.watchPosition(showMe, (err) => {
    locBtn.classList.remove('active');
    if (err.code === 1) {
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
      setLost(true);
      toast('Permesso di posizione negato. Attivalo in Impostazioni › Safari › Posizione.');
      return;
    }
    if (!lost) toast(me ? 'Segnale GPS perso: il punto grigio è l\'ultima posizione nota. Continuo a cercare.' : 'Non trovo ancora la posizione. Continuo a cercare.');
    setLost(true);
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
}
// Tornando all'app il GPS può essersi fermato: si riavvia, e il punto resta grigio finché non arriva una posizione nuova.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || watchId === null) return;
  navigator.geolocation.clearWatch(watchId);
  setLost(true);
  startWatch();
});

// ---------- 3D (solo col pulsante) ----------
const btn3d = document.getElementById('btn-3d');
let is3d = false;
btn3d.addEventListener('click', () => {
  is3d = !is3d;
  btn3d.setAttribute('aria-pressed', String(is3d));
  if (is3d) {
    map.setTerrain({ source: 'dem', exaggeration: 1.2 });
    map.setSky({ 'sky-color': '#9cc3e0', 'horizon-color': '#e8efe9', 'fog-color': '#e8efe9', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.4 });
    map.touchPitch.enable();
    map.dragRotate.enable();
    map.easeTo({ pitch: 62, zoom: Math.min(map.getZoom(), 14.5), duration: 900 });
  } else {
    map.touchPitch.disable();
    map.dragRotate.disable();
    map.easeTo({ pitch: 0, bearing: 0, duration: 700 });
    map.once('moveend', () => { if (!is3d) map.setTerrain(null); });
  }
});

// Bussola: compare solo se la mappa è ruotata; un tocco la riporta a nord.
const compass = document.getElementById('btn-compass');
const needle = compass.querySelector('svg');
function updateCompass() {
  const b = map.getBearing();
  compass.hidden = Math.abs(b) < 0.5 && map.getPitch() < 1;
  needle.style.transform = `rotate(${-b}deg)`;
}
map.on('rotate', updateCompass);
map.on('pitch', updateCompass);
compass.addEventListener('click', () => map.easeTo({ bearing: 0, duration: 500 }));
updateCompass();

// ---------- Messaggi brevi ----------
const toastEl = document.getElementById('toast');
let toastTimer = 0;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 4000);
}
window.addEventListener('offline', () => toast('Sei offline: vedi le zone scaricate e quello che hai già aperto da poco.'));

const gita = initGita({ map, maplibregl, runJob, toast });
const isOn = (id) => !!settings.overlays[id]?.on;
const tours = initMyTours({
  map, toast, runJob, gita, isOn, setAge,
  turnOn: (id) => { setOverlayOn(OVERLAYS.find((o) => o.id === id), true); renderPanel(); },
});
initRoutePick({ map, maplibregl, gita, toast, isOn, tours });
initDraw({ map, toast, openGpx: (text, name) => gita.loadText(text, name), runJob });
initPoint({ map, maplibregl, runJob });
const offline = initOffline({ map, settings, toast, runJob });

// ---------- App installabile / offline ----------
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js');
}

// Per i test e il debug.
window.__traccia = { map, settings, ACCENT };
