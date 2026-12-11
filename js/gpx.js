// Lettura dei file GPX (senza DOMParser, così gira anche nei test).
// Restituisce { name, points: [{lat, lon, ele, time}] }; ele e time possono essere null.

const attr = (s, n) => {
  const m = new RegExp(`\\b${n}\\s*=\\s*["']([^"']+)["']`, 'i').exec(s);
  return m ? parseFloat(m[1]) : NaN;
};
const tag = (s, n) => {
  const m = new RegExp(`<${n}[^>]*>\\s*(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?\\s*</${n}>`, 'i').exec(s);
  return m ? m[1].trim() : null;
};

function points(text, kind) {
  const re = new RegExp(`<${kind}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${kind}>)`, 'gi');
  const out = [];
  let m;
  while ((m = re.exec(text))) {
    const lat = attr(m[1], 'lat'), lon = attr(m[1], 'lon');
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const body = m[2] || '';
    const ele = parseFloat(tag(body, 'ele'));
    const t = Date.parse(tag(body, 'time') || '');
    out.push({ lat, lon, ele: Number.isFinite(ele) ? ele : null, time: Number.isFinite(t) ? t : null });
  }
  return out;
}

export function parseGPX(text) {
  if (!/<gpx\b/i.test(text)) throw new Error('Non sembra un file GPX.');
  let pts = points(text, 'trkpt');
  if (pts.length < 2) pts = points(text, 'rtept');
  if (pts.length < 2) throw new Error('Il GPX non contiene una traccia (servono almeno 2 punti).');
  const meta = tag(text.replace(/<trkpt[\s\S]*$/i, ''), 'name');
  const un = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  return { name: meta ? un(meta) : '', points: pts };
}

// Scrittura di un GPX: points = [{lat, lon, ele?}]
export function toGPX(name, points) {
  const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const pt = (p) => `<trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${Number.isFinite(p.ele) ? `<ele>${p.ele.toFixed(1)}</ele>` : ''}</trkpt>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Traccia" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${esc(name)}</name><trkseg>${points.map(pt).join('')}</trkseg></trk></gpx>\n`;
}
