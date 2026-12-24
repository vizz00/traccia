import test from 'node:test';
import assert from 'node:assert/strict';
import { timeline, crux, softHour, plan, locateOnTrack } from '../js/plan.js';
import { estimateHours } from '../js/track.js';

const d = Array.from({ length: 101 }, (_, i) => i * 20);
const ele = d.map((x) => 2000 + (x <= 1000 ? x * 0.4 : (2000 - x) * 0.4));

test('i tempi crescono e alla fine coincidono con il totale', () => {
  const tl = timeline(d, ele);
  assert.ok(tl.t.every((v, i) => i === 0 || v >= tl.t[i - 1]));
  assert.ok(Math.abs(tl.t[100] - estimateHours(2000, tl.up[100], tl.down[100])) < 1e-9);
});

test('il punto chiave è il tratto più ripido, o quello segnalato a parità', () => {
  const slope = d.map((x) => (x >= 400 && x <= 500 ? 38 : x >= 1200 && x <= 1300 ? 37 : 15));
  assert.equal(crux(d, slope).k, 20);
  const flag = d.map((x) => x >= 1200 && x <= 1300);
  const c = crux(d, slope, [{ on: flag, text: 'bollettino' }]);
  assert.ok(d[c.k] >= 1200 && d[c.k] <= 1300);
  assert.deepEqual(c.tags, ['bollettino']);
  assert.equal(crux(d, d.map(() => 20)), null);
});

const hours = Array.from({ length: 24 }, (_, h) => ({ h, temp: h < 8 ? -8 : h < 11 ? -2 : 0, cloud: 10 }));

test('i pendii a sud si scaldano col sole, quelli a nord no', () => {
  assert.equal(softHour(hours, 8, 2000, 2000, 180), 11);
  assert.equal(softHour(hours, 8, 2000, 2000, 0), null);
  // 1000 m più in basso fa più caldo: conta la temperatura dell'aria.
  assert.equal(softHour(hours, 8, 1000, 2000, 0), 8);
});

test('gli orari tengono conto del tramonto e dei pendii al sole', () => {
  const tl = timeline(d, ele);
  const day = { hours, sunrise: 8, sunset: 16.5 };
  const flat = plan({ t: tl.t, ele, slope: d.map(() => 10), aspect: d.map(() => 180) }, day, 2400);
  assert.equal(flat.warm, null);
  assert.ok(Math.abs(flat.latest - (15.5 - flat.total)) < 1e-9);
  assert.equal(flat.top, 50);
  const steep = plan({ t: tl.t, ele, slope: d.map((x) => (x > 1000 ? 35 : 10)), aspect: d.map(() => 180) }, day, 2400);
  assert.ok(steep.warm && steep.latest < flat.latest);
});

test('la posizione su andata e ritorno segue il verso di marcia', () => {
  const s = [];
  for (let i = 0; i <= 50; i++) s.push({ lat: 46 + i * 0.00018, lon: 7, d: i * 20 });
  for (let i = 49; i >= 0; i--) s.push({ lat: 46 + i * 0.00018, lon: 7, d: (100 - i) * 20 });
  const lat = 46 + 10 * 0.00018;
  assert.ok(Math.abs(locateOnTrack(s, lat, 7).d - 200) < 2);
  assert.ok(Math.abs(locateOnTrack(s, lat, 7, 1700).d - 1800) < 2);
  assert.ok(locateOnTrack(s, lat, 7.002).dist > 150);
});
