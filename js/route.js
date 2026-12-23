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

// Pendenza del terreno (gradi) in ogni cella: conta il pendio che si attraversa, non solo quanto sale la traccia.
export function terrainSlope({ h, nx, ny, cellX, cellY }) {
  const out = new Float32Array(nx * ny);
  const at = (c, r, self) => { const v = h[Math.min(ny - 1, Math.max(0, r)) * nx + Math.min(nx - 1, Math.max(0, c))]; return Number.isFinite(v) ? v : self; };
  for (let r = 0; r < ny; r++) {
    for (let c = 0; c < nx; c++) {
      const v = h[r * nx + c];
      if (!Number.isFinite(v)) { out[r * nx + c] = NaN; continue; }
      const wx = (Math.min(nx - 1, c + 1) - Math.max(0, c - 1)) * cellX || cellX, wy = (Math.min(ny - 1, r + 1) - Math.max(0, r - 1)) * cellY || cellY;
      out[r * nx + c] = (Math.atan(Math.hypot((at(c + 1, r, v) - at(c - 1, r, v)) / wx, (at(c, r + 1, v) - at(c, r - 1, v)) / wy)) * 180) / Math.PI;
    }
  }
  return out;
}

// Costo in più per metro su un pendio di `deg` gradi: niente sotto la soglia meno 5°, poi cresce;
// oltre la soglia è una barriera molto alta (ma non infinita, come slopeCost).
export function terrainCost(deg, maxDeg) {
  if (!(deg > maxDeg - 5)) return 0;
  if (deg <= maxDeg) return (deg - maxDeg + 5) * 0.2;
  return 6 + (deg - maxDeg) * 12;
}

// Metri del percorso su pendii oltre la soglia (quando non c'è altra via).
export function steepMeters(grid, path, maxDeg, slope = terrainSlope(grid)) {
  let m = 0;
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    if (Math.max(slope[a[1] * grid.nx + a[0]], slope[b[1] * grid.nx + b[0]]) > maxDeg) m += Math.hypot((b[0] - a[0]) * grid.cellX, (b[1] - a[1]) * grid.cellY);
  }
  return m;
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

// grid: { h: Float32Array (nx*ny, NaN = senza dati), nx, ny, cellX, cellY } (metri per cella).
// start, end: [col, row]. Ritorna [[col,row],...] oppure null.
export function findPath(grid, start, end, { maxDeg = 35, avoid = null } = {}) {
  const { h, nx, ny, cellX, cellY } = grid;
  const idx = (c, r) => r * nx + c;
  const slope = terrainSlope(grid);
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
      let cost = len * (slopeCost(deg, maxDeg) + terrainCost(slope[j], maxDeg));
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

