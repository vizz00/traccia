// Grafici di una stazione: temperatura, neve al suolo e precipitazioni su 24 ore, 3, 7 o 30 giorni (come in Polvere).
// Dati orari [secondi, temperatura, neve al suolo, precipitazione mm (solo alcune stazioni)]; dove mancano letture la linea si interrompe.

export const RANGES = [[1, '24 h'], [3, '3 g'], [7, '7 g'], [30, '30 g']];
const W = 360, H = 112, L = 30, R = 6, T = 6, B = 4;
const WEEK = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
const GAP = 3 * 3600; // oltre 3 ore senza letture la linea si stacca

export const inRange = (points, days, nowSec) => points.filter((p) => p[0] >= nowSec - days * 86400);

export const whenText = (sec) => {
  const d = new Date(sec * 1000);
  return `${WEEK[d.getDay()]} ${d.getDate()}, ${d.getHours()}:00`;
};

// Scala con numeri tondi che contiene tutti i valori.
export function scale(values, { floor = null, minSpan = 10 } = {}) {
  let lo = floor ?? Math.min(...values), hi = Math.max(...values);
  if (hi - lo < minSpan) {
    if (floor == null) { const m = (hi + lo) / 2; lo = m - minSpan / 2; hi = m + minSpan / 2; } else hi = lo + minSpan;
  }
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200].find((s) => (hi - lo) / s <= 4) || 500;
  return { lo: Math.floor(lo / step) * step, hi: Math.ceil(hi / step) * step, step };
}

// Pezzi continui di una serie: [[[sec, val], …], …].
export function segments(points, i) {
  const out = [];
  let cur = [], last = 0;
  for (const p of points) {
    if (p[i] == null) continue;
    if (cur.length && p[0] - last > GAP) { out.push(cur); cur = []; }
    cur.push([p[0], p[i]]);
    last = p[0];
  }
  if (cur.length) out.push(cur);
  return out;
}

// Mezzanotti dell'intervallo (ora locale).
function midnights(from, to) {
  const d = new Date(from * 1000);
  d.setHours(24, 0, 0, 0);
  const out = [];
  while (d.getTime() / 1000 < to) { out.push(d.getTime() / 1000); d.setDate(d.getDate() + 1); }
  return out;
}

export const xOf = (sec, from, to) => L + ((sec - from) / Math.max(1, to - from)) * (W - L - R);

// kind: 'temp' (arancio sopra lo zero, azzurro sotto) o 'snow' (area).
function chart(points, i, kind, from, to, uid) {
  const vals = points.map((p) => p[i]).filter((v) => v != null);
  if (!vals.length) return `<p class="muted sh-none">Questa stazione non dà ${kind === 'temp' ? 'la temperatura' : 'la neve al suolo'}.</p>`;
  const { lo, hi, step } = kind === 'temp' ? scale(vals) : scale(vals, { floor: 0, minSpan: 20 });
  const x = (s) => xOf(s, from, to);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  let g = '';
  for (let v = lo; v <= hi + 0.001; v += step) {
    g += `<line class="${kind === 'temp' && v === 0 ? 'sh-zero' : 'sh-grid'}" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 4}" y="${y(v) + 3}" text-anchor="end">${Math.round(v)}</text>`;
  }
  for (const m of midnights(from, to)) g += `<line class="sh-grid" x1="${x(m)}" x2="${x(m)}" y1="${T}" y2="${H - B}"/>`;
  const base = y(kind === 'temp' ? Math.min(hi, Math.max(lo, 0)) : lo);
  let line = '', area = '';
  for (const s of segments(points, i)) {
    const d = s.map(([t, v], k) => `${k ? 'L' : 'M'}${x(t).toFixed(1)},${y(v).toFixed(1)}`).join('');
    line += s.length > 1 ? d : `${d}h1`;
    area += `${d}L${x(s[s.length - 1][0]).toFixed(1)},${base.toFixed(1)}L${x(s[0][0]).toFixed(1)},${base.toFixed(1)}Z`;
  }
  const draw = (cls) => `<path class="sh-area ${cls}" d="${area}"/><path class="sh-line ${cls}" d="${line}"/>`;
  const body = kind === 'temp'
    ? `<clipPath id="${uid}-up"><rect x="0" y="0" width="${W}" height="${y(Math.min(hi, Math.max(lo, 0)))}"/></clipPath><clipPath id="${uid}-dn"><rect x="0" y="${y(Math.min(hi, Math.max(lo, 0)))}" width="${W}" height="${H}"/></clipPath><g clip-path="url(#${uid}-up)">${draw('sh-warm')}</g><g clip-path="url(#${uid}-dn)">${draw('sh-cold')}</g>`
    : draw('sh-cold');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${kind === 'temp' ? 'Temperatura' : 'Neve al suolo'}">${g}${body}<line class="sh-cursor" data-cursor x1="0" x2="0" y1="${T}" y2="${H - B}" style="display:none"/></svg>`;
}

// Precipitazione ora per ora, a colonnine.
function bars(points, from, to) {
  const { hi, step } = scale(points.map((p) => p[3]).filter((v) => v != null), { floor: 0, minSpan: 4 });
  const y = (v) => T + (1 - v / hi) * (H - T - B);
  let g = '';
  for (let v = 0; v <= hi + 0.001; v += step) g += `<line class="sh-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 4}" y="${y(v) + 3}" text-anchor="end">${v}</text>`;
  for (const m of midnights(from, to)) g += `<line class="sh-grid" x1="${xOf(m, from, to)}" x2="${xOf(m, from, to)}" y1="${T}" y2="${H - B}"/>`;
  const w = Math.max(1, (3600 / (to - from)) * (W - L - R) * 0.8);
  const body = points.filter((p) => p[3] > 0)
    .map((p) => `<rect class="sh-bar" x="${Math.max(L, xOf(p[0], from, to) - w / 2).toFixed(1)}" y="${y(p[3]).toFixed(1)}" width="${w.toFixed(1)}" height="${(y(0) - y(p[3])).toFixed(1)}"/>`)
    .join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Precipitazioni">${g}${body}<line class="sh-cursor" data-cursor x1="0" x2="0" y1="${T}" y2="${H - B}" style="display:none"/></svg>`;
}

// Etichette dei giorni sotto i grafici.
function dayLabels(from, to, days) {
  const every = days > 7 ? 5 : 1;
  let out = '';
  if (days <= 1) {
    const d = new Date(from * 1000);
    d.setMinutes(0, 0, 0);
    for (let s = d.getTime() / 1000 + 3600; s < to; s += 3600) {
      const h = new Date(s * 1000).getHours();
      if (h % 6 === 0) out += `<text x="${xOf(s, from, to)}" y="11" text-anchor="middle">${h}:00</text>`;
    }
  } else {
    midnights(from - 86400, to).forEach((m, k) => {
      const mid = m + 43200;
      const d = new Date(mid * 1000);
      if (mid > from && mid < to && k % every === 0) out += `<text x="${xOf(mid, from, to)}" y="11" text-anchor="middle">${days > 7 ? `${d.getDate()}/${d.getMonth() + 1}` : `${WEEK[d.getDay()]} ${d.getDate()}`}</text>`;
    });
  }
  return `<svg class="sh-days" viewBox="0 0 ${W} 14" aria-hidden="true">${out}</svg>`;
}

const last = (points, i) => [...points].reverse().find((p) => p[i] != null) || null;
export const fmtT = (v) => `${v.toFixed(1).replace('.', ',')}°`;

// Il riquadro completo. `h`: risposta di loadHistory; `days`: intervallo scelto.
export function shownDays(h, days) {
  const max = h.maxDays || 30;
  return days > max ? (max >= 7 ? 7 : 3) : days; // periodo scelto su un'altra stazione, qui non c'è
}

export function historyHtml(h, chosen, nowSec = Date.now() / 1000) {
  const max = h.maxDays || 30;
  const days = shownDays(h, chosen);
  const points = inRange(h.points, days, nowSec);
  const chips = `<div class="sh-ranges" role="group" aria-label="Periodo">${RANGES.map(([d, label]) => {
    const off = d > 1 && d > max && !(d === 3 && max >= 2);
    return `<button type="button" data-sh-days="${d}" aria-pressed="${d === days}"${off ? ' disabled' : ''}>${label}</button>`;
  }).join('')}</div>`;
  const note = h.maxDays ? `<p class="sh-note">Questa stazione pubblica solo ${max < 7 ? 'le ultime 48 ore' : "l'ultima settimana"}.</p>` : '';
  const rain = points.some((p) => p[3] != null);
  const rainNote = rain && days > 3 ? '<p class="sh-note">Precipitazioni disponibili solo per gli ultimi 3 giorni.</p>' : '';
  if (!points.length) return `${chips}<p class="muted sh-none">Nessuna lettura in questo periodo.</p>${note}`;
  const from = nowSec - days * 86400, to = nowSec;
  const head = (name, i, fmt) => {
    const p = last(points, i);
    return `<p class="sh-head"><span>${name}</span><span class="sh-val" data-val="${i}">${p ? `<small>${whenText(p[0])}</small> <b>${fmt(p[i])}</b>` : ''}</span></p>`;
  };
  return `${chips}
    <div class="sh-plot" data-sh-plot data-from="${from}" data-to="${to}">
      ${head('Temperatura', 1, fmtT)}${chart(points, 1, 'temp', from, to, 'sh-t')}
      ${head('Neve al suolo', 2, (v) => `${v} cm`)}${chart(points, 2, 'snow', from, to, 'sh-s')}
      ${rain ? head('Precipitazioni', 3, (v) => `${String(v).replace('.', ',')} mm`) + bars(points, from, to) : ''}
      ${dayLabels(from, to, days)}
    </div>
    ${rainNote}${note}`;
}

// Dito o mouse sul grafico: mostra le letture di quell'ora. `frac` = posizione 0..1 sulla larghezza.
export function readAt(points, frac, from, to) {
  const sec = from + ((frac * W - L) / (W - L - R)) * (to - from);
  let best = null;
  for (const p of points) if (!best || Math.abs(p[0] - sec) < Math.abs(best[0] - sec)) best = p;
  return best;
}
