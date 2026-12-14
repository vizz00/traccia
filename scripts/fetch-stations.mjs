// Scarica le ultime misure delle stazioni italiane e le salva in data/stations-it.json,
// così l'app le legge dallo stesso sito (i server delle regioni non permettono la lettura dal browser).
// Piemonte: API Realtime di ARPA Piemonte (https://utility.arpa.piemonte.it/api_realtime/docs).
// Lo lancia GitHub Actions ogni 30 minuti (.github/workflows/stations.yml).
import { writeFile, mkdir } from 'node:fs/promises';

const PIE = 'https://utility.arpa.piemonte.it/api_realtime';

// "2026-12-14T12:30:00" (ora italiana, senza fuso) -> ISO UTC
export function romeToUtc(s) {
  if (!s) return null;
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) return new Date(s).toISOString();
  const naive = new Date(`${s}Z`);
  if (Number.isNaN(naive.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(naive);
  const g = (t) => +parts.find((p) => p.type === t).value;
  const asRome = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'));
  const offset = asRome - naive.getTime();
  return new Date(naive.getTime() - offset).toISOString();
}

const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(+v) ? null : +v);

// anagrafica + misure -> stazioni con l'ultimo valore presente di ogni grandezza
export function mergePiemonte(anag, rows) {
  const last = new Map();
  const sorted = [...rows].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  for (const r of sorted) {
    const k = r.station_code;
    const cur = last.get(k) || {};
    const keep = (name, v) => { if (v !== null) cur[name] = v; };
    keep('temp', num(r.air_temperature));
    keep('wind', num(r.wind));
    keep('gust', num(r.gust_of_wind));
    keep('dir', num(r.wind_direction));
    keep('snow', num(r.snow_height));
    cur.time = r.date;
    last.set(k, cur);
  }
  const out = [];
  for (const a of anag) {
    const m = last.get(a.station_code);
    if (!m || !Number.isFinite(a.lat) || !Number.isFinite(a.lng)) continue;
    out.push({ id: `PIE-${a.station_code}`, name: a.name, region: 'Piemonte', lat: a.lat, lon: a.lng, ele: num(a.quote), temp: m.temp ?? null, wind: m.wind ?? null, gust: m.gust ?? null, dir: m.dir ?? null, snow: m.snow ?? null, time: romeToUtc(m.time) });
  }
  return out;
}

async function getJson(url) {
  const r = await fetch(url, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

async function piemonte() {
  const iso = (d) => d.toISOString().slice(0, 16);
  const from = iso(new Date(Date.now() - 6 * 3600e3));
  const anag = await getJson(`${PIE}/pie_anag`);
  const rows = [];
  for (let page = 1; page <= 20; page++) {
    const j = await getJson(`${PIE}/data_pie?page_size=10000&page=${page}&date_from=${from}`);
    rows.push(...(j.data || []));
    if (!j.total_pages || page >= j.total_pages) break;
  }
  return mergePiemonte(anag, rows);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const stations = [];
  const errors = [];
  try { stations.push(...(await piemonte())); } catch (e) { errors.push(String(e.message || e)); }
  if (!stations.length) { console.error('Nessuna stazione:', errors.join('; ')); process.exit(1); }
  await mkdir('data', { recursive: true });
  await writeFile('data/stations-it.json', JSON.stringify({ updated: new Date().toISOString(), sources: [{ region: 'Piemonte', name: 'ARPA Piemonte', url: 'https://www.arpa.piemonte.it' }], stations }) + '\n');
  console.log(`${stations.length} stazioni`, errors.length ? `(errori: ${errors.join('; ')})` : '');
}
