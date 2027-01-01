// Prepara data/itinerari-ch.json: gli itinerari svizzeri di scialpinismo (swisstopo / CAS) con nome e linea.
// Uso: node scripts/itinerari-ch.mjs <cartella Switzerland di github.com/skitourenguru/Routes>
// Solo la cartella Switzerland: viene da swisstopo ed è dati aperti (citare la fonte).
// Le altre cartelle (Italia, Francia, Austria) hanno licenze che non permettono di ripubblicarle qui.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { simplify, encodeTrack } from '../js/share.js';

const dir = process.argv[2];
if (!dir) throw new Error('Manca la cartella dei dati.');
const read = (n) => JSON.parse(readFileSync(join(dir, n), 'utf8'));

// LV95 -> WGS84, formula approssimata di swisstopo (~1 m).
function toWgs(E, N) {
  const y = (E - 2600000) / 1e6, x = (N - 1200000) / 1e6;
  const lon = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y ** 3;
  const lat = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.014 * x ** 3;
  return { lat: (lat * 100) / 36, lon: (lon * 100) / 36, ele: null };
}

const segs = new Map(read('Switzerland_Segments.geojson').features.map((f) => [f.properties.id, f.geometry.coordinates]));
const key = (p) => `${Math.round(p[0])}/${Math.round(p[1])}`;

// Mette in fila i pezzi (nei dati sono in ordine sparso): numeri con segno, negativo = al contrario.
function order(ids) {
  const at = new Map();
  for (const id of ids) {
    const c = segs.get(id);
    if (!c) return null;
    for (const k of [key(c[0]), key(c[c.length - 1])]) at.set(k, [...(at.get(k) || []), id]);
  }
  let here = [...at].find(([, v]) => v.length === 1)?.[0];
  if (!here) return null; // anello chiuso: non si sa da dove parte
  const left = new Set(ids), out = [];
  while (left.size) {
    const id = at.get(here)?.find((i) => left.has(i));
    if (id == null) return null;
    left.delete(id);
    const c = segs.get(id), fwd = key(c[0]) === here;
    out.push([id, fwd]);
    here = key(fwd ? c[c.length - 1] : c[0]);
  }
  return out;
}

const index = new Map(), lines = [], routes = [];
let skipped = 0;
for (const { properties: p } of read('Switzerland_Compositions.geojson').features) {
  // Fuori le sole discese e i passaggi da rifugio a rifugio: il verso non si può ricavare dalla quota.
  if (p.type === 1 || /^(Abf|Desc|Disc)/i.test(p.name || '') || !p.stop) { skipped++; continue; }
  const parts = order([...new Set(String(p.segments).split(',').map(Number))]);
  if (!parts) { skipped++; continue; }
  const refs = parts.map(([id, fwd]) => {
    if (!index.has(id)) {
      lines.push(encodeTrack(simplify(segs.get(id).map((c) => toWgs(c[0], c[1])), 4)));
      index.set(id, lines.length);
    }
    return fwd ? index.get(id) : -index.get(id);
  });
  routes.push([p.stop.trim(), (p.start || '').trim(), refs]);
}
const out = { fonte: '© swisstopo, CAS', licenza: 'https://www.swisstopo.admin.ch/it/condizioni-utilizzo-geodati-e-geoservizi-gratuiti', segmenti: lines, itinerari: routes };
writeFileSync(new URL('../data/itinerari-ch.json', import.meta.url), JSON.stringify(out));
console.log(`${routes.length} itinerari, ${lines.length} pezzi, ${skipped} saltati`);
