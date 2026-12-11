// Tocca un itinerario già disegnato sulla mappa e aprilo come gita.
// - fuori dalla Svizzera: linee OSM (layer 'ski-osm'), già in memoria con la geometria;
// - in Svizzera: identify di geo.admin.ch sul livello skitouren (raster), da verificare sul telefono.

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
    return { name: a.name || a.label || r.layerName || 'Itinerario swisstopo', points: line.map(([lon, lat]) => ({ lon, lat })) };
  }
  return null;
}

export const identifyUrl = (lng, lat, b, w, h) =>
  'https://api3.geo.admin.ch/rest/services/api/MapServer/identify?' + new URLSearchParams({
    geometryType: 'esriGeometryPoint', geometry: `${lng},${lat}`, sr: '4326', layers: 'all:ch.swisstopo-karto.skitouren',
    tolerance: '12', mapExtent: `${b[0]},${b[1]},${b[2]},${b[3]}`, imageDisplay: `${w},${h},96`, returnGeometry: 'true', geometryFormat: 'geojson', lang: 'it',
  });

export function initRoutePick({ map, maplibregl, skiRoutes, gita, toast, isOn }) {
  let popup = null;
  const show = (lngLat, route) => {
    popup?.remove();
    const el = document.createElement('div');
    el.className = 'route-pop';
    const t = document.createElement('b'); t.textContent = route.name;
    const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = 'Apri come gita';
    btn.addEventListener('click', () => { popup?.remove(); gita.openPoints(route.points, route.name); });
    el.append(t, btn);
    popup = new maplibregl.Popup({ closeButton: false, offset: 8 }).setLngLat(lngLat).setDOMContent(el).addTo(map);
  };

  map.on('click', async (e) => {
    // 1) linee OSM
    if (map.getLayer('ski-osm') && map.getLayoutProperty('ski-osm', 'visibility') === 'visible') {
      const r = 12;
      const hit = map.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers: ['ski-osm'] })[0];
      if (hit) {
        // il feature renderizzato è tagliato in tessere: ritrova l'originale con la stessa geometria
        const all = skiRoutes.features();
        const p = hit.properties;
        const orig = all.find((f) => f.properties.name === p.name && f.properties.rid === (p.rid || 0) && f.geometry.coordinates.some((c) => Math.abs(c[0] - e.lngLat.lng) < 0.01 && Math.abs(c[1] - e.lngLat.lat) < 0.01)) || all.find((f) => f.properties.name === p.name && f.properties.rid === (p.rid || 0));
        if (orig) return show(e.lngLat, routeFrom(orig, all));
      }
    }
    // 2) swisstopo skitouren (Svizzera)
    if (isOn('skitouren') && map.getZoom() >= 11) {
      try {
        const b = map.getBounds(), c = map.getCanvas();
        const res = await fetch(identifyUrl(e.lngLat.lng, e.lngLat.lat, [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], c.clientWidth, c.clientHeight));
        if (!res.ok) throw new Error();
        const route = fromIdentify(await res.json());
        if (route) show(e.lngLat, route);
      } catch { /* niente: tocco su mappa normale */ }
    }
  });
}
