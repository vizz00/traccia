// Percorso a minor sforzo sul rilievo, per il disegno assistito.
// Funzioni pure: lavorano su una griglia di quote, così si provano senza rete.

// Costo per metro percorso a una certa pendenza (gradi): quasi piatto = 1, cresce con la pendenza
// e dopo la soglia diventa una barriera molto alta (ma non infinita: se non c'è altra via, passa).
export function slopeCost(deg, maxDeg) {
  const a = Math.abs(deg);
  if (a <= 12) return 1 + a * 0.02;
  if (a <= maxDeg) {
    const t = (a - 12) / Math.max(1, maxDeg - 12);
    return 1.25 + 3 * t * t;
  }
  return 4.25 + (a - maxDeg) * 12;
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

// grid: { h: Float32Array (nx*ny, NaN = senza dati), nx, ny, cellX, cellY } (metri per cella).
// start, end: [col, row]. Ritorna [[col,row],...] oppure null.
export function findPath(grid, start, end, { maxDeg = 35, avoid = null } = {}) {
  const { h, nx, ny, cellX, cellY } = grid;
  const idx = (c, r) => r * nx + c;
  const s = idx(start[0], start[1]), e = idx(end[0], end[1]);
  const n = nx * ny;
  const g = new Float32Array(n).fill(Infinity);
  const from = new Int32Array(n).fill(-1);
  const heap = []; // [f, i]
  const push = (f, i) => {
    heap.push([f, i]);
    let k = heap.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (heap[p][0] <= heap[k][0]) break;
      [heap[p], heap[k]] = [heap[k], heap[p]];
      k = p;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };
  const dist = (c, r) => Math.hypot((c - end[0]) * cellX, (r - end[1]) * cellY);
  g[s] = 0;
  push(dist(start[0], start[1]), s);
  const closed = new Uint8Array(n);
  while (heap.length) {
    const [, i] = pop();
    if (closed[i]) continue;
    closed[i] = 1;
    if (i === e) break;
    const c = i % nx, r = (i / nx) | 0;
    for (const [dc, dr] of DIRS) {
      const c2 = c + dc, r2 = r + dr;
      if (c2 < 0 || r2 < 0 || c2 >= nx || r2 >= ny) continue;
      const j = idx(c2, r2);
      if (closed[j] || !Number.isFinite(h[j]) || !Number.isFinite(h[i])) continue;
      const len = Math.hypot(dc * cellX, dr * cellY);
      const deg = (Math.atan2(h[j] - h[i], len) * 180) / Math.PI;
      let cost = len * slopeCost(deg, maxDeg);
      if (avoid && avoid[j]) cost *= 6;
      const ng = g[i] + cost;
      if (ng < g[j]) {
        g[j] = ng;
        from[j] = i;
        push(ng + dist(c2, r2), j);
      }
    }
  }
  if (!closed[e]) return null;
  const path = [];
  for (let i = e; i !== -1; i = from[i]) path.push([i % nx, (i / nx) | 0]);
  return path.reverse();
}

// Toglie i punti che stanno (quasi) su una retta, per non avere migliaia di vertici.
export function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let md = 0, mi = -1;
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const L = Math.hypot(bx - ax, by - ay) || 1e-12;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L;
      if (d > md) { md = d; mi = i; }
    }
    if (md > tol && mi > 0) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// Dimensioni della griglia per andare da A a B (gradi) con un margine: celle di ~cell metri,
// ingrandite se serve per non superare maxCells per lato.
export function gridSpec(a, b, { cell = 12, margin = 0.35, minMarginM = 500, maxSide = 700 } = {}) {
  const lat0 = (a[1] + b[1]) / 2;
  const mx = 111320 * Math.cos((lat0 * Math.PI) / 180), my = 110574;
  const mLon = Math.max(minMarginM / mx, Math.abs(b[0] - a[0]) * margin);
  const mLat = Math.max(minMarginM / my, Math.abs(b[1] - a[1]) * margin);
  const west = Math.min(a[0], b[0]) - mLon, east = Math.max(a[0], b[0]) + mLon;
  const south = Math.min(a[1], b[1]) - mLat, north = Math.max(a[1], b[1]) + mLat;
  const wM = (east - west) * mx, hM = (north - south) * my;
  const step = Math.max(cell, wM / maxSide, hM / maxSide);
  const nx = Math.max(2, Math.ceil(wM / step)), ny = Math.max(2, Math.ceil(hM / step));
  return { west, east, south, north, nx, ny, cellX: wM / nx, cellY: hM / ny };
}

export const cellToLonLat = (spec, c, r) => [spec.west + ((c + 0.5) / spec.nx) * (spec.east - spec.west), spec.north - ((r + 0.5) / spec.ny) * (spec.north - spec.south)];
export const lonLatToCell = (spec, lon, lat) => [
  Math.min(spec.nx - 1, Math.max(0, Math.floor(((lon - spec.west) / (spec.east - spec.west)) * spec.nx))),
  Math.min(spec.ny - 1, Math.max(0, Math.floor(((spec.north - lat) / (spec.north - spec.south)) * spec.ny))),
];

// Costo minimo da `src` a ogni cella (Dijkstra, stessi costi di findPath). Infinity = non raggiungibile.
export function costField(grid, src, { maxDeg = 35, limit = Infinity } = {}) {
  const { h, nx, ny, cellX, cellY } = grid;
  const g = new Float32Array(nx * ny).fill(Infinity);
  const heap = [];
  const push = (f, i) => {
    heap.push([f, i]);
    let k = heap.length - 1;
    while (k > 0) { const q = (k - 1) >> 1; if (heap[q][0] <= heap[k][0]) break; [heap[q], heap[k]] = [heap[k], heap[q]]; k = q; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };
  const s = src[1] * nx + src[0];
  g[s] = 0;
  push(0, s);
  const done = new Uint8Array(nx * ny);
  while (heap.length) {
    const [f, i] = pop();
    if (done[i]) continue;
    done[i] = 1;
    if (f > limit) break;
    const c = i % nx, r = (i / nx) | 0;
    for (const [dc, dr] of DIRS) {
      const c2 = c + dc, r2 = r + dr;
      if (c2 < 0 || r2 < 0 || c2 >= nx || r2 >= ny) continue;
      const j = r2 * nx + c2;
      if (!Number.isFinite(h[j]) || !Number.isFinite(h[i])) continue;
      const len = Math.hypot(dc * cellX, dr * cellY);
      const ng = f + len * slopeCost((Math.atan2(h[j] - h[i], len) * 180) / Math.PI, maxDeg);
      if (ng < g[j]) { g[j] = ng; push(ng, j); }
    }
  }
  return g;
}

// Corridoio: le celle da cui si passa da A a B spendendo al massimo `extra` in più del percorso
// migliore (costo ≈ metri di cammino piano). Di default l'extra è il 3% del costo, tra 10 e 40:
// stretto dove il terreno obbliga (canali, passaggi), un po' più largo nel terreno aperto.
// Con `slack` (rapporto) si può scegliere un margine relativo. Ritorna { mask: Uint8Array, best }.
export function corridor(grid, start, end, { maxDeg = 35, slack = null, extra = null } = {}) {
  const best0 = costField(grid, start, { maxDeg });
  const best = best0[end[1] * grid.nx + end[0]];
  if (!Number.isFinite(best)) return null;
  const add = slack ? best * (slack - 1) : (extra ?? Math.min(40, Math.max(10, best * 0.03)));
  const limit = best + add;
  const ga = costField(grid, start, { maxDeg, limit });
  const gb = costField(grid, end, { maxDeg, limit });
  const mask = new Uint8Array(grid.nx * grid.ny);
  for (let i = 0; i < mask.length; i++) mask[i] = ga[i] + gb[i] <= limit ? 1 : 0;
  return { mask, best };
}
