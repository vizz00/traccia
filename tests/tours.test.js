import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { swissTours, myTours, searchTours, readCollection, inView } from '../js/tours.js';
import { haversine } from '../js/track.js';

const data = JSON.parse(readFileSync(new URL('../data/itinerari-ch.json', import.meta.url), 'utf8'));
const swiss = swissTours(data);

test('itinerari svizzeri: linee continue e dentro la zona', () => {
  assert.ok(swiss.length > 2500);
  for (const t of swiss) {
    const p = t.points();
    assert.ok(p.length >= 2, t.title);
    for (let i = 1; i < p.length; i++) assert.ok(haversine(p[i - 1].lat, p[i - 1].lon, p[i].lat, p[i].lon) < 3000, t.title);
    assert.ok(p[0].lat > 45.5 && p[0].lat < 48 && p[0].lon > 5.5 && p[0].lon < 11, t.title);
  }
});

test('ricerca: accenti, più parole, prima i nomi che cominciano così', () => {
  const r = searchTours(swiss, 'galehorn');
  assert.equal(r[0].title, 'Galehorn');
  const end = r[0].points().at(-1), start = r[0].points()[0];
  assert.ok([end, start].some((p) => haversine(p.lat, p.lon, 46.212, 7.985) < 4000)); // vicino al Sempione
  assert.ok(searchTours(swiss, 'tallihorn').length);
  assert.ok(searchTours(swiss, 'magehorn engeloch').length);
  assert.equal(searchTours(swiss, 'ga').length, 0);
});

const trk = (n, lat) => `<trk><name>${n}</name><trkseg><trkpt lat="${lat}" lon="8"><ele>0</ele></trkpt><trkpt lat="${lat + 0.01}" lon="8.01"/><trkpt lat="${lat + 0.02}" lon="8.03"/></trkseg></trk>`;
const gpx = `<?xml version="1.0"?><gpx version="1.1" creator="x"><metadata><name>Alpi</name></metadata>${trk('Col Serena &amp; co', 45.8)}${trk('Cima di Lemma', 46.05)}<rte><name>Via</name><rtept lat="46" lon="9"/><rtept lat="46.1" lon="9"/></rte></gpx>`;
async function* cut(s, n) { for (let i = 0; i < s.length; i += n) yield s.slice(i, i + n); }

test('raccolta: il file letto a pezzi dà le stesse tracce', async () => {
  const a = await readCollection(cut(gpx, 37)), b = await readCollection(cut(gpx, 1e6));
  assert.deepEqual(a, b);
  assert.deepEqual(a.map((r) => r.n), ['Col Serena & co', 'Cima di Lemma', 'Via']);
  const c = { routes: a };
  assert.equal(searchTours(myTours(c), 'lemma')[0].points().length, 3);
  assert.deepEqual(inView(c, [7.9, 45.7, 8.1, 45.9]).features.map((f) => f.properties.name), ['Col Serena & co']);
});

test('raccolta: un file che non è GPX si rifiuta', async () => {
  await assert.rejects(readCollection(cut('x'.repeat(500), 100)), /GPX/);
  await assert.rejects(readCollection(cut('ciao', 100)), /GPX/);
});
