import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planZone, tileRange } from '../js/offline.js';

const ZERMATT = [7.70, 45.95, 7.80, 46.02]; // ~8 x 8 km, a cavallo del confine CH/IT

test('tileRange copre il rettangolo', () => {
  const r = tileRange(ZERMATT, 14);
  assert.ok(r.x1 >= r.x0 && r.y1 >= r.y0);
});

test('piano: mappa svizzera + OSM in Italia + rilievo, stima ragionevole', () => {
  const p = planZone({ bbox: ZERMATT, maxZ: 16, baseId: 'mappa', osmTiles: 'https://t/{z}/{x}/{y}.pbf' });
  const urls = p.items.filter((i) => i.url).map((i) => i.url);
  assert.ok(urls.some((u) => u.includes('pixelkarte-farbe/') && u.includes('/16/')));
  assert.ok(urls.some((u) => u.startsWith('https://t/')), 'OSM fuori dalla Svizzera');
  assert.ok(p.items.some((i) => i.dem && i.dem[0] === 14));
  assert.ok(!p.tooBig);
  assert.ok(p.bytes > 5e6 && p.bytes < 300e6, `stima ${p.bytes}`);
});

test('piano: zona tutta in Svizzera non scarica OSM', () => {
  const p = planZone({ bbox: [8.0, 46.5, 8.05, 46.53], maxZ: 15, baseId: 'mappa', osmTiles: 'https://t/{z}/{x}/{y}.pbf' });
  assert.ok(!p.items.some((i) => i.url?.startsWith('https://t/') && /\/1[2-4]\//.test(i.url)));
});

test('piano: zona troppo grande', () => {
  assert.ok(planZone({ bbox: [6, 45.5, 9, 47], maxZ: 17, baseId: 'mappa' }).tooBig);
});
