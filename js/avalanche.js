// Bollettino valanghe ufficiale (EAWS) per la zona di una gita.
// Codice derivato da Polvere (js/avalanche.js). Fonte aperta CC BY 4.0, per AINEVA, SLF e gli altri servizi:
//   https://static.avalanche.report/eaws_bulletins/eaws_bulletins/<giorno>/<giorno>-<regione>.it.json
//   https://regions.avalanches.org/micro-regions/<regione>_micro-regions.geojson.json
// Si leggono solo i valori ufficiali: grado, quota limite, problemi valanghivi. Nessuna interpretazione.

const BULLETIN_BASE = 'https://static.avalanche.report/eaws_bulletins/eaws_bulletins';
const REGIONS_BASE = 'https://regions.avalanches.org';
const ZONE_CACHE_KEY = 'traccia.avalanche-zones.v1';
const BULLETIN_CACHE_KEY = 'traccia.avalanche.v1';

// Scala europea a 5 gradi, nomi ufficiali italiani.
export const DANGER = {
  low: { level: 1, label: 'Debole' },
  moderate: { level: 2, label: 'Moderato' },
  considerable: { level: 3, label: 'Marcato' },
  high: { level: 4, label: 'Forte' },
  very_high: { level: 5, label: 'Molto forte' },
  no_snow: { level: 0, label: 'Senza neve' },
  no_rating: { level: null, label: 'Non valutato' },
};

// Tipi di problema valanghivo EAWS, nomi ufficiali italiani.
export const PROBLEMS = {
  new_snow: 'Neve fresca',
  wind_slab: 'Neve ventata',
  persistent_weak_layers: 'Strati deboli persistenti',
  wet_snow: 'Neve bagnata',
  gliding_snow: 'Valanghe di slittamento',
  cornices: 'Cornici',
  no_distinct_problem: 'Nessun problema evidente',
  no_distinct_avalanche_problem: 'Nessun problema evidente', // stesso significato, nome usato da SLF
  favourable_situation: 'Situazione favorevole',
};

// Voci che non sono un problema: non si applicano ai pendii della traccia.
const NOT_A_PROBLEM = new Set(['no_distinct_problem', 'no_distinct_avalanche_problem', 'favourable_situation']);
export const isProblem = (p) => !NOT_A_PROBLEM.has(p.type);

const PERIODS = { all_day: 'Tutto il giorno', earlier: 'Mattino', later: 'Pomeriggio' };
const ASPECT_ORDER = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const ASPECT_IT = { N: 'N', NE: 'NE', E: 'E', SE: 'SE', S: 'S', SW: 'SO', W: 'O', NW: 'NO' };

// ---------- date ----------

// Giorno del calendario in Italia (YYYY-MM-DD): i bollettini sono archiviati per giorno di validità.
export function romeDate(date = new Date(), addDays = 0) {
  const d = new Date(date.getTime() + addDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

// "2026-12-23" -> "mer 23 dic"
export function dayText(day) {
  return new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
}

export function bulletinUrl(day, region, lang = 'it') {
  return `${BULLETIN_BASE}/${day}/${day}-${region}${lang ? `.${lang}` : ''}.json`;
}

// Codici dei servizi EAWS quando differiscono da quello della regione salvata nel posto.
const PROVIDER_ALIAS = { DE: 'DE-BY' };
export const providerCode = (region) => PROVIDER_ALIAS[region] || region;
// ---------- lettura del bollettino ----------

// Il bollettino che copre la micro-zona; se ce ne sono più di uno (es. aggiornamento SLF del mattino)
// vale quello pubblicato per ultimo.
export function findBulletin(json, zoneId) {
  const list = (json?.bulletins || []).filter((b) => (b.regions || []).some((r) => r.regionID === zoneId));
  list.sort((a, b) => String(b.publicationTime).localeCompare(String(a.publicationTime)));
  return list[0] || null;
}

function boundText(v) {
  if (v == null || v === '') return null;
  if (v === 'treeline') return 'limite del bosco';
  const n = Number(v);
  return Number.isFinite(n) ? `${n} m` : String(v);
}

// "sopra 2400 m", "sotto il limite del bosco", "tra 1800 e 2400 m", "tutte le quote"
export function elevationText(elev) {
  const lo = boundText(elev?.lowerBound);
  const up = boundText(elev?.upperBound);
  if (lo && up) return `tra ${lo.replace(/ m$/, '')} e ${up}`;
  if (lo) return lo === 'limite del bosco' ? 'sopra il limite del bosco' : `sopra ${lo}`;
  if (up) return up === 'limite del bosco' ? 'sotto il limite del bosco' : `sotto ${up}`;
  return 'tutte le quote';
}

// Quota numerica usata solo per ordinare le righe dall'alto al basso.
function sortKey(elev) {
  const n = (v) => (v === 'treeline' ? 2000 : Number(v));
  if (elev?.lowerBound != null) return n(elev.lowerBound) + 1;
  if (elev?.upperBound != null) return n(elev.upperBound) - 1;
  return 0;
}

// Testi dei previsori: i tag HTML (SLF) diventano interruzioni, i doppi spazi separano i paragrafi.
export function cleanText(v) {
  if (typeof v !== 'string') return [];
  return v
    .replace(/<[^>]*>/g, '  ')
    .replace(/&nbsp;/g, ' ')
    .split(/\s{2,}|\n+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

const SMALL = new Set(['e', 'di', 'del', 'della', 'dello', 'dei', 'delle', 'da', 'a', 'in', 'la', 'le', 'il', 'al', 'ai']);
// "D - CERVINIA E ALTA VALPELLINE" -> "Cervinia e Alta Valpelline"
export function zoneLabel(name) {
  const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
  return String(name || '')
    .replace(/^[A-Z]\s+-\s+/, '')
    .toLowerCase()
    .split(/\s+/)
    .map((w, i) =>
      w
        .split(/([-'’])/)
        .map((part, j) => ((i > 0 && j === 0 && SMALL.has(part)) || (j === 0 && part.length === 1 && /['’]/.test(w[1] || '')) ? part : /^[-'’]$/.test(part) ? part : cap(part)))
        .join(''),
    )
    .join(' ');
}

const TENDENCY = { decreasing: 'in diminuzione', steady: 'stabile', increasing: 'in aumento' };
const FREQUENCY = { nearly_none: 'pochissimi', few: 'pochi', some: 'alcuni', many: 'molti' };
const STABILITY = { good: 'buona', fair: 'discreta', poor: 'scarsa', very_poor: 'molto scarsa' };
const SIZE = { 1: 'piccole', 2: 'medie', 3: 'grandi', 4: 'molto grandi', 5: 'estreme' };

const SUBDIVISION = { plus: '+', minus: '−', neutral: '=' };

function ratingRow(r) {
  const d = DANGER[r.mainValue] || { level: null, label: r.mainValue || 'n.d.' };
  const sub = SUBDIVISION[r.customData?.CH?.subdivision] || '';
  return { key: r.mainValue, level: d.level, label: d.label, sub, where: elevationText(r.elevation), elev: r.elevation || null, sort: sortKey(r.elevation) };
}

function aspectsText(list) {
  if (!list?.length) return '';
  if (list.length >= 8) return 'tutte le esposizioni';
  return ASPECT_ORDER.filter((a) => list.includes(a)).map((a) => ASPECT_IT[a]).join(' ');
}

// Riassunto per la micro-zona: solo i campi ufficiali, pronti da mostrare.
export function summarizeBulletin(json, zoneId) {
  const b = findBulletin(json, zoneId);
  if (!b) return null;
  const ratings = b.dangerRatings || [];
  const hasSplit = ratings.some((r) => r.validTimePeriod === 'earlier' || r.validTimePeriod === 'later');
  const periodIds = hasSplit ? ['earlier', 'later'] : ['all_day'];
  const periods = periodIds
    .map((p) => ({
      id: p,
      label: PERIODS[p],
      rows: ratings
        .filter((r) => (r.validTimePeriod || 'all_day') === p || (hasSplit && (r.validTimePeriod || 'all_day') === 'all_day'))
        .map(ratingRow)
        .sort((x, y) => y.sort - x.sort),
    }))
    .filter((p) => p.rows.length);
  const levels = periods.flatMap((p) => p.rows.map((r) => r.level)).filter((l) => l != null);
  const zone = b.regions.find((r) => r.regionID === zoneId);
  return {
    zoneId,
    zoneName: zone?.name && zone.name !== zoneId ? zone.name : null,
    day: b.customData?.ALBINA?.mainDate || null,
    bulletinId: b.bulletinID,
    publicationTime: b.publicationTime || null,
    validFrom: b.validTime?.startTime || null,
    validTo: b.validTime?.endTime || null,
    unscheduled: !!b.unscheduled,
    provider: b.source?.provider?.name || null,
    providerUrl: b.source?.provider?.website || null,
    max: levels.length ? Math.max(...levels) : null,
    periods,
    // Testi del previsore (quando il servizio li pubblica: AINEVA e SLF)
    headline: cleanText(b.avalancheActivity?.highlights),
    activity: cleanText(b.avalancheActivity?.comment),
    snowpack: cleanText(b.snowpackStructure?.comment),
    weather: cleanText(b.weatherForecast?.comment),
    tendency: (b.tendency || [])[0]
      ? {
          type: b.tendency[0].tendencyType || null,
          label: TENDENCY[b.tendency[0].tendencyType] || null,
          text: cleanText(b.tendency[0].highlights || b.tendency[0].comment),
          day: b.tendency[0].validTime?.startTime ? romeDate(new Date(b.tendency[0].validTime.startTime), 0) : null,
        }
      : null,
    zones: (b.regions || []).map((r) => (/^IT-\d+-[A-Z]{2}-\d+$/.test(r.name) ? '' : zoneLabel(r.name))).filter(Boolean).sort((x, y) => x.localeCompare(y, 'it')),
    // Météo-France non pubblica i problemi in questo formato: è diverso da "nessun problema".
    problemsPublished: (json.bulletins || []).some((x) => x.avalancheProblems?.length),
    problems: (b.avalancheProblems || []).map((p) => ({
      size: SIZE[p.avalancheSize] || null,
      sizeN: p.avalancheSize || null,
      frequency: FREQUENCY[p.frequency] || null,
      stability: STABILITY[p.snowpackStability] || null,
      note: cleanText(p.comment),
      type: p.problemType,
      label: PROBLEMS[p.problemType] || p.problemType,
      where: elevationText(p.elevation),
      aspects: aspectsText(p.aspects),
      aspectList: p.aspects || [],
      elevation: p.elevation || null,
      period: p.validTimePeriod && p.validTimePeriod !== 'all_day' ? PERIODS[p.validTimePeriod] : null,
    })),
  };
}
// ---------- micro-zona da coordinate ----------

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inPolygon(x, y, rings) {
  return inRing(x, y, rings[0]) && !rings.slice(1).some((h) => inRing(x, y, h));
}

// Le micro-zone cambiano nel tempo: il file contiene anche quelle vecchie con start_date/end_date.
function validOn(props, day) {
  return (!props.start_date || props.start_date <= day) && (!props.end_date || props.end_date > day);
}

export function zoneInGeojson(geojson, lat, lon, day = romeDate()) {
  for (const f of geojson?.features || []) {
    if (!f.geometry || !validOn(f.properties || {}, day)) continue;
    const g = f.geometry;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    if (polys.some((p) => inPolygon(lon, lat, p))) return f.properties.id;
  }
  return null;
}

// Con poco segnale una richiesta può restare appesa: oltre 20 secondi si rinuncia
// (e si usa l'ultima copia salvata del bollettino).
function fetchTimeout(url, opts = {}, ms = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, { ...opts, signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

const memo = new Map();
export async function getJson(url) {
  if (!memo.has(url)) {
    memo.set(
      url,
      fetchTimeout(url).then((r) => {
        if (r.status === 404) return null;
        if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
        return r.json();
      }),
    );
  }
  try {
    return await memo.get(url);
  } catch (err) {
    memo.delete(url);
    throw err;
  }
}

function readStore(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}
function writeStore(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignorato */
  }
}


// ---------- zona di una gita ----------

// Dove cercare: riquadri approssimativi dei servizi EAWS (ovest, sud, est, nord).
// Servono solo a scegliere quali file di micro-zone scaricare; la zona vera la decide il poligono.
export const SERVICES = [
  ['IT-23', 6.8, 45.4, 7.96, 46.0],
  ['IT-21', 6.6, 44.0, 9.3, 46.5],
  ['IT-25', 8.4, 45.4, 10.8, 46.7],
  ['IT-32-BZ', 10.3, 46.2, 12.5, 47.1],
  ['IT-32-TN', 10.4, 45.65, 11.95, 46.6],
  ['IT-34', 11.5, 45.6, 13.1, 46.75],
  ['IT-36', 12.3, 45.5, 13.95, 46.7],
  ['CH', 5.9, 45.8, 10.6, 47.85],
  ['FR', 5.5, 42.4, 7.8, 46.5],
  ['AT-07', 10.1, 46.7, 12.3, 47.7],
  ['AT-08', 9.5, 46.8, 10.3, 47.6],
  ['DE-BY', 10.0, 47.3, 13.9, 47.8],
  ['SI', 13.3, 45.4, 14.6, 46.9],
];
export function candidateServices(lat, lon) {
  return SERVICES.filter(([, w, s, e, n]) => lon >= w && lon <= e && lat >= s && lat <= n).map((x) => x[0]);
}

// Servizio e micro-zona che contengono il punto: { region, id, name } oppure null.
export async function zoneForPoint(lat, lon, day = romeDate()) {
  const cacheKey = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cache = readStore(ZONE_CACHE_KEY) || {};
  if (cache[cacheKey]) return cache[cacheKey];
  let failed = false;
  for (const region of candidateServices(lat, lon)) {
    let geo = null;
    try {
      geo = await getJson(`${REGIONS_BASE}/micro-regions/${providerCode(region)}_micro-regions.geojson.json`);
    } catch (err) {
      failed = true;
      continue;
    }
    const id = geo ? zoneInGeojson(geo, lat, lon, day) : null;
    if (!id) continue;
    let name = null;
    try {
      name = (await getJson(`${REGIONS_BASE}/micro-regions_names/it.json`))?.[id] || null;
    } catch { /* il nome è facoltativo */ }
    const zone = { region, id, name };
    writeStore(ZONE_CACHE_KEY, { ...cache, [cacheKey]: zone });
    return zone;
  }
  if (failed) throw new Error('Zone non raggiungibili');
  return null;
}

// Bollettino del giorno per una zona. Se la rete manca si usa l'ultima copia salvata (stale: true).
// Ritorna { zone, day, bulletin, stale } oppure null se non c'è una zona.
export async function bulletinForPoint(lat, lon, { day = romeDate() } = {}) {
  const zone = await zoneForPoint(lat, lon, day);
  if (!zone) return null;
  const key = `${zone.id}|${day}`;
  const store = readStore(BULLETIN_CACHE_KEY) || {};
  try {
    const code = providerCode(zone.region);
    const json = (await getJsonFresh(bulletinUrl(day, code))) ?? (await getJsonFresh(bulletinUrl(day, code, '')));
    const bulletin = json ? summarizeBulletin(json, zone.id) : null;
    if (bulletin) {
      // si tengono solo gli ultimi 6 bollettini
      const keep = Object.entries(store).slice(-5);
      writeStore(BULLETIN_CACHE_KEY, { ...Object.fromEntries(keep), [key]: { bulletin, savedAt: Date.now() } });
    }
    return { zone, day, bulletin, stale: false };
  } catch (err) {
    const old = store[key];
    if (old) return { zone, day, bulletin: old.bulletin, stale: true, savedAt: old.savedAt };
    throw err;
  }
}

export async function getJsonFresh(url) {
  const r = await fetchTimeout(url, { cache: 'no-cache' });
  if (r.status === 404 || r.status === 403) return null; // nessun bollettino per quel giorno
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return r.json();
}

// Frase da mostrare quando l'elenco dei problemi è vuoto.
export const noProblemsText = (bulletin) => (bulletin.problemsPublished === false
  ? 'Questo servizio non fornisce qui i problemi valanghivi: leggili nel bollettino completo.'
  : 'Nessun problema valanghivo segnalato.');

// ---------- il bollettino applicato alla traccia ----------

export const DANGER_COLORS = { 1: ['#ccff66', '#10200f'], 2: ['#ffff00', '#10200f'], 3: ['#ff9900', '#10200f'], 4: ['#ff0000', '#fff'], 5: ['#1a1a1a', '#fff'] };

// Quota del limite del bosco: il bollettino non dà un numero, si stima 2000 m.
const TREELINE = 2000;
const bound = (v) => (v === 'treeline' ? TREELINE : Number(v));
export function inElevation(elev, m) {
  if (!elev || !Number.isFinite(m)) return !elev;
  if (elev.lowerBound != null && m < bound(elev.lowerBound)) return false;
  if (elev.upperBound != null && m >= bound(elev.upperBound)) return false;
  return true;
}

// Grado di pericolo (1-5) a una certa quota: il più alto tra le righe che la coprono.
// Con la divisione mattino/pomeriggio vale il peggiore.
export function dangerAt(bulletin, m) {
  let best = null;
  for (const p of bulletin?.periods || []) for (const r of p.rows) {
    if (r.level == null) continue;
    if (inElevation(r.elev, m) && (best == null || r.level > best)) best = r.level;
  }
  return best;
}
// Per ogni punto della traccia: grado di pericolo e problemi attivi (pendio >= minSlope, esposizione e quota in elenco).
// ele/slope/aspect: array paralleli (aspect in gradi, 0 = nord). Ritorna { grade[], problems[][] (indici) }.
export function applyToTrack(bulletin, ele, slope, aspect, minSlope = 30) {
  const grade = ele.map((m) => dangerAt(bulletin, m));
  const probs = (bulletin?.problems || []).filter(isProblem);
  const hit = ele.map((m, i) => {
    const out = [];
    if (!(slope[i] >= minSlope) || !Number.isFinite(aspect[i])) return out;
    const a = ASPECT_ORDER[Math.round(aspect[i] / 45) % 8];
    probs.forEach((p, k) => {
      if ((!p.aspectList.length || p.aspectList.includes(a)) && inElevation(p.elevation, m)) out.push(k);
    });
    return out;
  });
  return { grade, hit, problems: probs };
}
