// Fonti delle mappe e livelli. Solo dati: nessun accesso alla mappa qui (così si può testare).

// Svizzera (rettangolo): qui la mappa di base è swisstopo.
export const CH_BOUNDS = [5.95, 45.81, 10.5, 47.81];

const SWISSTOPO = (layer, ext) =>
  `https://wmts.geo.admin.ch/1.0.0/${layer}/default/current/3857/{z}/{x}/{y}.${ext}`;

// Rilievo (quote) di tutto il mondo, formato "terrarium" (AWS, ~30 m): solo per le curve di livello.
// 3D, ombre e pendenze usano Mapterhorn (dem.js).
export const DEM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

export const TILE_HOSTS = [
  'wmts.geo.admin.ch',
  'tiles.openfreemap.org',
  'server.arcgisonline.com',
  's3.amazonaws.com',
  'sh.dataspace.copernicus.eu',
];

// Tessere swisstopo ritagliate sul confine svizzero (vedi chmask.js e slope-worker.js).
// ring: 'exact' (confine) o 'wide' (confine +3 km).
export const chTiles = (layer, ext, ring) => `ch://${layer}.${ext}/${ring}/{z}/{x}/{y}`;
export function chUrl(protocolUrl) {
  const m = /^ch:\/\/([^/]+)\.(jpeg|png)\/(exact|wide)\/(\d+)\/(\d+)\/(\d+)$/.exec(protocolUrl);
  if (!m) return null;
  const [, layer, ext, ring, z, x, y] = m;
  return { url: SWISSTOPO(layer, ext).replace('{z}', z).replace('{x}', x).replace('{y}', y), ring, z: +z, x: +x, y: +y };
}

// Mappe di base: se ne vede una alla volta. In Svizzera swisstopo (ritagliata sul confine),
// fuori la mappa OSM disegnata dall'app (world: 'osm') o le foto aeree Esri.
// Carte swisstopo: fino a zoom 15 coprono anche parecchi km oltre confine (fin dove hanno dati:
// le zone bianche vuote diventano trasparenti) e oltre si ingrandiscono; da zoom 16 la carta di
// dettaglio c'è solo in Svizzera (bianca fuori).
const swissMap = (layer) => [
  { tiles: [chTiles(layer, 'jpeg', 'wide')], maxzoom: 15 },
  { tiles: [chTiles(layer, 'jpeg', 'exact')], minzoom: 16, maxzoom: 18 },
];
export const BASES = [
  { id: 'mappa', title: 'Mappa', world: 'osm', ch: swissMap('ch.swisstopo.pixelkarte-farbe') },
  { id: 'inverno', title: 'Inverno', world: 'osm', ch: swissMap('ch.swisstopo.pixelkarte-farbe-winter') },
  {
    id: 'satellite', title: 'Satellite',
    world: { tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], maxzoom: 18, attribution: 'Foto © Esri, Maxar, Earthstar Geographics' },
    // foto swisstopo solo dentro il confine: fuori sono sgranate
    ch: [{ tiles: [chTiles('ch.swisstopo.swissimage', 'jpeg', 'exact')], maxzoom: 19 }],
  },
];

// Livelli sopra la mappa: ognuno con interruttore e opacità.
// Curve di livello e ombreggiatura non sono qui: le disegna l'app da sola fuori dalla Svizzera
// (swisstopo le ha già).
export const OVERLAYS = [
  {
    id: 'slope',
    group: 'Pendio e valanghe',
    age: 'Rilievo LiDAR 2010–2023 circa: non tiene conto della neve',
    title: 'Pendenze',
    info: "Giallo da 30°, arancio da 35°, rosso da 40°, viola oltre 45°. Calcolate dal rilievo Mapterhorn: dettaglio fino a ~2 m in Svizzera, Valle d'Aosta e Francia, 2,5–5 m nel resto delle Alpi italiane, più grossolano altrove. Senza rete, nelle zone scaricate, ~3 m. Compaiono da vicino.",
    kind: 'slope',
    legend: [['#f5e400', '30°'], ['#f39200', '35°'], ['#e30613', '40°'], ['#a64ca6', '45°+']],
    on: false,
    opacity: 0.5,
  },
  {
    id: 'avalanche',
    group: 'Pendio e valanghe',
    title: 'Bollettino valanghe',
    info: "Ogni zona ha il colore del grado più alto del bollettino di oggi. Il grado cambia con quota ed esposizione: tocca una zona per il bollettino completo. Da zoom 13 il colore sfuma. Vale per la zona, non per il singolo pendio. Fonti: EAWS, AINEVA, SLF, Météo-France e altri servizi (CC BY 4.0).",
    kind: 'avalanche',
    legend: [['#ccff66', '1 debole'], ['#ffff00', '2 moderato'], ['#ff9900', '3 marcato'], ['#ff0000', '4 forte'], ['#1a1a1a', '5 molto forte'], ['#9aa5a0', 'senza bollettino']],
    on: false,
    opacity: 0.55,
  },
  {
    id: 'stations',
    group: 'Neve e meteo',
    title: 'Stazioni meteo',
    info: "Temperatura attuale delle stazioni automatiche di MeteoSvizzera, SLF, Valle d'Aosta, Piemonte e Lombardia (le stesse di Polvere). Toccane una per neve al suolo (dove misurata), vento e raffiche. Licenze: Dati Meteo Asti CC BY 2.5 IT, Centro Funzionale VdA CC BY 4.0, Arpa Piemonte CC BY 4.0, ARPA Lombardia CC BY 4.0.",
    kind: 'stations',
    on: false,
    opacity: 1,
  },
  {
    id: 'snow',
    group: 'Neve e meteo',
    title: 'Neve dal satellite',
    info: "Azzurro dove Sentinel-2 ha visto neve (pixel 20 m, anche sotto il bosco), più intenso dove copre più terreno. Ogni punto mostra la foto più recente degli ultimi 3 giorni. Senza colore: terreno nudo o nuvole (nella gita sono distinti). Arriva con qualche giorno di ritardo: la neve di oggi non c'è. Con le frecce scegli il giorno. Fonte: Copernicus Land Monitoring Service (FSC).",
    kind: 'snow',
    product: 'fsc',
    attribution: 'Contains modified Copernicus Sentinel data / CLMS',
    on: false,
    opacity: 0.85,
  },
  {
    id: 'wetsnow',
    group: 'Neve e meteo',
    title: 'Neve bagnata (radar)',
    info: "Magenta dove il radar di Sentinel-1 vede neve bagnata: neve che fonde o presa dalla pioggia, quella delle valanghe di slittamento e delle slavine di primavera. Vede di notte e con le nuvole, a 60 m. Grigio chiaro: versanti in ombra radar, che non vede. Senza colore: neve asciutta, niente neve o bosco fitto (non si distinguono). Dato di circa 3 giorni, stessa data del livello neve. Fonte: Copernicus Land Monitoring Service (SWS).",
    kind: 'snow',
    product: 'sws',
    attribution: 'Contains modified Copernicus Sentinel data / CLMS',
    on: false,
    opacity: 0.8,
  },
  {
    id: 'ski-tour',
    group: 'Percorsi e zone',
    age: 'Aggiornato da swisstopo ogni anno',
    title: 'Itinerari scialpinistici',
    info: 'Itinerari di scialpinismo di swisstopo e CAS. Linea piena: itinerario; tratteggio: tratto con più prudenza o da fare a piedi. Solo in Svizzera.',
    kind: 'raster',
    tiles: [SWISSTOPO('ch.swisstopo-karto.skitouren', 'png')],
    minzoom: 9,
    maxzoom: 17,
    bounds: CH_BOUNDS,
    attribution: '© swisstopo, CAS',
    on: false,
    opacity: 1,
  },
  {
    id: 'my-tours',
    group: 'Percorsi e zone',
    title: 'La mia raccolta',
    info: 'Le tracce del file che hai caricato dal menu Gita. Si vedono da vicino; toccane una per aprirla come gita. Restano solo su questo dispositivo.',
    kind: 'tours',
    on: false,
    opacity: 1,
  },
  {
    id: 'wildlife',
    group: 'Percorsi e zone',
    age: 'Perimetri ufficiali UFAM, aggiornati ogni anno',
    title: 'Zone di quiete della fauna',
    info: "Zone di quiete per la fauna (Wildruhezonen) e bandite di caccia. In inverno restane fuori, o sui percorsi segnati. Fonte: UFAM. Solo in Svizzera.",
    kind: 'raster',
    tiles: [SWISSTOPO('ch.bafu.wrz-wildruhezonen_portal', 'png')],
    minzoom: 9,
    maxzoom: 17,
    bounds: CH_BOUNDS,
    attribution: '© UFAM',
    on: false,
    opacity: 0.8,
  },
  {
    id: 'paths',
    group: 'Percorsi e zone',
    age: 'Aggiornato da swisstopo ogni anno',
    title: 'Sentieri evidenziati',
    info: 'Sentieri escursionistici, alpini e di montagna di swisstopo, ben visibili sopra la mappa. Solo in Svizzera.',
    kind: 'raster',
    tiles: [SWISSTOPO('ch.swisstopo.swisstlm3d-wanderwege', 'png')],
    minzoom: 10,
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
