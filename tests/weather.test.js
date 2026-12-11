import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWeather, weatherBody, weatherUrl, weatherSummaryText } from '../js/weather.js';

// 5 giorni di dati orari: 3 passati, oggi e domani, a partire da 2026-12-08T00:00.
const time = [], temp = [], snow = [], zt = [], ws = [], wd = [], cc = [];
for (let d = 8; d <= 13; d++) for (let h = 0; h < 24; h++) {
  time.push(`2026-12-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00`);
  temp.push(-5 + h / 4); snow.push(d === 10 ? 0.5 : d === 11 ? 0.25 : 0); zt.push(2000 + h * 20); ws.push(30); wd.push(300); cc.push(10);
}
const json = { hourly: { time, temperature_2m: temp, cloud_cover: cc, snowfall: snow, freezing_level_height: zt, wind_speed_700hPa: ws, wind_direction_700hPa: wd } };

test('meteo: neve fresca, zero termico, vento', () => {
  const s = parseWeather(json, 700, '2026-12-11T12:00');
  assert.equal(s.snow24, 8.75);
  assert.equal(s.snow72, 15.25);
  assert.equal(s.next24, 2.75);
  assert.equal(s.now.zt, 2000 + 12 * 20);
  assert.equal(s.rows.length, 5);
  assert.deepEqual(s.ztRange, [2000 + 6 * 20, 2000 + 18 * 20]);
  assert.equal(s.days.length, 3);
  assert.equal(s.days[0].date, '2026-12-11');
  assert.equal(s.days[0].snow, 6);
  assert.equal(s.days[1].snow, 0);
  assert.equal(s.days[2].wind, 30);
  assert.equal(s.days[0].cloud, 10);
});
test('meteo: testo e url', () => {
  const s = parseWeather(json, 700, '2026-12-11T12:00');
  const w = { summary: s, stale: false };
  assert.match(weatherSummaryText(w), /neve 24 h 8,8 cm/);
  assert.match(weatherBody(w, 2900), /wx-days/);
  assert.match(weatherBody(w, 2900), /Ven 11/);
  assert.match(weatherUrl(45.9, 7.7, 2900, 700), /elevation=2900/);
  assert.equal(parseWeather({ hourly: { time: [] } }, 700), null);
});

test('link a Polvere con il punto', async () => {
  const { polverePointHash } = await import('../js/weather.js');
  assert.equal(polverePointHash({ lat: 45.98, lon: 7.7343, ele: 2475.4, name: 'Cervinia' }), '#/posto/punto?lat=45.9800&lon=7.7343&quota=2475&nome=Cervinia');
  assert.equal(polverePointHash(null), '');
});
