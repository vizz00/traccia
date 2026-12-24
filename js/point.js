// Tocca un punto della mappa: quota, pendenza ed esposizione dal rilievo, bollettino valanghe della zona
// (con i problemi che valgono per quel pendio) e meteo alla quota del punto.
import { bulletinForPoint, inElevation, isProblem, noProblemsText, romeDate, dayText, zoneLabel, DANGER_COLORS } from './avalanche.js';
import { weatherFor, weatherBody } from './weather.js';

const ASPECT = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const ASPECT_IT = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const TERRAIN_Z = 14;

export function initPoint({ map, maplibregl, runJob }) {
  const card = document.getElementById('point-card'), body = document.getElementById('point-body');
  let seq = 0, avSeq = 0, P = null, marker = null, day = 0;

  const blocked = () => ['layers-panel', 'gpx-sheet'].some((id) => { const el = document.getElementById(id); return el && !el.hidden; });
  map.on('click', (e) => {
    if (e.originalEvent?.target?.tagName !== 'CANVAS') return; // marker e pulsanti
    if (blocked()) return; // il tocco serve a chiudere il pannello
    if (document.body.classList.contains('drawing')) return; // in disegno il tocco aggiunge un punto
    // Un itinerario sotto il dito ha il suo menu ("Apri come gita"): qui non si apre la scheda del punto.
    const near = [[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]];
    if (map.getLayer('stations-dot') && map.queryRenderedFeatures(near, { layers: ['stations-dot'] }).length) return; // ha il suo fumetto
    if (map.__routePick) { map.__routePick.then((hit) => { if (!hit) open(e.lngLat.lat, e.lngLat.lng); }); return; }
    open(e.lngLat.lat, e.lngLat.lng);
  });

  function close() {
    seq++;
    P = null;
    marker?.remove(); marker = null;
    card.hidden = true;
  }

  // Se la scheda copre il punto toccato, la mappa si sposta quanto basta per lasciarlo in vista.
  function keepVisible(lat, lon) {
    const p = map.project([lon, lat]), r = card.getBoundingClientRect(), wide = window.innerWidth >= 700;
    const maxTop = window.innerHeight * (wide ? 1 : 0.42); // la scheda cresce fino al 58% quando arrivano i dati
    if (wide ? p.x < r.right + 40 : p.y > maxTop - 40) map.panBy(wide ? [p.x - (r.right + 100), 0] : [0, p.y - maxTop + 90], { duration: 350 });
  }

  async function open(lat, lon) {
    const my = ++seq;
    P = { lat, lon, ele: NaN, slope: NaN, aspect: NaN, terrain: 'loading', av: { status: 'loading' }, wx: { status: 'loading' } };
    if (!marker) { const el = document.createElement('div'); el.className = 'pt-pin'; marker = new maplibregl.Marker({ element: el }).setLngLat([lon, lat]).addTo(map); } else marker.setLngLat([lon, lat]);
    card.hidden = false;
    render();
    keepVisible(lat, lon);
    loadBulletin(my); // non aspetta il rilievo
    await loadTerrain(my);
    if (my === seq) loadWeather(my);
  }

  async function loadTerrain(my) {
    const { lat, lon } = P;
    try {
      const { data, coarse } = await runJob({ type: 'sample', z: TERRAIN_Z, pts: new Float64Array([lon, lat]) });
      if (my !== seq) return;
      const f = new Float32Array(data);
      Object.assign(P, { ele: f[0], slope: f[1], aspect: f[2], terrain: Number.isFinite(f[0]) ? 'ok' : 'none', coarse });
    } catch { if (my !== seq) return; P.terrain = 'none'; }
    render();
  }
  // Tornata la rete o riaperta l'app: si completa quello che mancava, e "Oggi" dev'essere oggi.
  async function refresh() {
    if (!P || document.hidden || !navigator.onLine) return;
    const my = seq, lacks = (x) => x.status === 'error' || x.stale;
    if (lacks(P.av) || (P.av.day && P.av.day !== romeDate(new Date(), day))) loadBulletin(my);
    const redo = P.terrain === 'none' || P.coarse;
    if (redo) await loadTerrain(my);
    if (my === seq && (lacks(P.wx) || (redo && P.wx.status === 'noele'))) loadWeather(my);
  }
  window.addEventListener('online', refresh);
  document.addEventListener('visibilitychange', refresh);

  async function loadBulletin(my) {
    const ask = ++avSeq; // vale solo l'ultima richiesta (Oggi/Domani toccati in fretta)
    P.av = { status: 'loading' };
    render();
    try {
      const r = await bulletinForPoint(P.lat, P.lon, { day: romeDate(new Date(), day) });
      if (my !== seq || ask !== avSeq) return;
      P.av = !r ? { status: 'none' } : !r.bulletin ? { status: 'empty', zone: r.zone, day: r.day } : { status: 'ok', ...r };
    } catch { if (my !== seq || ask !== avSeq) return; P.av = { status: 'error' }; }
    render();
  }
  async function loadWeather(my) {
    if (!Number.isFinite(P.ele)) { P.wx = { status: 'noele' }; render(); return; }
    try {
      const r = await weatherFor(P.lat, P.lon, P.ele);
      if (my !== seq) return;
      P.wx = { status: 'ok', ...r };
    } catch { if (my !== seq) return; P.wx = { status: 'error' }; }
    render();
  }

  const dms = (v, pos, neg) => `${Math.abs(v).toFixed(4).replace('.', ',')}° ${v >= 0 ? pos : neg}`;

  function bulletinHtml() {
    const a = P.av;
    const dayBtns = `<div class="chips" role="group" aria-label="Giorno">${[0, 1].map((n) => `<button type="button" class="chip" data-pday="${n}" aria-pressed="${n === day}">${n ? 'Domani' : 'Oggi'}</button>`).join('')}</div>`;
    let h = '<h3>Bollettino valanghe</h3>';
    if (a.status === 'loading') return h + '<p class="gita-sub">Cerco il bollettino della zona…</p>';
    if (a.status === 'none') return h + '<p class="gita-sub">Nessun bollettino EAWS qui.</p>';
    if (a.status === 'error') return h + `<p class="gita-sub">Bollettino non raggiungibile ora.</p>${dayBtns}`;
    if (a.status === 'empty') return h + `<p class="gita-sub">Bollettino di ${esc(a.zone?.name ? zoneLabel(a.zone.name) : a.zone.id)} non ancora pubblicato per ${day ? 'domani' : 'oggi'}.</p>${dayBtns}`;
    const b = a.bulletin;
    const badge = (r) => { const c = DANGER_COLORS[r.level] || ['#2a4a3a', '#fff']; return `<i class="av-lvl" style="background:${c[0]};color:${c[1]}">${r.level ?? '–'}${esc(r.sub || '')}</i>`; };
    const aspCode = Number.isFinite(P.aspect) ? ASPECT[Math.round(P.aspect / 45) % 8] : null;
    const applies = (p) => Number.isFinite(P.ele) && inElevation(p.elevation, P.ele) && (!p.aspectList.length || (aspCode && p.aspectList.includes(aspCode))) && P.slope >= 30 && isProblem(p);
    const rows = b.periods.map((p) => `${b.periods.length > 1 ? `<p class="gita-sub av-per">${esc(p.label)}</p>` : ''}${p.rows.map((r) => `<div class="av-row">${badge(r)}<span><b>${esc(r.label)}</b> ${esc(r.where)}</span></div>`).join('')}`).join('');
    h += `${dayBtns}<p class="gita-sub"><b>${esc(zoneLabel(b.zoneName || a.zone.name || a.zone.id))}</b> · ${esc(dayText(a.day))}${a.stale ? ' · copia salvata, non aggiornata' : ''}</p>`;
    h += rows;
    if (b.headline[0]) h += `<p class="gita-sub">${esc(b.headline[0])}</p>`;
    h += b.problems.length
      ? `<h4>Problemi valanghivi</h4><ul class="av-probs">${b.problems.map((p) => `<li class="${applies(p) ? 'pt-applies' : ''}"><b>${esc(p.label)}</b>${p.period ? ` (${esc(p.period)})` : ''}${applies(p) ? ' <em>vale su questo pendio</em>' : ''} <span>${esc(p.where)}${p.aspects ? ' · ' + esc(p.aspects) : ''}${p.size ? ' · valanghe ' + esc(p.size) : ''}</span></li>`).join('')}</ul>`
      : `<p class="gita-sub">${noProblemsText(b)}</p>`;
    return h + `<p class="gita-note">Fonte: ${esc(b.provider || 'servizio valanghe ufficiale')} via EAWS (CC BY 4.0). Il bollettino vale per tutta la zona, non per il singolo pendio.</p>`;
  }

  function weatherHtml() {
    const w = P.wx;
    const h = `<h3>Meteo${Number.isFinite(P.ele) ? ` a ${Math.round(P.ele)} m` : ''}</h3>`;
    if (w.status === 'loading') return h + '<p class="gita-sub">Scarico il meteo…</p>';
    if (w.status === 'noele') return h + '<p class="gita-sub">Senza la quota del punto (rilievo non raggiungibile) niente meteo.</p>';
    if (w.status === 'error') return h + '<p class="gita-sub">Meteo non raggiungibile ora.</p>';
    return h + weatherBody(w, P.ele, { lat: P.lat, lon: P.lon, ele: P.ele });
  }

  function render() {
    if (!P) return;
    const big = P.terrain === 'loading' ? '…' : P.terrain === 'ok' ? `${Math.round(P.ele)} m` : 'quota n.d.';
    const small = P.terrain === 'ok' && Number.isFinite(P.slope) ? `pendio ${Math.round(P.slope)}°${Number.isFinite(P.aspect) ? ' ' + ASPECT_IT[Math.round(P.aspect / 45) % 8] : ''} · ` : '';
    const y = body.scrollTop;
    body.innerHTML = `<div class="gita-head"><h2 class="pt-ele">${big}</h2>
      <button type="button" class="icon-btn" id="point-close" aria-label="Chiudi il punto"><svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      <p class="gita-sub">${small}${dms(P.lat, 'N', 'S')} ${dms(P.lon, 'E', 'O')}</p>
      ${P.coarse ? '<p class="gita-sub"><b>Rilievo poco preciso:</b> la rete non ha risposto e la pendenza può essere sottostimata.</p>' : ''}
      ${bulletinHtml()}${weatherHtml()}`;
    body.scrollTop = y;
    document.getElementById('point-close').addEventListener('click', close);
    body.querySelectorAll('[data-pday]').forEach((b) => b.addEventListener('click', () => { day = +b.dataset.pday; const my = seq; loadBulletin(my); }));
  }

  return { close, get state() { return P; } };
}
