// Ricerca degli itinerari e raccolta personale di tracce (es. il file unico di Skitourenguru).
// La raccolta sta in IndexedDB su questo dispositivo: non viene mai inviata da nessuna parte.
import { swissTours, myTours, searchTours, readCollection, textChunks, inView } from './tours.js';

const LAYER = 'my-tours';
const MIN_ZOOM = 9;

function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('traccia-raccolta', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('raccolta');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function store(mode, fn) {
  const d = await db();
  try {
    return await new Promise((res, rej) => {
      const t = d.transaction('raccolta', mode);
      const q = fn(t.objectStore('raccolta'));
      t.oncomplete = () => res(q.result);
      t.onerror = t.onabort = () => rej(t.error);
    });
  } finally { d.close(); }
}

export function initMyTours({ map, toast, runJob, gita, isOn, turnOn, setAge }) {
  const box = document.getElementById('collection'), input = document.getElementById('collection-file');
  let mine = null, mineList = [], swiss = null, loading = null, busy = false;

  // ---------- Livello ----------
  function draw() {
    const src = map.getSource(LAYER);
    if (!src) return;
    const b = map.getBounds(), on = mine && isOn(LAYER) && map.getZoom() >= MIN_ZOOM;
    src.setData(on ? inView(mine, [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]) : { type: 'FeatureCollection', features: [] });
  }
  map.on('moveend', draw);

  function setMine(c) {
    mine = c;
    mineList = myTours(c);
    setAge(LAYER, c ? `${c.routes.length} tracce da ${c.name}` : 'Nessun file caricato: si aggiunge dal menu Gita');
    render();
    draw();
  }

  // ---------- Caricamento ----------
  async function load(file) {
    if (busy) return;
    busy = true;
    try {
      toast('Leggo le tracce…');
      const routes = await readCollection(textChunks(file), (n) => { box.querySelector('p').textContent = `Leggo le tracce: ${n}…`; });
      if (!routes.length) throw new Error('Nel file non ci sono tracce.');
      const c = { name: file.name, at: Date.now(), routes };
      await store('readwrite', (s) => s.put(c, 'mia'));
      navigator.storage?.persist?.();
      setMine(c);
      turnOn(LAYER);
      toast(`${routes.length} tracce caricate, solo su questo dispositivo.`);
    } catch (err) {
      toast(err?.name === 'QuotaExceededError' ? 'Non c\'è abbastanza spazio sul dispositivo.' : err.message || 'File non leggibile.');
      render();
    } finally { busy = false; }
  }

  function render() {
    box.querySelector('p').textContent = mine
      ? `${mine.routes.length} tracce da ${mine.name}. Le vedi sulla mappa da vicino e nella ricerca. Restano solo su questo dispositivo.`
      : 'Un file GPX con tante tracce, per esempio quello di Skitourenguru. Resta solo su questo dispositivo.';
    box.querySelector('[data-pick]').textContent = mine ? 'Sostituisci' : 'Carica una raccolta';
    const del = box.querySelector('[data-del]');
    del.hidden = !mine;
    del.textContent = 'Elimina';
  }
  box.querySelector('[data-pick]').addEventListener('click', () => input.click());
  input.addEventListener('change', () => { const f = input.files[0]; input.value = ''; if (f) load(f); });
  box.querySelector('[data-del]').addEventListener('click', async (e) => {
    // Due tocchi per eliminare.
    if (e.target.textContent !== 'Sicuro?') { e.target.textContent = 'Sicuro?'; return; }
    try { await store('readwrite', (s) => s.delete('mia')); setMine(null); } catch { toast('Non riesco a eliminare la raccolta.'); }
  });

  // ---------- Apertura ----------
  // Le linee non dicono il verso: la gita parte dal capo più basso.
  async function open(tour) {
    const pts = tour.points(), a = pts[0], z = pts[pts.length - 1];
    try {
      const { data } = await runJob({ type: 'sample', z: 12, pts: new Float64Array([a.lon, a.lat, z.lon, z.lat]) });
      const f = new Float32Array(data);
      if (f[0] > f[3]) pts.reverse();
    } catch { /* senza rilievo resta com'è */ }
    gita.openPoints(pts, tour.title);
  }

  // Tracce della raccolta sotto il dito.
  function at(point) {
    if (!mine || !isOn(LAYER) || !map.getLayer(LAYER)) return [];
    const near = [[point.x - 10, point.y - 10], [point.x + 10, point.y + 10]];
    const ids = [...new Set(map.queryRenderedFeatures(near, { layers: [LAYER] }).map((f) => f.properties.i))];
    return ids.slice(0, 5).map((i) => mineList[i]).filter(Boolean);
  }

  // ---------- Ricerca ----------
  function swissData() {
    loading ||= fetch('data/itinerari-ch.json').then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((d) => { swiss = swissTours(d); }).catch(() => { loading = null; });
    return loading;
  }
  async function search(q) {
    if (!swiss) await swissData();
    return searchTours([...mineList, ...(swiss || [])], q).map((t) => ({ title: t.title, sub: t.sub, open: () => open(t) }));
  }

  render();
  store('readonly', (s) => s.get('mia')).then((c) => setMine(c || null)).catch(() => setMine(null));
  map.once('style.load', draw);
  return { search, at, open, draw };
}
