import test from 'node:test';
import assert from 'node:assert/strict';
import { levelFor, parseWind, summarizeWind, leeScore, windLoaded, windUrl } from '../js/wind.js';

const mk = (n, speed, dir) => Array.from({ length: n }, () => ({ speed, dir }));

test('livello di pressione vicino alla quota', () => {
  assert.equal(levelFor(2900), 700);
  assert.equal(levelFor(2100), 800);
  assert.match(windUrl(45.9, 7.7, 700), /wind_direction_700hPa/);
});
test('parseWind scarta le ore future e i buchi', () => {
  const json = { hourly: { time: ['2026-12-11T08:00', '2026-12-11T09:00', '2026-12-11T20:00'], wind_speed_700hPa: [30, null, 50], wind_direction_700hPa: [270, 270, 270] } };
  const r = parseWind(json, 700, Date.parse('2026-12-11T12:00:00Z'));
  assert.deepEqual(r, [{ speed: 30, dir: 270 }]);
});
test('vento da ovest: i pendii a est sono sottovento', () => {
  const s = summarizeWind(mk(30, 50, 270)); // da ovest, 50 km/h
  assert.equal(s.from, 'O');
  assert.ok(leeScore(s.bins, 90) > 0.9); // pendio rivolto a est
  assert.equal(leeScore(s.bins, 270), 0); // pendio rivolto a ovest (sopravento)
});
test('vento debole: nessun accumulo', () => {
  const s = summarizeWind(mk(72, 12, 270));
  assert.equal(s.strongHours, 0);
  const r = windLoaded(s, [2500], [38], [90]);
  assert.deepEqual(r.on, [0]);
});
test('punti caricati: pendenza, quota ed esposizione', () => {
  const s = summarizeWind(mk(20, 60, 270));
  const r = windLoaded(s, [2500, 2500, 1500, 2500], [38, 20, 38, 38], [90, 90, 90, 270]);
  assert.deepEqual(r.on, [1, 0, 0, 0]);
});
