// Creazione di una traccia sulla mappa: tocca per aggiungere punti, poi "Fine" la apre come gita.
// Con "Assistito" ogni tratto segue il percorso a minor sforzo sul rilievo (route.js) evitando
// i pendii sopra la soglia scelta; i punti si possono trascinare.
import { toGPX } from './gpx.js';
import { gridSpec } from './route.js';

const SRC = 'draw';
const MAXES = [30, 35, 40];

export function initDraw({ map, toast, openGpx, runJob }) {
  const $ = (id) => document.getElementById(id);
  const btn = $('btn-draw'), bar = $('draw-bar'), info = $('draw-info');
  let on = false;
  let wp = []; // [lon, lat]
  let segs = []; // segs[i]: { coords, state: 'pending' | 'route' | 'straight' } da wp[i] a wp[i+1]
  let assisted = true, maxDeg = 35;
  try {
    const s = JSON.parse(localStorage.getItem('traccia-draw') || '{}');
    if (typeof s.assisted === 'boolean') assisted = s.assisted;
    if (MAXES.includes(s.maxDeg)) maxDeg = s.maxDeg;
  } catch { /* default */ }
  const save = () => { try { localStorage.setItem('traccia-draw', JSON.stringify({ assisted, maxDeg })); } catch { /* ok */ } };
  let corridors = []; // { id, url }
  function clearCorridors() {
    for (const c of corridors) { if (map.getLayer(c.id)) map.removeLayer(c.id); if (map.getSource(c.id)) map.removeSource(c.id); URL.revokeObjectURL(c.url); }
    corridors = [];
    $('draw-corr')?.setAttribute('aria-pressed', 'false');
  }
  async function showCorridors() {
    if (corridors.length) { clearCorridors(); return; }
    if (wp.length < 2) return;
    const btnC = $('draw-corr');
    btnC.setAttribute('aria-pressed', 'true');
    btnC.disabled = true;
    const pairs = wp.slice(0, -1).map((a, i) => [a, wp[i + 1]]).slice(0, 6);
    const mine = wp.length;
    try {
      for (const [k, [a, b]] of pairs.entries()) {
        const { data } = await runJob({ type: 'corridor', a, b, maxDeg, slack: 1.25 });
        if (wp.length !== mine) return;
        const spec = gridSpec(a, b);
        const url = URL.createObjectURL(new Blob([data], { type: 'image/png' }));
        const id = `draw-cor-${k}`;
        map.addSource(id, { type: 'image', url, coordinates: [[spec.west, spec.north], [spec.east, spec.north], [spec.east, spec.south], [spec.west, spec.south]] });
        map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': 0.3, 'raster-resampling': 'nearest', 'raster-fade-duration': 0 } }, 'draw-casing');
        corridors.push({ id, url });
      }
    } catch {
      clearCorridors();
      toast('Corridoio non calcolabile qui (rilievo non disponibile o tratto troppo lungo).');
    } finally { btnC.disabled = false; }
  }
  let warned = false, suppressClick = 0, drag = null;

  function ensure() {
    if (map.getSource(SRC)) return;
    map.addSource(SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'draw-casing', type: 'line', source: SRC, filter: ['==', '$type', 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 7 } });
    map.addLayer({ id: 'draw-line', type: 'line', source: SRC, filter: ['==', '$type', 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1fbf5f', 'line-width': 4, 'line-dasharray': ['case', ['==', ['get', 'state'], 'route'], ['literal', [1, 0]], ['literal', [2, 1.2]]] } });
    map.addLayer({ id: 'draw-pts', type: 'circle', source: SRC, filter: ['==', '$type', 'Point'], paint: { 'circle-radius': 7, 'circle-color': '#fff', 'circle-stroke-color': '#1fbf5f', 'circle-stroke-width': 3 } });
  }

  const dist = (a, b) => {
    const R = 6371000, r = Math.PI / 180;
    const h = Math.sin((b[1] - a[1]) * r / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin((b[0] - a[0]) * r / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  const allCoords = () => segs.flatMap((s, i) => (i ? s.coords.slice(1) : s.coords));
  const lengthM = () => { const c = allCoords(); let d = 0; for (let i = 1; i < c.length; i++) d += dist(c[i - 1], c[i]); return d; };

  function refresh() {
    ensure();
    const features = wp.map((c, i) => ({ type: 'Feature', properties: { i }, geometry: { type: 'Point', coordinates: c } }));
    segs.forEach((s) => features.push({ type: 'Feature', properties: { state: s.state }, geometry: { type: 'LineString', coordinates: s.coords } }));
    map.getSource(SRC).setData({ type: 'FeatureCollection', features });
    const km = lengthM() / 1000;
    const pending = segs.some((s) => s.state === 'pending');
    info.textContent = wp.length < 2 ? (assisted ? 'Tocca la mappa: il tracciato segue il terreno' : 'Tocca la mappa per aggiungere i punti')
      : `${wp.length} punti · ${km.toFixed(km < 10 ? 2 : 1).replace('.', ',')} km${pending ? ' · calcolo…' : ''}`;
    $('draw-done').disabled = wp.length < 2 || pending;
    $('draw-undo').disabled = wp.length === 0;
    $('draw-loop').disabled = wp.length < 3;
    $('draw-assist').setAttribute('aria-pressed', String(assisted));
    $('draw-assist').textContent = assisted ? 'Assistito' : 'Libero';
    $('draw-max').textContent = `Max ${maxDeg}°`;
    $('draw-max').hidden = !assisted;
    $('draw-corr').hidden = !assisted;
    $('draw-corr').disabled = wp.length < 2 || segs.some((x) => x.state === 'pending');
  }

  async function fill(i) {
    const a = wp[i], b = wp[i + 1];
    const seg = { coords: [a, b], state: assisted ? 'pending' : 'straight' };
    segs[i] = seg;
    if (!assisted) return;
    try {
      const { data } = await runJob({ type: 'route', a, b, maxDeg });
      if (segs[i] !== seg) return; // nel frattempo cambiato
      const f = new Float32Array(data);
      const coords = [];
      for (let k = 0; k < f.length; k += 2) coords.push([f[k], f[k + 1]]);
      seg.coords = coords;
      seg.state = 'route';
    } catch {
      if (segs[i] !== seg) return;
      seg.state = 'straight';
      if (!warned) { warned = true; toast('Rilievo non disponibile qui: tratto dritto.'); }
    }
    refresh();
  }

  function setOn(v) {
    on = v;
    bar.hidden = !v;
    document.body.classList.toggle('drawing', v);
    btn.setAttribute('aria-pressed', String(v));
    map.getCanvas().style.cursor = v ? 'crosshair' : '';
    if (v) refresh();
  }
  btn.addEventListener('click', () => setOn(!on));

  map.on('click', (e) => {
    if (!on || Date.now() < suppressClick) return;
    if (map.getLayer('draw-pts') && map.queryRenderedFeatures(e.point, { layers: ['draw-pts'] }).length) return;
    clearCorridors();
    wp.push([+e.lngLat.lng.toFixed(6), +e.lngLat.lat.toFixed(6)]);
    if (wp.length > 1) fill(wp.length - 2);
    refresh();
  });

  // Trascinare un punto: i tratti vicini si ricalcolano al rilascio.
  const startDrag = (e) => {
    if (!on) return;
    const f = e.features?.[0];
    if (!f) return;
    e.preventDefault();
    clearCorridors();
    drag = { i: f.properties.i };
    map.dragPan.disable();
  };
  const moveDrag = (e) => {
    if (!drag) return;
    wp[drag.i] = [+e.lngLat.lng.toFixed(6), +e.lngLat.lat.toFixed(6)];
    if (drag.i > 0) segs[drag.i - 1] = { coords: [wp[drag.i - 1], wp[drag.i]], state: 'straight' };
    if (drag.i < wp.length - 1) segs[drag.i] = { coords: [wp[drag.i], wp[drag.i + 1]], state: 'straight' };
    refresh();
  };
  const endDrag = () => {
    if (!drag) return;
    const i = drag.i;
    drag = null;
    suppressClick = Date.now() + 350;
    map.dragPan.enable();
    if (i > 0) fill(i - 1);
    if (i < wp.length - 1) fill(i);
    refresh();
  };
  map.on('mousedown', 'draw-pts', startDrag);
  map.on('touchstart', 'draw-pts', startDrag);
  map.on('mousemove', moveDrag);
  map.on('touchmove', moveDrag);
  map.on('mouseup', endDrag);
  map.on('touchend', endDrag);

  $('draw-undo').addEventListener('click', () => { clearCorridors(); wp.pop(); segs.pop(); refresh(); });
  $('draw-loop').addEventListener('click', () => { clearCorridors(); wp.push(wp[0]); fill(wp.length - 2); refresh(); });
  $('draw-assist').addEventListener('click', () => { assisted = !assisted; save(); refresh(); });
  $('draw-corr').addEventListener('click', showCorridors);
  $('draw-max').addEventListener('click', () => { clearCorridors(); maxDeg = MAXES[(MAXES.indexOf(maxDeg) + 1) % MAXES.length]; save(); refresh(); });
  $('draw-cancel').addEventListener('click', () => { clearCorridors(); wp = []; segs = []; refresh(); setOn(false); });
  $('draw-done').addEventListener('click', () => {
    if (wp.length < 2) return;
    const name = 'Traccia disegnata';
    const text = toGPX(name, allCoords().map(([lon, lat]) => ({ lat, lon })));
    clearCorridors();
    wp = []; segs = [];
    refresh();
    setOn(false);
    openGpx(text, name);
  });
  return { get active() { return on; } };
}
