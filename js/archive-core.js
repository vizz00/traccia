// Archivio di tracce: un GPX con tanti itinerari (anche centinaia di MB), letto a pezzi.
// Funzioni pure, provate in tests/archive.test.js. Ogni itinerario è tenuto come [nome, traccia compatta].
import { parseGPX } from './gpx.js';
import { simplify, encodeTrack, decodeTrack } from './share.js';

export function routeReader(onRoute, tol = 8) {
  let buf = '';
  let n = 0;
  return (chunk) => {
    buf += chunk;
    const end = /<\/(rte|trk)>/g;
    let done = 0, m;
    while ((m = end.exec(buf))) {
      const block = buf.slice(done, end.lastIndex);
      done = end.lastIndex;
      const at = block.search(new RegExp(`<${m[1]}[\\s>]`));
      if (at < 0) continue;
      let r;
      try { r = parseGPX(`<gpx>${block.slice(at)}`); } catch { continue; } // meno di 2 punti: si salta
      const name = r.name.replace(/^\d+\s*-\s*/, ''); // via il numero di catalogo davanti
      onRoute([name || `Itinerario ${++n}`, encodeTrack(simplify(r.points, tol))]);
    }
    if (done) buf = buf.slice(done);
  };
}

const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Per la mappa e la ricerca: coordinate, nome senza accenti e punto di partenza di ogni itinerario.
export function indexRoutes(routes) {
  return routes.map(([name, code], id) => {
    // Sulla mappa basta una linea più leggera (il telefono ha poca memoria): quella intera si rilegge all'apertura.
    const line = simplify(decodeTrack(code).map((p) => ({ lat: p.lat, lon: p.lon })), 25).map((p) => [p.lon, p.lat]);
    return { id, name, code, key: plain(name), line };
  });
}

// Itinerari il cui nome contiene tutte le parole, i più vicini a `center` ([lon, lat]) per primi.
export function searchRoutes(index, query, center, max = 20) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const k = Math.cos((center[1] * Math.PI) / 180);
  const dist = (r) => Math.hypot((r.line[0][0] - center[0]) * k, r.line[0][1] - center[1]);
  return index.filter((r) => words.every((w) => r.key.includes(w))).sort((a, b) => dist(a) - dist(b)).slice(0, max);
}
