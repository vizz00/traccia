// Creazione di una traccia sulla mappa: tocca per aggiungere punti, poi "Fine" la apre come gita.
import { toGPX } from './gpx.js';

export function initDraw({ map, toast, openGpx }) {
  const $ = (id) => document.getElementById(id);
  const btn = $('btn-draw'), bar = $('draw-bar'), info = $('draw-info');
  let on = false;
  let pts = []; // [lon, lat]
  const SRC = 'draw';

  function ensure() {
    if (map.getSource(SRC)) return;
    map.addSource(SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'draw-casing', type: 'line', source: SRC, filter: ['==', '$type', 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 7 } });
    map.addLayer({ id: 'draw-line', type: 'line', source: SRC, filter: ['==', '$type', 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1fbf5f', 'line-width': 4, 'line-dasharray': [2, 1.2] } });
    map.addLayer({ id: 'draw-pts', type: 'circle', source: SRC, filter: ['==', '$type', 'Point'], paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': '#1fbf5f', 'circle-stroke-width': 3 } });
  }
  function lengthM() {
    let d = 0;
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const R = 6371000, r = Math.PI / 180;
      const h = Math.sin((b[1] - a[1]) * r / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin((b[0] - a[0]) * r / 2) ** 2;
      d += 2 * R * Math.asin(Math.sqrt(h));
    }
    return d;
  }
  function refresh() {
    ensure();
    const features = pts.map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } }));
    if (pts.length > 1) features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts } });
    map.getSource(SRC).setData({ type: 'FeatureCollection', features });
    const km = lengthM() / 1000;
    info.textContent = pts.length < 2 ? 'Tocca la mappa per aggiungere i punti' : `${pts.length} punti · ${km.toFixed(km < 10 ? 2 : 1).replace('.', ',')} km`;
    $('draw-done').disabled = pts.length < 2;
    $('draw-undo').disabled = pts.length === 0;
    $('draw-loop').disabled = pts.length < 3;
  }
  function setOn(v) {
    on = v;
    bar.hidden = !v;
    btn.setAttribute('aria-pressed', String(v));
    map.getCanvas().style.cursor = v ? 'crosshair' : '';
    if (v) refresh();
  }
  btn.addEventListener('click', () => setOn(!on));
  map.on('click', (e) => {
    if (!on) return;
    pts.push([+e.lngLat.lng.toFixed(6), +e.lngLat.lat.toFixed(6)]);
    refresh();
  });
  $('draw-undo').addEventListener('click', () => { pts.pop(); refresh(); });
  $('draw-loop').addEventListener('click', () => { pts.push(pts[0]); refresh(); });
  $('draw-cancel').addEventListener('click', () => { pts = []; refresh(); setOn(false); });
  $('draw-done').addEventListener('click', () => {
    if (pts.length < 2) return;
    const name = 'Traccia disegnata';
    const text = toGPX(name, pts.map(([lon, lat]) => ({ lat, lon })));
    pts = [];
    refresh();
    setOn(false);
    openGpx(text, name);
  });
  return { get active() { return on; } };
}
