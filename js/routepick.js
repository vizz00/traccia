// Tocca un itinerario già disegnato sulla mappa e aprilo come gita.
// Identify di geo.admin.ch sul livello skitouren (raster), da verificare sul telefono.

const eq = (a, b) => Math.abs(a[0] - b[0]) < 2e-6 && Math.abs(a[1] - b[1]) < 2e-6;

// Concatena i segmenti che si toccano partendo da `first`; restituisce una sola linea.
export function chain(first, others) {
  let line = first.slice();
  const rest = others.map((c) => c.slice());
  for (let moved = true; moved;) {
    moved = false;
    for (let i = 0; i < rest.length; i++) {
      const c = rest[i];
      const h = line[0], t = line[line.length - 1];
      if (eq(t, c[0])) line = line.concat(c.slice(1));
      else if (eq(t, c[c.length - 1])) line = line.concat(c.slice(0, -1).reverse());
      else if (eq(h, c[c.length - 1])) line = c.slice(0, -1).concat(line);
      else if (eq(h, c[0])) line = c.slice(1).reverse().concat(line);
      else continue;
      rest.splice(i, 1); moved = true; break;
    }
  }
  return line;
}

// Segmenti dello stesso itinerario del segmento toccato (stessa relazione, o stesso nome).
export function routeFrom(hit, all) {
  const p = hit.properties || {};
  const same = (f) => f !== hit && (p.rid ? f.properties.rid === p.rid : p.name && f.properties.name === p.name);
  const line = chain(hit.geometry.coordinates, all.filter(same).map((f) => f.geometry.coordinates));
  return { name: p.name || 'Itinerario OSM', points: line.map(([lon, lat]) => ({ lon, lat })) };
}

// Risposta di identify -> punti (prima geometria a linee trovata).
export function fromIdentify(json) {
  for (const r of json?.results || []) {
    const g = r.geometry;
    const paths = g?.paths || (g?.type === 'LineString' ? [g.coordinates] : g?.type === 'MultiLineString' ? g.coordinates : null);
    if (!paths?.length) continue;
    let line = paths[0];
    line = chain(line, paths.slice(1));
    const a = r.attributes || r.properties || {};
    const bad = /keine routeninfo|non è disponibile|no route information|pas d'info/i;
    const base = [a.target_name, a.name_it, a.name].find((v) => v && !bad.test(v)) || 'Itinerario di sci swisstopo';
    const nm = a.difficulty_it ? `${base} · ${a.difficulty_it}` : base;
    return { name: nm, base, fid: r.featureId || r.id, points: line.map(([lon, lat]) => ({ lon, lat })) };
  }
  return null;
}

// ---- Unione dei tratti: i dati swisstopo sono spezzati a ogni incrocio ----
const dist = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]);
const bearing = (a, b) => Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]);
const turn = (x, y) => Math.abs(((x - y + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
const NEAR = 4e-4; // ~40 m

// Tra i tratti candidati sceglie quello che continua l'itinerario: stesso nome, poi il più dritto.
// line = punti [lon,lat] fino all'estremità da prolungare; cands = [{id, name, coords}] (coords in qualsiasi verso).
export function pickNext(line, cands, used = new Set(), name = '') {
  const end = line[line.length - 1];
  const prev = line[Math.max(0, line.length - 4)];
  const dir = bearing(prev, end);
  let best = null;
  for (const c of cands) {
    if (used.has(c.id) || !c.coords || c.coords.length < 2) continue;
    const first = c.coords[0], last = c.coords[c.coords.length - 1];
    const fwd = dist(first, end) <= dist(last, end);
    if (Math.min(dist(first, end), dist(last, end)) > NEAR) continue;
    const coords = fwd ? c.coords : c.coords.slice().reverse();
    const t = turn(dir, bearing(coords[0], coords[Math.min(3, coords.length - 1)]));
    const score = t + (name && c.name === name ? -10 : 0);
    if (!best || score < best.score) best = { score, coords, id: c.id, t };
  }
  return best && best.t < (2 * Math.PI) / 3 ? best : null; // niente inversioni a U
}

export const identifyUrl = (lng, lat, b, w, h) =>
  'https://api3.geo.admin.ch/rest/services/api/MapServer/identify?' + new URLSearchParams({
    geometryType: 'esriGeometryPoint', geometry: `${lng},${lat}`, sr: '4326', layers: 'all:ch.swisstopo-karto.skitouren',
    tolerance: '12', mapExtent: `${b[0]},${b[1]},${b[2]},${b[3]}`, imageDisplay: `${w},${h},96`, returnGeometry: 'true', geometryFormat: 'geojson', lang: 'it',
  });

export function candidatesFrom(json) {
  const out = [];
  for (const r of json?.results || []) {
    const g = r.geometry; const p = r.properties || r.attributes || {};
    const paths = g?.type === 'LineString' ? [g.coordinates] : g?.type === 'MultiLineString' ? g.coordinates : [];
    paths.forEach((coords, i) => out.push({ id: `${r.featureId || r.id}#${i}`, name: [p.target_name, p.name_it, p.name].find(Boolean) || '', coords }));
  }
  return out;
}

export function initRoutePick({ map, maplibregl, gita, toast, isOn }) {
  let popup = null;
  const show = (lngLat, route) => {
    popup?.remove();
    const el = document.createElement('div');
    el.className = 'route-pop';
    const t = document.createElement('b'); t.textContent = route.name;
    const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = 'Apri come gita';
    btn.addEventListener('click', async () => {
      popup?.remove();
      toast('Unisco i tratti dell\'itinerario…');
      const getNear = async (lng, lat) => {
        const d = 0.0015;
        const res = await fetch(identifyUrl(lng, lat, [lng - d, lat - d, lng + d, lat + d], 100, 100).replace('tolerance=12', 'tolerance=4'));
        return res.ok ? candidatesFrom(await res.json()) : [];
      };
      let full = route;
      try { full = await joinSegments(route, getNear); } catch { /* resta il tratto toccato */ }
      gita.openPoints(full.points, full.name);
    });
    el.append(t, btn);
    popup = new maplibregl.Popup({ closeButton: false, offset: 8 }).setLngLat(lngLat).setDOMContent(el).addTo(map);
  };

  map.on('click', (e) => {
    // Il tocco sul punto (point.js) aspetta questo esito: se c'è un itinerario sotto il dito apre il suo menu.
    map.__routePick = null;
    if (!isOn('ski-tour') || map.getZoom() < 11) return;
    map.__routePick = (async () => {
      try {
        const b = map.getBounds(), c = map.getCanvas();
        const res = await fetch(identifyUrl(e.lngLat.lng, e.lngLat.lat, [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], c.clientWidth, c.clientHeight));
        if (!res.ok) return false;
        const route = fromIdentify(await res.json());
        if (!route) return false;
        show(e.lngLat, route);
        return true;
      } catch { return false; }
    })();
  });
}

// Prolunga la linea dai due capi chiedendo i tratti collegati.
export async function joinSegments(route, getNear, maxSteps = 40, deadline = Date.now() + 25000) {
  let line = route.points.map((p) => [p.lon, p.lat]);
  const used = new Set([route.fid, `${route.fid}#0`]);
  for (const side of ['end', 'start']) {
    if (side === 'start') line.reverse();
    for (let i = 0; i < maxSteps && Date.now() < deadline; i++) {
      const end = line[line.length - 1];
      let cands = [];
      try { cands = await getNear(end[0], end[1]); } catch { break; }
      const next = pickNext(line, cands, used, route.base);
      if (!next) break;
      used.add(next.id);
      line = line.concat(next.coords.slice(1));
    }
    if (side === 'start') line.reverse();
  }
  return { ...route, points: line.map(([lon, lat]) => ({ lon, lat })) };
}
