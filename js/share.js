// La traccia in poche lettere, per il link da condividere e per le gite salvate.
// Funzioni pure, provate in tests/share.test.js.

// Semplificazione (Douglas–Peucker) in metri, quota compresa: le cime e le selle restano.
export function simplify(pts, tol = 8) {
  if (pts.length < 3) return pts.slice();
  const lat0 = (pts[0].lat * Math.PI) / 180;
  const v = pts.map((p) => [p.lon * Math.cos(lat0) * 111320, p.lat * 110574, Number.isFinite(p.ele) ? p.ele : 0]);
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const d = [0, 1, 2].map((k) => v[b][k] - v[a][k]);
    const len = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
    let best = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const q = [0, 1, 2].map((k) => v[i][k] - v[a][k]);
      const f = len ? Math.min(1, Math.max(0, (q[0] * d[0] + q[1] * d[1] + q[2] * d[2]) / len)) : 0;
      const dist = Math.hypot(q[0] - d[0] * f, q[1] - d[1] * f, q[2] - d[2] * f);
      if (dist > best) { best = dist; at = i; }
    }
    if (best > tol) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// Differenze tra punti successivi, in base 64 adatta a un indirizzo web.
const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
function put(n) {
  let z = n < 0 ? -2 * n - 1 : 2 * n;
  let out = '';
  do {
    const low = z % 32;
    z = Math.floor(z / 32);
    out += ABC[low + (z ? 32 : 0)];
  } while (z);
  return out;
}

export function encodeTrack(pts) {
  const hasEle = pts.every((p) => Number.isFinite(p.ele));
  let out = hasEle ? '1' : '0';
  let prev = [0, 0, 0];
  for (const p of pts) {
    const cur = [Math.round(p.lat * 1e5), Math.round(p.lon * 1e5), hasEle ? Math.round(p.ele) : 0];
    for (let k = 0; k < (hasEle ? 3 : 2); k++) out += put(cur[k] - prev[k]);
    prev = cur;
  }
  return out;
}

export function decodeTrack(text) {
  const dims = text[0] === '1' ? 3 : text[0] === '0' ? 2 : 0;
  if (!dims) throw new Error('Link non valido.');
  const nums = [];
  let z = 0, mul = 1;
  for (const c of text.slice(1)) {
    const v = ABC.indexOf(c);
    if (v < 0) throw new Error('Link non valido.');
    z += (v % 32) * mul;
    if (v >= 32) { mul *= 32; continue; }
    nums.push(z % 2 ? -(z + 1) / 2 : z / 2);
    z = 0; mul = 1;
  }
  if (mul !== 1 || nums.length % dims || nums.length < dims * 2) throw new Error('Link incompleto.');
  const pts = [];
  const cur = [0, 0, 0];
  for (let i = 0; i < nums.length; i += dims) {
    for (let k = 0; k < dims; k++) cur[k] += nums[i + k];
    const lat = cur[0] / 1e5, lon = cur[1] / 1e5;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('Link non valido.');
    pts.push({ lat, lon, ele: dims === 3 ? cur[2] : null, time: null });
  }
  return pts;
}

// "#g=…&n=nome". Tutto dopo il #: la traccia non arriva a nessun server.
// Se è lunga si semplifica di più, così il link si può ancora mandare in un messaggio.
export function shareHash(name, pts, max = 6000) {
  let tol = 6, code = encodeTrack(simplify(pts, tol));
  while (code.length > max && tol < 200) { tol *= 1.6; code = encodeTrack(simplify(pts, tol)); }
  return `#g=${code}&n=${encodeURIComponent(name)}`;
}

export function parseShare(url) {
  const at = String(url).indexOf('#g=');
  if (at < 0) return null;
  const q = new URLSearchParams(String(url).slice(at + 1));
  // Nei messaggi un link lungo può andare a capo.
  return { name: q.get('n') || 'Gita', points: decodeTrack((q.get('g') || '').replace(/\s+/g, '')) };
}
