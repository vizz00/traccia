import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snowClass, recolor, recolorWet, lonLatToTilePx, latestDate, sampleSnow, snowSummary, parseSnowUrl, snowTiles, shiftDay, shUrl } from '../js/snow.js';

test('classi dal colore della legenda', () => {
  assert.equal(snowClass(0, 0, 0, 255), 0); // niente neve
  assert.equal(snowClass(128, 128, 128, 255), -1); // nuvola
  assert.equal(snowClass(102, 102, 220, 255), -2); // acqua
  assert.equal(snowClass(0, 0, 0, 0), -2); // nessun dato
  assert.equal(snowClass(245, 248, 250, 255), 100);
  const mid = snowClass(96, 128, 160, 255);
  assert.ok(mid > 40 && mid < 60);
});
test('ricolora: solo la neve resta visibile', () => {
  const o = recolor(new Uint8ClampedArray([0, 0, 0, 255, 128, 128, 128, 255, 245, 248, 250, 255]));
  assert.equal(o[3], 0);
  assert.equal(o[7], 0);
  assert.ok(o[11] > 200);
});
test('tessera e pixel', () => {
  const t = lonLatToTilePx(7.75, 46.02, 8);
  assert.deepEqual([t.x, t.y], [133, 91]);
  assert.ok(t.px >= 0 && t.px < 256);
});
test('url del servizio e del protocollo', () => {
  assert.deepEqual(parseSnowUrl('snow://fsc/2026-12-13/9/267/181'), { product: 'fsc', date: '2026-12-13', z: 9, x: 267, y: 181 });
  assert.equal(parseSnowUrl('snow://sws/2026-12-13/9/267/181').product, 'sws');
  assert.equal(parseSnowUrl('boh'), null);
  assert.equal(snowTiles('fsc', '2026-12-13'), 'snow://fsc/2026-12-13/{z}/{x}/{y}');
  const u = shUrl('fsc', '2026-12-08', '2026-12-13', 9, 267, 181);
  assert.match(u, /LAYER=1_FSCOG/);
  assert.match(u, /TILEROW=181&TILECOL=267/);
  assert.match(u, /TIME=2026-12-08\/2026-12-13$/);
  assert.equal(shiftDay('2026-12-01', -1), '2026-11-30');
});
test('data più recente: salta i giorni vuoti', async () => {
  const now = Date.parse('2026-12-14T10:00:00Z');
  const f = async (u) => (u.includes('TIME=2026-12-14/') || u.includes('TIME=2026-12-13/') ? 334 : 30000);
  assert.equal(await latestDate(f, now), '2026-12-12');
  assert.equal(await latestDate(async () => 334, now), null);
});
test('neve sulla traccia e riassunto', async () => {
  const pts = [{ lon: 7.75, lat: 46.02 }, { lon: 7.75, lat: 46.02 }];
  const black = new Uint8ClampedArray(256 * 256 * 4);
  for (let i = 3; i < black.length; i += 4) black[i] = 255;
  assert.deepEqual(await sampleSnow(pts, '2026-12-13', async () => black), [0, 0]);
  const f2 = await sampleSnow(pts, 'x', async () => { throw new Error('x'); });
  assert.ok(f2.every(Number.isNaN));
  // 0 nudo, 0 nudo, 60 neve, 90 neve, -1 nuvola
  const s = snowSummary([0, 0, 60, -1, 0], [0, 100, 200, 300, 400], [1500, 1700, 2000, 2200, 2400]);
  assert.equal(Math.round(s.pct * 100), 33);
  assert.equal(s.cloud, 100);
  assert.equal(s.lowEle, 2000);
});
test('neve bagnata: resta solo il magenta, l\'ombra radar leggera', () => {
  const o = recolorWet(new Uint8ClampedArray([255, 0, 255, 255, 80, 230, 190, 255, 38, 38, 38, 255, 0, 0, 0, 0]));
  assert.ok(o[3] > 200);
  assert.equal(o[7], 0);
  assert.ok(o[11] > 0 && o[11] < 100);
  assert.equal(o[15], 0);
});

import { seenShare, snowSummary as sumS } from '../js/snow.js';
test('quasi tutto nuvole: la parte vista è piccola', () => {
  assert.equal(seenShare(sumS([0, ...Array(100).fill(-1)], Array.from({ length: 101 }, (_, i) => i * 100), Array(101).fill(2000))), 0.01);
});
