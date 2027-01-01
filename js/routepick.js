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
    return { name: nm, points: line.map(([lon, lat]) => ({ lon, lat })) };
  }
  return null;
}

export const identifyUrl = (lng, lat, b, w, h) =>
  'https://api3.geo.admin.ch/rest/services/api/MapServer/identify?' + new URLSearchParams({
    geometryType: 'esriGeometryPoint', geometry: `${lng},${lat}`, sr: '4326', layers: 'all:ch.swisstopo-karto.skitouren',
    tolerance: '12', mapExtent: `${b[0]},${b[1]},${b[2]},${b[3]}`, imageDisplay: `${w},${h},96`, returnGeometry: 'true', geometryFormat: 'geojson', lang: 'it',
  });

export function initRoutePick({ map, maplibregl, gita, toast, isOn, tours }) {
  let popup = null;
  // routes: una o più [{ name, open }]
  const show = (lngLat, routes) => {
    popup?.remove();
    const el = document.createElement('div');
    el.className = 'route-pop';
    for (const route of routes) {
      const t = document.createElement('b'); t.textContent = route.name;
      const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = 'Apri come gita';
      btn.addEventListener('click', () => { popup?.remove(); route.open(); });
      el.append(t, btn);
    }
    popup = new maplibregl.Popup({ closeButton: false, offset: 8 }).setLngLat(lngLat).setDOMContent(el).addTo(map);
  };

  map.on('click', (e) => {
    // Il tocco sul punto (point.js) aspetta questo esito: se c'è un itinerario sotto il dito apre il suo menu.
    map.__routePick = null;
    if (document.body.classList.contains('drawing')) return;
    const mine = tours?.at(e.point) || [];
    if (mine.length) {
      show(e.lngLat, mine.map((t) => ({ name: t.title, open: () => tours.open(t) })));
      map.__routePick = Promise.resolve(true);
      return;
    }
    if (!isOn('ski-tour') || map.getZoom() < 11) return;
    map.__routePick = (async () => {
      try {
        const b = map.getBounds(), c = map.getCanvas();
        const res = await fetch(identifyUrl(e.lngLat.lng, e.lngLat.lat, [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], c.clientWidth, c.clientHeight));
        if (!res.ok) return false;
        const route = fromIdentify(await res.json());
        if (!route) return false;
        show(e.lngLat, [{ name: route.name, open: () => gita.openPoints(route.points, route.name) }]);
        return true;
      } catch { return false; }
    })();
  });
}
