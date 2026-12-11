import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellsFor, cellBounds, insideBox, query, toGeoJSON } from '../js/skiroutes.js';
import { toGPX, parseGPX } from '../js/gpx.js';
import { CH_BOUNDS } from '../js/layers.js';

test('celle: contengono il punto e il bordo è coerente', () => {
  const cells = cellsFor([7.6, 45.9, 7.8, 46.0]);
  assert.ok(cells.length >= 1);
  assert.ok(cells.some((c) => { const b = cellBounds(c); return b[0] <= 7.6 && b[2] >= 7.6 && b[1] <= 45.9 && b[3] >= 45.9; }));
});

test('celle dentro la Svizzera si saltano', () => {
  assert.equal(insideBox([7.0, 46.0, 8.0, 46.5], CH_BOUNDS), true);
  assert.equal(insideBox([4.0, 44.0, 6.5, 45.0], CH_BOUNDS), false);
});

test('query Overpass con bbox s,w,n,e', () => {
  const q = query([6, 44, 7, 45]);
  assert.match(q, /\(44\.0000,6\.0000,45\.0000,7\.0000\)/);
  assert.match(q, /piste:type"="skitour/);
});

test('Overpass -> GeoJSON: vie e relazioni', () => {
  const gj = toGeoJSON([
    { type: 'way', tags: { name: 'A' }, geometry: [{ lat: 45, lon: 6 }, { lat: 45.1, lon: 6.1 }] },
    { type: 'relation', tags: { ref: 'R', 'piste:difficulty': 'hard' }, members: [{ type: 'way', geometry: [{ lat: 1, lon: 1 }, { lat: 2, lon: 2 }] }, { type: 'node' }] },
    { type: 'way', geometry: [{ lat: 1, lon: 1 }] },
  ]);
  assert.equal(gj.features.length, 2);
  assert.equal(gj.features[1].properties.difficulty, 'hard');
});

test('GPX scritto si rilegge uguale', () => {
  const pts = [{ lat: 46.1, lon: 7.2, ele: 2100.4 }, { lat: 46.2, lon: 7.3 }];
  const r = parseGPX(toGPX('Prova <1>', pts));
  assert.equal(r.points.length, 2);
  assert.equal(r.points[0].ele, 2100.4);
  assert.equal(r.points[1].ele, null);
  assert.equal(r.name, 'Prova <1>');
});
