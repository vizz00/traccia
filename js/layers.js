// Fonti delle mappe e livelli. Solo dati: nessun accesso alla mappa qui (così si può testare).

// Svizzera (rettangolo): qui la mappa di base è swisstopo.
export const CH_BOUNDS = [5.95, 45.81, 10.5, 47.81];

const SWISSTOPO = (layer, ext) =>
  `https://wmts.geo.admin.ch/1.0.0/${layer}/default/current/3857/{z}/{x}/{y}.${ext}`;

// Rilievo (quote) di tutto il mondo, formato "terrarium". Serve per 3D, ombre, curve e pendenze.
export const DEM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
export const DEM_MAXZOOM = 15;

export const TILE_HOSTS = [
  'wmts.geo.admin.ch',
  'tile.opentopomap.org',
  'a.tile.opentopomap.org',
  'b.tile.opentopomap.org',
  'c.tile.opentopomap.org',
  'server.arcgisonline.com',
  's3.amazonaws.com',
];

// Mappe di base: se ne vede una alla volta. "ch" è disegnata sopra "world" solo in Svizzera.
export const BASES = [
  {
    id: 'mappa',
    title: 'Mappa',
    world: { tiles: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://b.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://c.tile.opentopomap.org/{z}/{x}/{y}.png'], maxzoom: 17, attribution: '© OpenStreetMap, SRTM · stile © OpenTopoMap (CC-BY-SA)' },
    ch: { tiles: [SWISSTOPO('ch.swisstopo.pixelkarte-farbe', 'jpeg')], maxzoom: 18, attribution: '© swisstopo' },
  },
  {
    id: 'inverno',
    title: 'Inverno',
    world: { tiles: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://b.tile.opentopomap.org/{z}/{x}/{y}.png', 'https://c.tile.opentopomap.org/{z}/{x}/{y}.png'], maxzoom: 17, attribution: '© OpenStreetMap, SRTM · stile © OpenTopoMap (CC-BY-SA)' },
    ch: { tiles: [SWISSTOPO('ch.swisstopo.pixelkarte-farbe-winter', 'jpeg')], maxzoom: 18, attribution: '© swisstopo' },
  },
  {
    id: 'satellite',
    title: 'Satellite',
    world: { tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], maxzoom: 18, attribution: 'Immagini © Esri, Maxar, Earthstar Geographics' },
    ch: { tiles: [SWISSTOPO('ch.swisstopo.swissimage', 'jpeg')], maxzoom: 19, attribution: '© swisstopo' },
  },
];

// Livelli sopra la mappa: ognuno con interruttore e opacità.
// kind: raster (tessere già pronte), slope (pendenze calcolate dal rilievo),
// contours (curve calcolate dal rilievo), hillshade (ombre dal rilievo).
export const OVERLAYS = [
  {
    id: 'hillshade',
    title: 'Ombreggiatura del rilievo',
    info: "Ombre del rilievo: aiutano a leggere creste, canali e valli a colpo d'occhio.",
    kind: 'hillshade',
    on: false,
    opacity: 0.45,
  },
  {
    id: 'contours',
    title: 'Curve di livello',
    info: 'Curve fitte calcolate dal rilievo (fino a ogni 10 m da vicino), più marcate ogni 50 m. Funzionano ovunque.',
    kind: 'contours',
    on: false,
    opacity: 0.7,
  },
  {
    id: 'slope',
    title: 'Pendenze',
    info: "Colora i pendii per inclinazione: giallo da 30°, arancio da 35°, rosso da 40°, viola oltre 45°. Calcolate ovunque dal rilievo (precisione ~30 m). Leggila insieme al bollettino valanghe.",
    kind: 'slope',
    on: false,
    opacity: 0.5,
  },
  {
    id: 'slope-hd',
    title: 'Pendenze HD (Svizzera)',
    info: 'Pendenze sopra 30° di swisstopo, molto precise (modello del terreno a 2 m). Solo in Svizzera.',
    kind: 'raster',
    tiles: [SWISSTOPO('ch.swisstopo.hangneigung-ueber_30', 'png')],
    maxzoom: 17,
    bounds: CH_BOUNDS,
    attribution: '© swisstopo',
    on: false,
    opacity: 0.55,
  },
  {
    id: 'ski-tour',
    title: 'Itinerari scialpinistici',
    info: 'Itinerari di scialpinismo di swisstopo / CAS. Solo in Svizzera.',
    kind: 'raster',
    tiles: [SWISSTOPO('ch.swisstopo-karto.skitouren', 'png')],
    maxzoom: 17,
    bounds: CH_BOUNDS,
    attribution: '© swisstopo, CAS',
    on: false,
    opacity: 1,
  },
  {
    id: 'paths',
    title: 'Sentieri',
    info: 'Sentieri escursionistici, alpini e di montagna di swisstopo. Solo in Svizzera.',
    kind: 'raster',
    tiles: [SWISSTOPO('ch.swisstopo.swisstlm3d-wanderwege', 'png')],
    maxzoom: 18,
    bounds: CH_BOUNDS,
    attribution: '© swisstopo',
    on: false,
    opacity: 1,
  },
];

// Soglie delle curve di livello per zoom: [curva normale, curva marcata] in metri.
export const CONTOUR_THRESHOLDS = {
  10: [200, 1000],
  11: [100, 500],
  12: [50, 250],
  13: [20, 100],
  14: [20, 100],
  15: [10, 50],
};

// Impostazioni iniziali (prima apertura): Zermatt-Cervinia.
export function defaultSettings() {
  return {
    base: 'mappa',
    view: { center: [7.7, 45.98], zoom: 12, bearing: 0 },
    overlays: Object.fromEntries(OVERLAYS.map((o) => [o.id, { on: o.on, opacity: o.opacity }])),
  };
}

// Unisce le impostazioni salvate con quelle di default: tiene solo valori validi,
// così un livello nuovo o tolto non rompe nulla.
export function mergeSettings(saved) {
  const d = defaultSettings();
  if (!saved || typeof saved !== 'object') return d;
  if (BASES.some((b) => b.id === saved.base)) d.base = saved.base;
  const v = saved.view;
  if (v && Array.isArray(v.center) && v.center.length === 2 && v.center.every(Number.isFinite) && Number.isFinite(v.zoom)) {
    d.view = { center: v.center, zoom: v.zoom, bearing: Number.isFinite(v.bearing) ? v.bearing : 0 };
  }
  for (const o of OVERLAYS) {
    const s = saved.overlays?.[o.id];
    if (!s) continue;
    if (typeof s.on === 'boolean') d.overlays[o.id].on = s.on;
    if (Number.isFinite(s.opacity)) d.overlays[o.id].opacity = Math.min(1, Math.max(0.05, s.opacity));
  }
  return d;
}
