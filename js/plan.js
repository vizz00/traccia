// Calcoli sulla gita: tempi lungo la traccia, punto chiave, orari e posizione.
// Funzioni pure (niente DOM), provate in tests/plan.test.js.
import { estimateHours, haversine } from './track.js';

// Ore dalla partenza, salita e discesa accumulate in ogni punto (stessa regola dei totali).
export function timeline(d, ele, thr = 3) {
  const t = [], up = [], down = [];
  let ref = null, u = 0, w = 0;
  for (let i = 0; i < d.length; i++) {
    const e = ele[i];
    if (Number.isFinite(e)) {
      if (ref === null) ref = e;
      else if (e - ref >= thr) { u += e - ref; ref = e; } else if (ref - e >= thr) { w += ref - e; ref = e; }
    }
    up.push(u);
    down.push(w);
    t.push(estimateHours(d[i], u, w));
  }
  return { t, up, down };
}

// Il tratto di ~100 m più ripido (pendenza media del terreno, almeno 30°). A parità pesa di più
// un tratto segnalato (bollettino o terreno trappola). `flags` = [{ on: [...], text }].
export function crux(d, slope, flags = [], win = 100, min = 30) {
  let best = null;
  for (let i = 0; i < d.length; i++) {
    let j = i, sum = 0, n = 0;
    while (j < d.length && d[j] - d[i] <= win) {
      if (Number.isFinite(slope[j])) { sum += slope[j]; n++; }
      j++;
    }
    const i1 = j - 1;
    if (n < 3 || d[i1] - d[i] < win * 0.6) continue;
    const mean = sum / n;
    if (mean < min) continue;
    const tags = flags.filter((f) => f.on && f.on.slice(i, i1 + 1).some(Boolean));
    const score = mean + 3 * tags.length;
    if (!best || score > best.score) {
      let k = i;
      for (let q = i; q <= i1; q++) if (slope[q] > (Number.isFinite(slope[k]) ? slope[k] : -1)) k = q;
      best = { i0: i, i1, k, mean, max: slope[k], score, tags: tags.map((f) => f.text) };
    }
  }
  return best;
}

// Ore di sole dopo l'alba prima che il pendio si scaldi, per esposizione (N, NE, E, SE, S, SO, O, NO).
// Null = il sole non basta: conta solo la temperatura dell'aria.
const SUN_DELAY = [null, null, 2, 2.5, 3, 4.5, 6, null];
const LAPSE = 0.0065; // °C per metro

// Prima ora in cui la neve di un pendio di quota `ele` ed esposizione `aspect` diventa molle.
export function softHour(hours, sunrise, ele, refEle, aspect) {
  const sector = Number.isFinite(aspect) ? Math.round(aspect / 45) % 8 : null;
  const delay = sector == null ? null : SUN_DELAY[sector];
  for (const h of hours) {
    if (h.h < sunrise || !Number.isFinite(h.temp)) continue;
    const temp = h.temp + LAPSE * (refEle - ele);
    if (temp >= 3) return h.h;
    if (delay != null && h.h >= sunrise + delay && temp >= 0 && !(h.cloud > 60)) return h.h;
  }
  return null;
}

// Orari di una gita: tempi (ore dalla partenza), ultimo orario per il rientro con la luce e
// per passare sui pendii ripidi prima che la neve si scaldi. `day` = { hours, sunrise, sunset }.
export function plan({ t, ele, slope, aspect }, day, refEle, margin = 1) {
  const total = t[t.length - 1];
  let top = 0;
  ele.forEach((v, i) => { if (Number.isFinite(v) && !(ele[top] >= v)) top = i; });
  const lightStart = day.sunset - margin - total;
  let warm = null; // il punto che impone la partenza più presto
  const cache = new Map();
  for (let i = 0; i < t.length; i++) {
    if (!(slope[i] >= 30) || !Number.isFinite(ele[i])) continue;
    const key = `${Math.round(ele[i] / 50)},${Number.isFinite(aspect[i]) ? Math.round(aspect[i] / 45) % 8 : '-'}`;
    if (!cache.has(key)) cache.set(key, softHour(day.hours, day.sunrise, ele[i], refEle, aspect[i]));
    const h = cache.get(key);
    if (h != null && (!warm || h - t[i] < warm.start)) warm = { start: h - t[i], hour: h, i };
  }
  const latest = Math.min(lightStart, warm ? warm.start : Infinity);
  return { total, top, toTop: t[top], lightStart, warm, latest };
}

// Punto della traccia più vicino. Con andata e ritorno sugli stessi metri si sceglie
// il passaggio più vicino a dove si era prima (`prev`), preferendo quello in avanti.
export function locateOnTrack(s, lat, lon, prev = null) {
  const kx = Math.cos((lat * Math.PI) / 180) * 111320, ky = 110574;
  const cand = [];
  let min = Infinity;
  for (let i = 0; i < s.length - 1; i++) {
    const ax = (s[i].lon - lon) * kx, ay = (s[i].lat - lat) * ky;
    const dx = (s[i + 1].lon - s[i].lon) * kx, dy = (s[i + 1].lat - s[i].lat) * ky;
    const len = dx * dx + dy * dy;
    const f = len > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len)) : 0;
    const dist = Math.hypot(ax + dx * f, ay + dy * f);
    cand.push({ i, f, dist, d: s[i].d + (s[i + 1].d - s[i].d) * f });
    if (dist < min) min = dist;
  }
  if (!cand.length) return { i: 0, f: 0, d: 0, dist: haversine(lat, lon, s[0].lat, s[0].lon) };
  const near = cand.filter((c) => c.dist <= min + 25);
  if (prev == null) return near.reduce((a, c) => (c.d < a.d - 200 || (c.d <= a.d + 200 && c.dist < a.dist) ? c : a));
  const cost = (c) => (c.d >= prev - 60 ? c.d - prev : (prev - c.d) * 3) + c.dist * 4;
  return near.reduce((a, c) => (cost(c) < cost(a) ? c : a));
}
