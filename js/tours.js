// Itinerari con nome: quelli svizzeri (data/itinerari-ch.json, pubblici) e la raccolta caricata
// dall'utente, che resta solo sul dispositivo. Funzioni pure, provate in tests/tours.test.js.
import { parseGPX } from './gpx.js';
import { simplify, encodeTrack, decodeTrack } from './share.js';

const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Itinerario svizzero -> punti: i pezzi sono già in fila, col segno meno se vanno al contrario.
export function swissPoints(data, route) {
  const out = [];
  for (const ref of route[2]) {
    const pts = decodeTrack(data.segmenti[Math.abs(ref) - 1]);
    if (ref < 0) pts.reverse();
    out.push(...(out.length ? pts.slice(1) : pts));
  }
  return out;
}

// Righe per la ricerca: { title, sub, text, points() }
export const swissTours = (data) => data.itinerari.map((r) => ({
  title: r[0], sub: `Itinerario${r[1] ? ` da ${r[1]}` : ''} · swisstopo`, text: plain(`${r[0]} ${r[1]}`), head: plain(r[0]), points: () => swissPoints(data, r),
}));
export const myTours = (c) => (c?.routes || []).map((r) => ({
  title: r.n, sub: 'Dalla tua raccolta', text: plain(r.n), head: plain(r.n), points: () => decodeTrack(r.t),
}));

// Tutte le parole cercate devono esserci; prima i nomi che cominciano così.
export function searchTours(list, q, max = 6) {
  const words = plain(q).split(' ').filter(Boolean);
  if (!words.length || plain(q).length < 3) return [];
  const hit = list.filter((t) => words.every((w) => t.text.includes(w)));
  const rank = (t) => (t.head.startsWith(words[0]) ? 0 : t.head.includes(words[0]) ? 1 : 2);
  return hit.map((t, i) => [rank(t), i, t]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, max).map((x) => x[2]);
}

// Un pezzo di GPX (una sola traccia) -> riga della raccolta, senza quote: l'app usa quelle del rilievo.
function toRoute(xml, i) {
  let g;
  try { g = parseGPX(`<gpx>${xml}</gpx>`); } catch { return null; }
  const pts = simplify(g.points.map((p) => ({ lat: p.lat, lon: p.lon, ele: null })), 6);
  const b = [180, 90, -180, -90];
  for (const p of pts) { b[0] = Math.min(b[0], p.lon); b[1] = Math.min(b[1], p.lat); b[2] = Math.max(b[2], p.lon); b[3] = Math.max(b[3], p.lat); }
  return { n: (g.name || `Traccia ${i + 1}`).slice(0, 120), t: encodeTrack(pts), b };
}

// Legge un GPX con tante tracce un pezzo alla volta: può pesare centinaia di MB.
// chunks = iterabile (anche asincrono) di testo.
export async function readCollection(chunks, onCount) {
  const routes = [];
  let buf = '', seen = false;
  for await (const c of chunks) {
    buf += c;
    if (!seen && buf.length > 200) { if (!/<gpx\b/i.test(buf)) throw new Error('Non sembra un file GPX.'); seen = true; }
    const re = /<(trk|rte)\b[^>]*>[\s\S]*?<\/\1>/gi;
    let m, end = 0;
    while ((m = re.exec(buf))) { const r = toRoute(m[0], routes.length); if (r) routes.push(r); end = re.lastIndex; }
    if (end) { buf = buf.slice(end); onCount?.(routes.length); }
  }
  if (!seen && !/<gpx\b/i.test(buf) && !routes.length) throw new Error('Non sembra un file GPX.');
  return routes;
}

export async function* textChunks(file) {
  const reader = file.stream().getReader(), dec = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    yield dec.decode(value, { stream: true });
  }
  yield dec.decode();
}

// Raccolta in vista -> GeoJSON.
export function inView(c, [w, s, e, n]) {
  const features = [];
  (c?.routes || []).forEach((r, i) => {
    if (r.b[0] > e || r.b[2] < w || r.b[1] > n || r.b[3] < s) return;
    features.push({ type: 'Feature', properties: { i, name: r.n }, geometry: { type: 'LineString', coordinates: decodeTrack(r.t).map((p) => [p.lon, p.lat]) } });
  });
  return { type: 'FeatureCollection', features };
}
