import test from 'node:test';
import assert from 'node:assert/strict';
import { romeToUtc, mergePiemonte } from '../scripts/fetch-stations.mjs';

test('ora italiana -> UTC (inverno e estate)', () => {
  assert.equal(romeToUtc('2026-12-14T12:30:00'), '2026-12-14T11:30:00.000Z');
  assert.equal(romeToUtc('2026-07-14T12:30:00'), '2026-07-14T10:30:00.000Z');
  assert.equal(romeToUtc('2026-12-14T12:30:00+01:00'), '2026-12-14T11:30:00.000Z');
  assert.equal(romeToUtc(null), null);
});
test('Piemonte: ultimo valore presente per grandezza, stazioni senza dati scartate', () => {
  const anag = [{ station_code: '004', name: 'Alpe', lat: 45.1, lng: 7.2, quote: 2100 }, { station_code: '005', name: 'Vuota', lat: 45, lng: 7, quote: 1 }, { station_code: '006', name: 'NoGeo', lat: null, lng: null }];
  const rows = [
    { station_code: '004', date: '2026-12-14T11:00:00', air_temperature: -2.6, snow_height: 40, wind: 5 },
    { station_code: '004', date: '2026-12-14T11:10:00', air_temperature: -2.8, snow_height: null, wind: null },
    { station_code: '006', date: '2026-12-14T11:10:00', air_temperature: 1 },
  ];
  const s = mergePiemonte(anag, rows);
  assert.equal(s.length, 1);
  assert.equal(s[0].temp, -2.8);
  assert.equal(s[0].snow, 40);
  assert.equal(s[0].wind, 5);
  assert.equal(s[0].time, '2026-12-14T10:10:00.000Z');
  assert.equal(s[0].ele, 2100);
});
