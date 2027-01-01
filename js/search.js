// Ricerca di cime, rifugi e luoghi con Photon (geocoder su dati OpenStreetMap, © OpenStreetMap, ODbL).
export const PHOTON = 'https://photon.komoot.io/api/';

const TYPES = {
  peak: 'Cima', volcano: 'Vulcano', saddle: 'Colle', glacier: 'Ghiacciaio', alpine_hut: 'Rifugio', wilderness_hut: 'Bivacco',
  hut: 'Capanna', shelter: 'Riparo', lake: 'Lago', water: 'Lago', valley: 'Valle', ridge: 'Cresta', village: 'Paese', town: 'Città',
  city: 'Città', hamlet: 'Frazione', locality: 'Località', station: 'Stazione', cable_car: 'Funivia', gondola: 'Cabinovia',
  guest_house: 'Alloggio', hotel: 'Hotel', parking: 'Parcheggio', pass: 'Passo', mountain_pass: 'Passo',
};

export const typeLabel = (p) => TYPES[p?.osm_value] || '';

// Una riga di risultato: { title, sub, lon, lat, zoom }
export function toResults(json, query = '') {
  const out = [];
  const seen = new Set();
  for (const f of json?.features || []) {
    const p = f.properties || {};
    const c = f.geometry?.coordinates;
    if (!p.name || !Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const type = typeLabel(p);
    const place = [p.city || p.county, p.state, p.country].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ');
    const key = `${p.name}|${c[0].toFixed(3)}|${c[1].toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const small = ['peak', 'alpine_hut', 'wilderness_hut', 'hut', 'saddle', 'pass', 'mountain_pass', 'shelter', 'ridge'].includes(p.osm_value);
    out.push({ title: p.name, sub: [type, place].filter(Boolean).join(' · '), lon: c[0], lat: c[1], zoom: small ? 14 : p.osm_value === 'valley' || p.osm_value === 'glacier' ? 12.5 : 13 });
  }
  return out;
}

export function searchUrl(q, center) {
  const u = new URL(PHOTON);
  u.searchParams.set('q', q);
  u.searchParams.set('limit', '8');
  if (center) { u.searchParams.set('lat', center.lat.toFixed(3)); u.searchParams.set('lon', center.lng.toFixed(3)); u.searchParams.set('location_bias_scale', '0.4'); }
  return u.href;
}

export function initSearch({ map, maplibregl, toast, findTours }) {
  const btn = document.getElementById('btn-search');
  const bar = document.getElementById('search-bar');
  const input = document.getElementById('search-input');
  const list = document.getElementById('search-results');
  const close = document.getElementById('search-close');
  let timer = null;
  let seq = 0;
  let pin = null;

  function open(on) {
    bar.hidden = !on;
    document.body.classList.toggle('searching', on);
    btn.setAttribute('aria-expanded', String(on));
    if (on) input.focus();
    else { input.value = ''; list.innerHTML = ''; }
  }

  function show(items) {
    list.innerHTML = '';
    if (!items.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'Nessun risultato.'; list.append(li); return; }
    for (const r of items) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = '<strong></strong><small></small>';
      b.firstChild.textContent = r.title;
      b.lastChild.textContent = r.sub;
      b.addEventListener('click', () => {
        open(false);
        if (r.open) { r.open(); return; }
        map.flyTo({ center: [r.lon, r.lat], zoom: Math.max(map.getZoom(), r.zoom), essential: true });
        if (!pin) { const el = document.createElement('div'); el.className = 'pt-pin'; pin = new maplibregl.Marker({ element: el }).setLngLat([r.lon, r.lat]).addTo(map); } else pin.setLngLat([r.lon, r.lat]);
        setTimeout(() => { pin?.remove(); pin = null; }, 20000);
      });
      li.append(b);
      list.append(li);
    }
  }

  async function run(q) {
    const my = ++seq;
    // Gli itinerari stanno sul dispositivo: compaiono subito, anche senza rete.
    const found = await Promise.resolve(findTours?.(q)).catch(() => []) || [];
    if (my !== seq) return;
    if (found.length) show(found);
    try {
      const r = await fetch(searchUrl(q, map.getCenter()));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const items = toResults(await r.json(), q);
      if (my === seq) show([...found, ...items]);
    } catch {
      if (my === seq && !found.length) { list.innerHTML = ''; toast?.('Ricerca non raggiungibile: serve la rete.'); }
    }
  }

  btn.addEventListener('click', () => open(bar.hidden));
  close.addEventListener('click', () => open(false));
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) { seq++; list.innerHTML = ''; return; }
    timer = setTimeout(() => run(q), 350);
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') open(false); });
  map.on('click', () => { if (!bar.hidden) open(false); });
}
