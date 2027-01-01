import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeReader, indexRoutes, searchRoutes } from '../js/archive-core.js';

// Dati inventati.
const pt = (kind, lat, lon) => `<${kind} lat="${lat}" lon="${lon}"><ele>${Math.round((lat - 45) * 3000)}</ele></${kind}>`;
const gpx = `<?xml version="1.0"?><gpx><metadata/>
<rte><name>Cima Prova (Paesé)</name><cmt>nota</cmt>${pt('rtept', 46.1, 8.1)}${pt('rtept', 46.11, 8.11)}${pt('rtept', 46.12, 8.1)}</rte>
<rte><name>Troppo corta</name>${pt('rtept', 46, 8)}</rte>
<trk><name>123 - Cima Lontana</name><trkseg>${pt('trkpt', 46.9, 9.9)}${pt('trkpt', 46.91, 9.9)}</trkseg></trk>
</gpx>`;

const read = (size) => {
  const out = [];
  const push = routeReader((r) => out.push(r));
  for (let i = 0; i < gpx.length; i += size) push(gpx.slice(i, i + size));
  return out;
};

test('archivio: stessi itinerari comunque sia spezzato il file', () => {
  const whole = read(gpx.length);
  assert.deepEqual(whole.map((r) => r[0]), ['Cima Prova (Paesé)', 'Cima Lontana']);
  for (const size of [1, 7, 50]) assert.deepEqual(read(size), whole);
});

test('archivio: la ricerca ignora accenti e mette prima i vicini', () => {
  const index = indexRoutes(read(1000));
  assert.deepEqual(searchRoutes(index, 'paese prova', [8, 46]).map((r) => r.id), [0]);
  assert.deepEqual(searchRoutes(index, 'cima', [9.9, 46.9]).map((r) => r.id), [1, 0]);
  assert.deepEqual(searchRoutes(index, '  ', [8, 46]), []);
  assert.deepEqual(index[0].line[0], [8.1, 46.1]);
});
