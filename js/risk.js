// Terreno attorno a un punto della traccia: pendii ripidi sopra, canali/conche, creste e cornici.
// Funzioni pure: `heightAt(lon, lat)` dà la quota (m) e viene dal rilievo (nel worker) o da un modello (nei test).
// Stima dal rilievo, a raggi di 10 m fino a 250 m: non sostituisce l'occhio sul posto.

const NB = 16; // direzioni (ogni 22,5°)
const STEP = 10; // m
const K = 25; // raggi: 10 … 250 m
const TAN30 = Math.tan((30 * Math.PI) / 180);
export const RISK_STRIDE = 10;
// Campi per punto: [overH, overDist, concave, ridgeOn, ridgeAspect, ridgeSlope, crestH, crestDist, crestFace, crestNear]
export const RISK_FIELDS = ['overH', 'overDist', 'concave', 'ridgeOn', 'ridgeAspect', 'ridgeSlope', 'crestH', 'crestDist', 'crestFace', 'crestNear'];

const deg = (rad) => (rad * 180) / Math.PI;

export function riskAt(heightAt, lon, lat) {
  const mx = 111320 * Math.cos((lat * Math.PI) / 180), my = 110574;
  const h0 = heightAt(lon, lat);
  const out = new Array(RISK_STRIDE).fill(NaN);
  if (!Number.isFinite(h0)) return out;
  const H = [];
  for (let b = 0; b < NB; b++) {
    const a = (b * 360) / NB, sx = Math.sin((a * Math.PI) / 180), cy = Math.cos((a * Math.PI) / 180);
    const row = new Array(K);
    for (let k = 0; k < K; k++) {
      const r = (k + 1) * STEP;
      row[k] = heightAt(lon + (sx * r) / mx, lat + (cy * r) / my);
    }
    H.push(row);
  }
  const at = (b, k) => (k < 0 ? h0 : H[b][k]);

  // Pendii ≥30° sopra (almeno 20 m di fila) che scendono verso il punto.
  let overH = 0, overDist = NaN;
  for (let b = 0; b < NB; b++) {
    for (let k = 0; k < K - 1; k++) {
      const s0 = (at(b, k) - at(b, k - 1)) / STEP, s1 = (at(b, k + 1) - at(b, k)) / STEP;
      if (!(s0 >= TAN30 && s1 >= TAN30)) continue;
      const top = at(b, k + 1) - h0, dist = (k + 2) * STEP;
      if (top >= 15 && (!Number.isFinite(overDist) || dist < overDist)) overDist = dist;
      if (top >= 15 && top > overH) overH = top;
    }
  }
  out[0] = overH;
  out[1] = overDist;

  // Canale o conca: i due lati a 30 m sono più alti del punto.
  let concave = -Infinity;
  for (let b = 0; b < NB / 2; b++) concave = Math.max(concave, Math.min(H[b][2], H[b + NB / 2][2]) - h0);
  out[2] = Number.isFinite(concave) ? concave : NaN;

  // Sulla cresta: i due lati a 30 m sono più bassi; lato più ripido = lato della possibile cornice.
  let best = -Infinity, bb = 0;
  for (let b = 0; b < NB / 2; b++) {
    const c = Math.min(h0 - H[b][2], h0 - H[b + NB / 2][2]);
    if (c > best) { best = c; bb = b; }
  }
  if (best >= 5) {
    const d1 = h0 - H[bb][3], d2 = h0 - H[bb + NB / 2][3];
    const side = d1 >= d2 ? bb : bb + NB / 2;
    out[3] = 1;
    out[4] = (side * 360) / NB;
    out[5] = deg(Math.atan(Math.max(d1, d2) / 40));
  } else out[3] = 0;

  // Cresta più vicina sopra (entro 150 m, almeno 8 m più in alto, dall'altra parte scende ≥30°).
  let crestDist = Infinity;
  for (let b = 0; b < NB; b++) {
    for (let k = 1; k < 15; k++) {
      const c = H[b][k];
      if (!(c - h0 >= 8 && c > H[b][k - 1] && c >= H[b][k + 1] && c - H[b][k + 3] >= 17)) continue;
      const r = (k + 1) * STEP;
      if (r < crestDist && r >= 20) {
        crestDist = r;
        out[6] = c - h0;
        out[7] = r;
        out[8] = (((b * 360) / NB + 180) % 360);
        out[9] = deg(Math.atan((c - at(b, k - 2)) / 20));
      }
      break;
    }
  }
  return out;
}

// Quote da una griglia di tessere: tile(tx, ty) → { h: Float32Array, size } oppure null.
export function makeHeightAt(z, tile, lonLatToTile) {
  return (lon, lat) => {
    const t = lonLatToTile(lon, lat, z);
    const first = tile(Math.floor(t.x), Math.floor(t.y));
    if (!first) return NaN;
    const size = first.size;
    const gx = t.x * size - 0.5, gy = t.y * size - 0.5;
    const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
    const px = (x, y) => {
      const tt = tile(Math.floor(x / size), Math.floor(y / size)) || first;
      const cx = Math.min(size - 1, Math.max(0, x - Math.floor(x / size) * size));
      const cy = Math.min(size - 1, Math.max(0, y - Math.floor(y / size) * size));
      return tt.h[cy * size + cx];
    };
    return (px(x0, y0) * (1 - fx) + px(x0 + 1, y0) * fx) * (1 - fy) + (px(x0, y0 + 1) * (1 - fx) + px(x0 + 1, y0 + 1) * fx) * fy;
  };
}
