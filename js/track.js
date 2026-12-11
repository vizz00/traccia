// Geometria e analisi di una traccia. Funzioni pure (niente DOM), provate in tests/track.test.js.

const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;

export function haversine(lat1, lon1, lat2, lon2) {
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

// Punti ogni `step` metri lungo la traccia (al massimo `max` punti).
// Ritorna array di { lat, lon, ele (o NaN), time (o NaN), d (metri dall'inizio) }.
export function resample(pts, step = 20, max = 2500) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + haversine(pts[i - 1].lat, pts[i - 1].lon, pts[i].lat, pts[i].lon));
  const total = cum[cum.length - 1];
  const s = Math.max(step, total / max);
  const n = Math.max(2, Math.round(total / s) + 1);
  const out = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const d = (total * k) / (n - 1);
    while (j < pts.length - 2 && cum[j + 1] < d) j++;
    const seg = cum[j + 1] - cum[j];
    const f = seg > 0 ? Math.min(1, Math.max(0, (d - cum[j]) / seg)) : 0;
    const a = pts[j], b = pts[j + 1];
    const mix = (x, y) => (x == null || y == null ? NaN : x + (y - x) * f);
    out.push({ lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f, ele: mix(a.ele, b.ele), time: mix(a.time, b.time), d });
  }
  return out;
}

// Media mobile su 2*half+1 valori (ignora i NaN).
export function smooth(arr, half = 2) {
  return arr.map((_, i) => {
    let s = 0, c = 0;
    for (let k = Math.max(0, i - half); k <= Math.min(arr.length - 1, i + half); k++) if (Number.isFinite(arr[k])) { s += arr[k]; c++; }
    return c ? s / c : NaN;
  });
}

// Salita e discesa totali, ignorando oscillazioni più piccole di `thr` metri.
export function gainLoss(ele, thr = 3) {
  let up = 0, down = 0, ref = null;
  for (const e of ele) {
    if (!Number.isFinite(e)) continue;
    if (ref === null) { ref = e; continue; }
    if (e - ref >= thr) { up += e - ref; ref = e; } else if (ref - e >= thr) { down += ref - e; ref = e; }
  }
  return { up, down };
}

// Tempo stimato (regola svizzera/SAC): 4 km/h in piano, 300 m/h in salita, 500 m/h in discesa;
// si prende il maggiore tra orizzontale e verticale e si aggiunge metà del minore.
export function estimateHours(distM, up, down) {
  const h = distM / 4000;
  const v = up / 300 + down / 500;
  return Math.max(h, v) + Math.min(h, v) / 2;
}

// Fasce di pendenza (gradi): stesse della mappa.
export const BANDS = [
  { min: 0, label: '<5°', color: '#5b8f73' },
  { min: 5, label: '5–10°', color: '#7fb58f' },
  { min: 10, label: '10–30°', color: '#c9e4d0' },
  { min: 30, label: '30–35°', color: '#f5e400' },
  { min: 35, label: '35–40°', color: '#f39200' },
  { min: 40, label: '40–45°', color: '#e30613' },
  { min: 45, label: '≥45°', color: '#a64ca6' },
];
export function bandOf(deg) {
  if (!Number.isFinite(deg)) return -1;
  let b = 0;
  for (let i = 0; i < BANDS.length; i++) if (deg >= BANDS[i].min) b = i;
  return b;
}

// Riduzione elementare di Munter: limite di pendenza secondo il grado di pericolo.
// Grado 1: nessuna riduzione (40° come soglia minima); grado 5: da evitare, 30° per non lasciare vuoti.
export const MUNTER = { 1: 40, 2: 40, 3: 35, 4: 30, 5: 30 };
export const munterFor = (grade) => MUNTER[Math.min(5, Math.max(1, grade))];

// Chilometri per fascia di pendenza. `slope` = gradi per campione.
export function kmPerBand(slope, d) {
  const km = BANDS.map(() => 0);
  for (let i = 0; i < slope.length; i++) {
    const b = bandOf(slope[i]);
    if (b < 0) continue;
    const len = (i < d.length - 1 ? d[i + 1] - d[i] : d[i] - d[i - 1]) || 0;
    km[b] += len / 1000;
  }
  return km;
}

// Tratti con pendenza >= limit. Si uniscono i tratti separati da meno di `gap` m e si scartano
// quelli più corti di `minLen` m. `limit` è un numero oppure un array (una soglia per punto). Ritorna [{ i0, i1, d0, d1, len, max, ele0, ele1 }].
export function sections(slope, d, ele, limit, minLen = 30, gap = 25) {
  const runs = [];
  let start = -1;
  for (let i = 0; i <= slope.length; i++) {
    const on = i < slope.length && slope[i] >= (Array.isArray(limit) ? limit[i] : limit);
    if (on && start < 0) start = i;
    if (!on && start >= 0) { runs.push([start, i - 1]); start = -1; }
  }
  const merged = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && d[r[0]] - d[last[1]] <= gap) last[1] = r[1]; else merged.push([...r]);
  }
  return merged
    .map(([i0, i1]) => {
      let max = 0;
      for (let i = i0; i <= i1; i++) if (slope[i] > max) max = slope[i];
      const i1e = Math.min(slope.length - 1, i1 + 1);
      return { i0, i1: i1e, d0: d[i0], d1: d[i1e], len: d[i1e] - d[i0], max, ele0: ele[i0], ele1: ele[i1e] };
    })
    .filter((s) => s.len >= minLen);
}

export const SECTORS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
// Metri di traccia per esposizione (direzione verso cui scende il pendio) sui punti con pendenza >= minSlope.
export function aspectBins(slope, aspect, d, minSlope) {
  const bins = SECTORS.map(() => 0);
  for (let i = 0; i < slope.length; i++) {
    if (!(slope[i] >= minSlope) || !Number.isFinite(aspect[i])) continue;
    const len = (i < d.length - 1 ? d[i + 1] - d[i] : d[i] - d[i - 1]) || 0;
    bins[Math.round(aspect[i] / 45) % 8] += len;
  }
  return bins;
}
