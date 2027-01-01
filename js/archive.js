// Archivio di tracce caricato dall'utente: resta in IndexedDB su questo dispositivo,
// si vede sulla mappa e si cerca per nome nel pannello Gite.
import { indexRoutes, searchRoutes } from './archive-core.js';
import { decodeTrack } from './share.js';

const DB = 'traccia-archive', STORE = 'files', KEY = 'current', SHOW_KEY = 'traccia-archive-on';
const COLOR = '#7b2ff7';
const MIN_ZOOM = 8;

function db(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE, mode);
      const req = run(tx.objectStore(STORE));
      tx.oncomplete = () => { open.result.close(); resolve(req.result); };
      tx.onabort = tx.onerror = () => { open.result.close(); reject(tx.error); };
    };
  });
}

export function initArchive({ map, toast, openRoute }) {
  const $ = (id) => document.getElementById(id);
  const pick = $('archive-pick'), input = $('archive-file'), bar = $('archive-bar'), status = $('archive-status');
  const tools = $('archive-tools'), query = $('archive-search'), results = $('archive-results');
  const toggle = $('archive-show'), remove = $('archive-remove');
  let index = [], file = '', busy = false;
  let shown = true;
  try { shown = localStorage.getItem(SHOW_KEY) !== '0'; } catch { /* ok */ }
  let styleReady = map.loaded();
  map.once('style.load', () => { styleReady = true; draw(); });

  const points = (r) => decodeTrack(r.code);

  function draw() {
    if (!styleReady) return;
    const data = { type: 'FeatureCollection', features: index.map((r) => ({ type: 'Feature', properties: { id: r.id }, geometry: { type: 'LineString', coordinates: r.line } })) };
    if (!map.getSource('archive')) {
      if (!index.length) return;
      map.addSource('archive', { type: 'geojson', data, attribution: 'Archivio di tracce caricato da te' });
      // Sotto la gita aperta.
      map.addLayer({
        id: 'archive-line', type: 'line', source: 'archive', minzoom: MIN_ZOOM,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': COLOR, 'line-opacity': 0.8, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1, 12, 2.5, 16, 4] },
      }, map.getLayer('gita-wind') ? 'gita-wind' : undefined);
    } else map.getSource('archive').setData(data);
    map.setLayoutProperty('archive-line', 'visibility', shown ? 'visible' : 'none');
  }

  function render() {
    tools.hidden = !index.length;
    pick.textContent = index.length ? 'Sostituisci il file' : 'Carica un archivio';
    if (!busy) status.textContent = index.length ? `${index.length.toLocaleString('it-IT')} itinerari da ${file}. Sulla mappa si vedono avvicinandosi: toccane uno per aprirlo.` : '';
    toggle.setAttribute('aria-pressed', String(shown));
    list();
  }

  function list() {
    const c = map.getCenter();
    const found = searchRoutes(index, query.value, [c.lng, c.lat]);
    results.replaceChildren(...found.map((r) => {
      const li = document.createElement('li');
      li.className = 'off-zone';
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'off-name'; b.textContent = r.name;
      b.addEventListener('click', () => openRoute(points(r), r.name));
      li.append(b);
      return li;
    }));
    if (!found.length && query.value.trim()) {
      const li = document.createElement('li');
      li.className = 'off-meta'; li.textContent = 'Nessun itinerario con questo nome.';
      results.append(li);
    }
  }

  function set(data) {
    file = data?.file || '';
    index = data ? indexRoutes(data.routes) : [];
    draw();
    render();
  }

  function read(f) {
    return new Promise((resolve, reject) => {
      const w = new Worker(new URL('./archive-worker.js', import.meta.url), { type: 'module' });
      const end = (fn, v) => { w.terminate(); fn(v); };
      w.onerror = () => end(reject, new Error('lettura non riuscita'));
      w.onmessage = ({ data }) => {
        if (data.routes) return end(resolve, data.routes);
        if (data.error) return end(reject, new Error(data.error));
        bar.value = data.progress;
        status.textContent = `Leggo il file… ${data.count.toLocaleString('it-IT')} itinerari`;
      };
      w.postMessage(f);
    });
  }

  async function load(f) {
    if (busy) return;
    busy = true;
    pick.disabled = true; bar.hidden = false; bar.value = 0;
    status.textContent = 'Leggo il file…';
    $('gpx-sheet').hidden = false;
    try {
      const routes = await read(f);
      if (!routes.length) throw new Error('nel file non ci sono itinerari');
      const data = { file: f.name, routes };
      shown = true;
      set(data);
      navigator.storage?.persist?.();
      try { await db('readwrite', (s) => s.put(data, KEY)); } catch { toast('Spazio insufficiente: l\'archivio resta solo finché l\'app è aperta.'); }
    } catch (err) {
      toast(`Archivio non caricato: ${err.message}.`);
    }
    busy = false;
    pick.disabled = false; bar.hidden = true;
    render();
  }

  pick.addEventListener('click', () => input.click());
  input.addEventListener('change', () => { const f = input.files[0]; input.value = ''; if (f) load(f); });
  query.addEventListener('input', list);
  toggle.addEventListener('click', () => {
    shown = !shown;
    try { localStorage.setItem(SHOW_KEY, shown ? '1' : '0'); } catch { /* ok */ }
    draw();
    render();
  });
  remove.addEventListener('click', async () => {
    // Due tocchi per eliminare.
    if (remove.textContent !== 'Sicuro?') { remove.textContent = 'Sicuro?'; return; }
    remove.textContent = 'Rimuovi';
    try { await db('readwrite', (s) => s.delete(KEY)); } catch { return toast('Non riesco a rimuovere l\'archivio.'); }
    query.value = '';
    set(null);
  });

  db('readonly', (s) => s.get(KEY)).then((data) => { if (data && !busy && !index.length) set(data); }).catch(() => {});

  // Gli itinerari sotto il dito (al massimo 5), per il fumetto "Apri come gita".
  function at(e) {
    if (!shown || !index.length || !map.getLayer('archive-line') || document.body.classList.contains('drawing')) return [];
    const near = [[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]];
    const ids = new Set(map.queryRenderedFeatures(near, { layers: ['archive-line'] }).map((f) => f.properties.id));
    return [...ids].slice(0, 5).map((id) => ({ name: index[id].name, points: points(index[id]) }));
  }

  return { load, at };
}
