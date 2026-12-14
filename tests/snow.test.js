import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snowFraction, recolor, lonLatToTilePx, latestDate, sampleSnow, snowSummary, parseSnowUrl, snowTiles, shiftDay, gibsUrl, composite } from '../js/snow.js';

test('frazione dal colore', () => {
  assert.equal(snowFraction(240, 240, 130, 255), 10);
  assert.equal(snowFraction(240, 180, 140, 255), 50);
  assert.equal(snowFraction(125, 128, 128, 255), 90);
  assert.equal(snowFraction(240, 180, 140, 0), 0);
});
test('ricolora: trasparente senza neve, opaco con neve', () => {
  const o = recolor(new Uint8ClampedArray([0, 0, 0, 0, 240, 150, 140, 255]));
  assert.equal(o[3], 0);
  assert.ok(o[7] > 150);
});
test('tessera e pixel di Zermatt', () => {
  const t = lonLatToTilePx(7.75, 46.02, 8);
  assert.deepEqual([t.x, t.y], [133, 91]);
  assert.ok(t.px >= 0 && t.px < 256);
});
test('url protocollo e GIBS', () => {
  assert.deepEqual(parseSnowUrl('snow://2026-12-13/8/133/90'), { date: '2026-12-13', z: 8, x: 133, y: 90 });
  assert.equal(parseSnowUrl('boh'), null);
  assert.equal(snowTiles('2026-12-13'), 'snow://2026-12-13/{z}/{x}/{y}');
  assert.match(gibsUrl('2026-12-13', 8, 133, 90), /\/8\/90\/133\.png$/);
  assert.equal(shiftDay('2026-12-01', -1), '2026-11-30');
});
test('data più recente: salta i giorni senza tessere', async () => {
  const now = Date.parse('2026-12-14T10:00:00Z');
  const f = async (u) => ({ ok: !u.includes('/2026-12-14/') });
  assert.equal(await latestDate(f, now), '2026-12-13');
  assert.equal(await latestDate(async () => ({ ok: false }), now), null);
});
test('neve sulla traccia e riassunto', async () => {
  const pts = [{ lon: 7.75, lat: 46.02 }, { lon: 7.75, lat: 46.02 }, { lon: 7.75, lat: 46.02 }];
  const px = new Uint8ClampedArray(256 * 256 * 4);
  const f = await sampleSnow(pts, '2026-12-13', async () => px);
  assert.deepEqual(f, [0, 0, 0]);
  const f2 = await sampleSnow(pts, 'x', async () => { throw new Error('x'); });
  assert.ok(f2.every(Number.isNaN));
  const s = snowSummary([0, 0, 50, 90, 90], [0, 100, 200, 300, 400], [1500, 1700, 2000, 2200, 2400]);
  assert.equal(Math.round(s.pct * 100), 50);
  assert.equal(s.lowEle, 2000);
});
test('unione dei giorni: il più recente vince, i buchi si riempiono', () => {
  const a = new Uint8ClampedArray([240, 150, 130, 255, 0, 0, 0, 0]);
  const b = new Uint8ClampedArray([240, 210, 130, 255, 240, 180, 130, 255]);
  const o = composite([a, b]);
  assert.deepEqual([...o.slice(0, 4)], [240, 150, 130, 255]);
  assert.deepEqual([...o.slice(4, 8)], [240, 180, 130, 255]);
});
