// Itinerari di scialpinismo di OpenStreetMap (piste:type=skitour) fuori dalla Svizzera,
// scaricati da Overpass per celle di mappa e tenuti in cache sul dispositivo.

export const OVERPASS = 'https://overpass-api.de/api/interpreter';
export const MIRRORS = [OVERPASS, 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
export const CELL_Z = 11; // celle ~ 20 km: richieste leggere, non vanno in timeout
export const MIN_ZOOM = 11;

export function cellsFor(bounds, z = CELL_Z) {
  const n = 2 ** z;
  const x = (lon) => Math.min(n - 1, Math.max(0, Math.floor(((lon + 180) / 360) * n)));
  const y = (lat) => {
    const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
    return Math.min(n - 1, Math.max(0, Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)));
  };
  const [w, s, e, nn] = bounds;
  const out = [];
  for (let cx = x(w); cx <= x(e); cx++) for (let cy = y(nn); cy <= y(s); cy++) out.push({ z, x: cx, y: cy, key: `${z}/${cx}/${cy}` });
  return out;
}

export function cellBounds({ z, x, y }) {
  const n = 2 ** z;
  const lon = (cx) => (cx / n) * 360 - 180;
  const lat = (cy) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * cy) / n))) * 180) / Math.PI;
  return [lon(x), lat(y + 1), lon(x + 1), lat(y)]; // w,s,e,n
}

// Interamente dentro il rettangolo svizzero: lì c'è già swisstopo.
export const insideBox = (b, box) => b[0] >= box[0] && b[1] >= box[1] && b[2] <= box[2] && b[3] <= box[3];

export function query(b) {
  const bb = `${b[1].toFixed(4)},${b[0].toFixed(4)},${b[3].toFixed(4)},${b[2].toFixed(4)}`;
  return `[out:json][timeout:25];(way["piste:type"="skitour"](${bb});relation["piste:type"="skitour"](${bb}););out geom tags;`;
}

// Elementi Overpass (con geometria) -> GeoJSON di linee.
export function toGeoJSON(elements) {
  const features = [];
  const line = (geom, props) => {
    const c = (geom || []).filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon)).map((p) => [p.lon, p.lat]);
    if (c.length > 1) features.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: c } });
  };
  for (const el of elements || []) {
    const t = el.tags || {};
    const props = { name: t.name || t.ref || '', difficulty: t['piste:difficulty'] || '', rid: el.type === 'relation' ? el.id : 0 };
    if (el.type === 'way') line(el.geometry, props);
    else if (el.type === 'relation') for (const m of el.members || []) if (m.type === 'way') line(m.geometry, props);
  }
  return { type: 'FeatureCollection', features };
}

export function initSkiRoutes({ map, id = 'ski-osm', box, toast }) {
  const data = new Map(); // chiave cella -> features
  const pending = new Set();
  let failedToast = false;
  let cachePromise = null;
  const cache = () => (cachePromise ||= (typeof caches !== 'undefined' ? caches.open('traccia-ski-v1') : Promise.resolve(null)));

  function push() {
    const features = [...data.values()].flat();
    map.getSource(id)?.setData({ type: 'FeatureCollection', features });
  }

  async function load(cell) {
    const url = `${OVERPASS}?cell=${cell.key}`; // chiave di cache (finta), la richiesta vera è un POST
    try {
      const c = await cache();
      const hit = c && (await c.match(url));
      if (hit) {
        const j = await hit.json();
        if (Date.now() - j.t < 14 * 864e5) { data.set(cell.key, j.features); push(); return; }
      }
    } catch { /* senza cache */ }
    try {
      let json = null, last = '';
      for (const host of MIRRORS) {
        try {
          const res = await fetch(host, { method: 'POST', body: 'data=' + encodeURIComponent(query(cellBounds(cell))), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
          if (!res.ok) { last = `HTTP ${res.status}`; continue; }
          const j = await res.json();
          if (j.remark && !j.elements?.length) { last = 'timeout'; continue; }
          json = j; break;
        } catch (e) { last = String(e.message || e); }
      }
      if (!json) throw new Error(last);
      const gj = toGeoJSON(json.elements);
      data.set(cell.key, gj.features);
      push();
      try { (await cache())?.put(url, new Response(JSON.stringify({ t: Date.now(), features: gj.features }))); } catch { /* ok */ }
    } catch (err) {
      if (!failedToast) { failedToast = true; toast?.('Itinerari OpenStreetMap non raggiungibili ora (' + (err?.message || '?') + ').'); setTimeout(() => { failedToast = false; }, 60000); }
    }
  }

  function update() {
    if (map.getLayoutProperty(id, 'visibility') !== 'visible' || map.getZoom() < MIN_ZOOM) return;
    const b = map.getBounds();
    for (const cell of cellsFor([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()])) {
      if (data.has(cell.key) || pending.has(cell.key) || insideBox(cellBounds(cell), box)) continue;
      pending.add(cell.key);
      load(cell).finally(() => { pending.delete(cell.key); if (!pending.size) report(); });
    }
  }

  // Dice com'è andata, così non resta il dubbio "non si vede niente".
  function report() {
    const b = map.getBounds();
    const n = [...data.values()].flat().filter((f) => f.geometry.coordinates.some((c) => c[0] >= b.getWest() && c[0] <= b.getEast() && c[1] >= b.getSouth() && c[1] <= b.getNorth())).length;
    toast?.(n ? `Itinerari OSM: ${n} tratti in questa zona.` : 'Itinerari OSM: nessun tratto mappato in questa zona (OpenStreetMap ne ha pochi: prova un\'altra valle).');
  }
  map.on('moveend', update);
  map.once('load', update);
  return { update, features: () => [...data.values()].flat() };
}
