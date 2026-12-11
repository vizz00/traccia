// Mappa fuori dalla Svizzera: dati OpenStreetMap (OpenFreeMap, schema OpenMapTiles),
// disegnata chiara e sobria, vicina allo stile swisstopo. Funzioni pure: restituiscono livelli MapLibre.

export const OSM_SOURCE = { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '© OpenStreetMap · OpenFreeMap' };
export const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
const FONT = ['Noto Sans Regular'];
const FONT_IT = ['Noto Sans Italic'];
const FONT_B = ['Noto Sans Bold'];

const z = (stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops.flat()];

// Riempimenti e linee sotto il rilievo.
export function osmGround(p = 'osm') {
  const s = 'osm';
  return [
    { id: `${p}-landcover-wood`, type: 'fill', source: s, 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'wood'], paint: { 'fill-color': '#d3e4c4' } },
    { id: `${p}-landcover-grass`, type: 'fill', source: s, 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['grass', 'farmland']]], paint: { 'fill-color': '#e9eedc', 'fill-opacity': 0.7 } },
    { id: `${p}-landcover-rock`, type: 'fill', source: s, 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['rock', 'sand']]], paint: { 'fill-color': '#e9e5dc' } },
    { id: `${p}-landcover-ice`, type: 'fill', source: s, 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'ice'], paint: { 'fill-color': '#eef6fb', 'fill-outline-color': '#8fc3e6' } },
    { id: `${p}-landuse-town`, type: 'fill', source: s, 'source-layer': 'landuse', minzoom: 9, filter: ['in', ['get', 'class'], ['literal', ['residential', 'suburb', 'neighbourhood', 'commercial', 'industrial']]], paint: { 'fill-color': '#ebe5db' } },
    { id: `${p}-water`, type: 'fill', source: s, 'source-layer': 'water', paint: { 'fill-color': '#a9d3ee' } },
    { id: `${p}-waterway`, type: 'line', source: s, 'source-layer': 'waterway', minzoom: 8, paint: { 'line-color': '#7dbbe3', 'line-width': z([[8, 0.4], [14, 1.6], [17, 3]]) } },
  ];
}

// Strade, sentieri, impianti, confini: sopra il rilievo.
export function osmLines(p = 'osm') {
  const s = 'osm';
  const cls = (list) => ['in', ['get', 'class'], ['literal', list]];
  return [
    { id: `${p}-boundary`, type: 'line', source: s, 'source-layer': 'boundary', filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': '#b05a96', 'line-width': z([[5, 1], [12, 3]]), 'line-opacity': 0.55, 'line-dasharray': [3, 2] } },
    { id: `${p}-track`, type: 'line', source: s, 'source-layer': 'transportation', minzoom: 12, filter: cls(['track']), paint: { 'line-color': '#8a6a45', 'line-width': z([[12, 0.8], [16, 2]]), 'line-dasharray': [3, 1.5] } },
    { id: `${p}-path`, type: 'line', source: s, 'source-layer': 'transportation', minzoom: 12, filter: cls(['path']), paint: { 'line-color': '#c0392b', 'line-width': z([[12, 0.8], [16, 2]]), 'line-dasharray': [2, 1.5] } },
    { id: `${p}-road-casing`, type: 'line', source: s, 'source-layer': 'transportation', minzoom: 8, filter: cls(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service']), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#9a9488', 'line-width': z([[8, 0.8], [12, 2.5], [16, 9]]) } },
    { id: `${p}-road`, type: 'line', source: s, 'source-layer': 'transportation', minzoom: 8, filter: cls(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service']), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['match', ['get', 'class'], ['motorway', 'trunk'], '#f2b45c', 'primary', '#f7d58a', '#ffffff'], 'line-width': z([[8, 0.4], [12, 1.6], [16, 7]]) } },
    { id: `${p}-rail`, type: 'line', source: s, 'source-layer': 'transportation', minzoom: 9, filter: cls(['rail', 'transit']), paint: { 'line-color': '#6f6a62', 'line-width': z([[9, 0.6], [15, 1.6]]), 'line-dasharray': [4, 2] } },
    { id: `${p}-aerialway`, type: 'line', source: s, 'source-layer': 'transportation', minzoom: 11, filter: cls(['aerialway']), paint: { 'line-color': '#2b2b2b', 'line-width': 1 } },
  ];
}

// Nomi: paesi, cime con quota, laghi. halo = colore del bordo delle lettere.
export function osmLabels(p = 'osm', { onPhoto = false } = {}) {
  const s = 'osm';
  const text = onPhoto ? '#ffffff' : '#2a2621';
  const halo = onPhoto ? 'rgba(0,0,0,0.75)' : 'rgba(255,255,255,0.9)';
  const name = ['coalesce', ['get', 'name:it'], ['get', 'name']];
  return [
    {
      id: `${p}-water-name`, type: 'symbol', source: s, 'source-layer': 'water_name', minzoom: 10,
      layout: { 'text-field': name, 'text-font': FONT_IT, 'text-size': 12 },
      paint: { 'text-color': onPhoto ? '#d6ecff' : '#2f78b5', 'text-halo-color': halo, 'text-halo-width': 1.2 },
    },
    {
      id: `${p}-peak`, type: 'symbol', source: s, 'source-layer': 'mountain_peak', minzoom: 11,
      filter: ['has', 'name'],
      layout: {
        'text-field': ['format', '▲ ', { 'text-color': onPhoto ? '#ffffff' : '#6b4a2b' }, name, {}, '\n', {}, ['to-string', ['get', 'ele']], { 'font-scale': 0.85 }],
        'text-font': FONT, 'text-size': 11.5, 'text-anchor': 'top', 'text-offset': [0, -0.4], 'symbol-sort-key': ['-', 0, ['coalesce', ['get', 'ele'], 0]],
      },
      paint: { 'text-color': text, 'text-halo-color': halo, 'text-halo-width': 1.3 },
    },
    {
      id: `${p}-place`, type: 'symbol', source: s, 'source-layer': 'place',
      filter: ['in', ['get', 'class'], ['literal', ['city', 'town', 'village', 'hamlet', 'isolated_dwelling', 'locality']]],
      layout: {
        'text-field': name,
        'text-font': ['match', ['get', 'class'], ['city', 'town'], ['literal', FONT_B], ['literal', FONT]],
        'text-size': ['match', ['get', 'class'], 'city', 16, 'town', 14, 'village', 12.5, 11],
        'symbol-sort-key': ['match', ['get', 'class'], 'city', 0, 'town', 1, 'village', 2, 3],
      },
      paint: { 'text-color': text, 'text-halo-color': halo, 'text-halo-width': 1.5 },
    },
  ];
}

// Etichette sulle curve marcate (solo fuori dalla Svizzera: swisstopo le ha già).
export function contourLabels(source) {
  return [{
    id: 'contour-labels', type: 'symbol', source, 'source-layer': 'contours', minzoom: 13,
    filter: ['>', ['get', 'level'], 0],
    layout: { 'symbol-placement': 'line', 'text-field': ['to-string', ['get', 'ele']], 'text-font': FONT, 'text-size': 10, 'text-max-angle': 25, 'symbol-spacing': 280 },
    paint: { 'text-color': '#8a5a2e', 'text-halo-color': 'rgba(255,255,255,0.85)', 'text-halo-width': 1.2 },
  }];
}
