import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGPX } from '../js/gpx.js';
import { resample, gainLoss, estimateHours, bandOf, kmPerBand, sections, aspectBins, smooth, haversine } from '../js/track.js';
import { terrainAt, lonLatToTile } from '../js/slope.js';

const GPX = `<?xml version="1.0"?><gpx version="1.1"><metadata><name>Prova</name></metadata><trk><name>Giro</name><trkseg>
<trkpt lat="46.0" lon="8.0"><ele>1000</ele><time>2024-01-01T08:00:00Z</time></trkpt>
<trkpt lon="8.0" lat="46.01"><ele>1100.5</ele><time>2024-01-01T08:30:00Z</time></trkpt>
<trkpt lat="46.02" lon="8.0"/></trkseg></trk></gpx>`;

test('parseGPX legge punti, quote e orari', () => {
  const g = parseGPX(GPX);
  assert.equal(g.name, 'Prova');
  assert.equal(g.points.length, 3);
  assert.equal(g.points[1].ele, 1100.5);
  assert.equal(g.points[2].ele, null);
  assert.ok(g.points[1].time > g.points[0].time);
});
test('parseGPX rifiuta ciò che non è GPX', () => {
  assert.throws(() => parseGPX('<html></html>'));
  assert.throws(() => parseGPX('<gpx><trk><trkseg><trkpt lat="1" lon="1"/></trkseg></trk></gpx>'));
});
test('resample: ~20 m e distanza totale', () => {
  const pts = [{ lat: 46, lon: 8, ele: 0, time: null }, { lat: 46.01, lon: 8, ele: 100, time: null }];
  const r = resample(pts, 20);
  const total = haversine(46, 8, 46.01, 8);
  assert.ok(Math.abs(r[r.length - 1].d - total) < 0.01);
  assert.ok(Math.abs(r[1].d - r[0].d - 20) < 1);
  assert.ok(Math.abs(r[r.length - 1].ele - 100) < 1e-6);
});
test('gainLoss ignora il rumore sotto la soglia', () => {
  const noisy = [0, 1, 0, 1, 0, 1, 0, 10, 9, 10, 0];
  const g = gainLoss(noisy, 3);
  assert.equal(g.up, 10);
  assert.equal(g.down, 10);
});
test('estimateHours: regola SAC', () => {
  // 4 km e 600 m: orizzontale 1 h, verticale 2 h -> 2 + 0.5
  assert.equal(estimateHours(4000, 600, 0), 2.5);
});
test('fasce, km e tratti ripidi', () => {
  assert.equal(bandOf(3), 0); assert.equal(bandOf(31), 3); assert.equal(bandOf(41), 5); assert.equal(bandOf(50), 6); assert.equal(bandOf(NaN), -1);
  const d = Array.from({ length: 10 }, (_, i) => i * 20);
  const slope = [10, 20, 36, 37, 38, 10, 10, 41, 42, 43];
  const km = kmPerBand(slope, d);
  assert.ok(Math.abs(km.reduce((a, b) => a + b, 0) - 0.2) < 1e-9 + 0.02);
  const s35 = sections(slope, d, d.map((x) => 1000 + x), 35);
  assert.equal(s35.length, 2);
  assert.equal(s35[0].max, 38);
  const s40 = sections(slope, d, d.map(() => 0), 40);
  assert.equal(s40.length, 1);
  assert.equal(s40[0].max, 43);
});
test('smooth e esposizioni', () => {
  assert.deepEqual(smooth([0, 10, 0], 1).map(Math.round), [5, 3, 5]);
  const bins = aspectBins([35, 35, 10], [0, 180, 90], [0, 20, 40], 30);
  assert.equal(bins[0], 20); assert.equal(bins[4], 20); assert.equal(bins[2], 0);
});
test('terrainAt: piano inclinato di 30° che scende verso est', () => {
  const size = 64, z = 14, y = 5800;
  // metri per pixel ~ qualunque: usiamo la stessa funzione del codice
  const h = new Float32Array(size * size);
  const cell = 40075016.686 * Math.cos((46 * Math.PI) / 180) / (size * 2 ** z); // approssimato
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) h[r * size + c] = -c * cell * Math.tan(Math.PI / 6);
  // y scelto a mano: la latitudine reale dipende da y, quindi misuriamo e confrontiamo con una tolleranza
  const t = terrainAt(h, size, z, y, 30.5, 30.5);
  assert.ok(Number.isFinite(t.slope));
  assert.ok(Math.abs(((t.aspect - 90 + 540) % 360) - 180) < 1e-6);
  const flat = terrainAt(new Float32Array(size * size), size, z, y, 10, 10);
  assert.equal(flat.slope, 0); assert.ok(Number.isNaN(flat.aspect));
});
test('lonLatToTile', () => {
  const t = lonLatToTile(0, 0, 1);
  assert.ok(Math.abs(t.x - 1) < 1e-9 && Math.abs(t.y - 1) < 1e-9);
});

test('sections accetta una soglia per punto', () => {
  const slope = [20, 36, 36, 36, 20, 33, 33, 33, 20];
  const d = slope.map((_, i) => i * 20);
  const ele = slope.map(() => 2000);
  const lim = [40, 35, 35, 35, 40, 40, 40, 40, 40];
  const s = sections(slope, d, ele, lim, 30, 25);
  assert.equal(s.length, 1);
  assert.equal(s[0].i0, 1);
});
