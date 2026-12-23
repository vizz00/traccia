// Livello "Bollettino valanghe": colora le micro-zone EAWS con il grado di pericolo più alto
// del bollettino di oggi. Dati: gli stessi della gita (static.avalanche.report, regions.avalanches.org, CC BY 4.0).
import { DANGER, romeDate, bulletinUrl, providerCode, getJson, getJsonFresh, SERVICES } from './avalanche.js';

const REGIONS_BASE = 'https://regions.avalanches.org';
export const MIN_ZOOM = 6;

// Grado più alto per ogni zona del bollettino (se ce ne sono più d'uno vale il più recente).
export function zoneLevels(json) {
  const out = new Map();
  const list = [...(json?.bulletins || [])].sort((a, b) => String(a.publicationTime).localeCompare(String(b.publicationTime)));
  for (const b of list) {
    const levels = (b.dangerRatings || []).map((r) => DANGER[r.mainValue]?.level).filter((l) => l > 0);
    const max = levels.length ? Math.max(...levels) : 0;
    for (const r of b.regions || []) out.set(r.regionID, { level: max, time: b.publicationTime || null });
  }
  return out;
}

const validOn = (p, day) => (!p.start_date || p.start_date <= day) && (!p.end_date || p.end_date > day);

// Poligoni delle micro-zone con la proprietà "level" (0 = senza bollettino).
export function zoneFeatures(geo, levels, day, seen = new Set()) {
  const out = [];
  for (const f of geo?.features || []) {
    const p = f.properties || {};
    if (!f.geometry || !validOn(p, day) || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push({ type: 'Feature', properties: { id: p.id, level: levels.get(p.id)?.level || 0 }, geometry: f.geometry });
  }
  return out;
}

export const servicesIn = (b) => SERVICES.filter(([, w, s, e, n]) => b[0] <= e && b[2] >= w && b[1] <= n && b[3] >= s).map((x) => x[0]);

const REFRESH_MS = 30 * 60 * 1000; // i servizi aggiornano il bollettino anche in giornata

export function initAvalancheMap({ map, id = 'avalanche', onAge, toast }) {
  const services = new Map(); // servizio -> { geo, levels, at }
  const loading = new Set();
  let failed = false;
  let day = romeDate();

  function draw() {
    const seen = new Set();
    const features = [];
    let latest = null;
    for (const { geo, levels } of services.values()) {
      features.push(...zoneFeatures(geo, levels, day, seen));
      for (const v of levels.values()) if (v.time && (!latest || v.time > latest)) latest = v.time;
    }
    map.getSource(id)?.setData({ type: 'FeatureCollection', features });
    onAge?.(latest);
  }

  async function loadService(code) {
    const p = providerCode(code);
    const forDay = day;
    const geo = await getJson(`${REGIONS_BASE}/micro-regions/${p}_micro-regions.geojson.json`);
    const bull = (await getJsonFresh(bulletinUrl(forDay, p, ''))) ?? (await getJsonFresh(bulletinUrl(forDay, p)));
    if (forDay !== day) return; // nel frattempo è cambiato giorno
    services.set(code, { geo, levels: zoneLevels(bull), at: Date.now() });
    draw();
  }

  function update() {
    if (!map.getLayer(`${id}-fill`) || map.getLayoutProperty(`${id}-fill`, 'visibility') !== 'visible' || map.getZoom() < MIN_ZOOM) return;
    // Giorno nuovo: via i gradi di ieri, subito.
    if (romeDate() !== day) { day = romeDate(); services.clear(); loading.clear(); draw(); }
    const b = map.getBounds();
    for (const code of servicesIn([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()])) {
      const have = services.get(code);
      const key = `${day}|${code}`;
      if (loading.has(key) || (have && Date.now() - have.at < REFRESH_MS)) continue;
      loading.add(key);
      loadService(code).catch(() => {
        if (!failed && !have) { failed = true; toast?.('Bollettino valanghe non raggiungibile ora.'); setTimeout(() => { failed = false; }, 60000); }
      }).finally(() => loading.delete(key));
    }
  }
  map.on('moveend', update);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) update(); });
  setInterval(update, 5 * 60 * 1000);
  return { update };
}
