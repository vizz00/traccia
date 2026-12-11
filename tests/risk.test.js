import test from 'node:test';
import assert from 'node:assert/strict';
import { riskAt, RISK_STRIDE } from '../js/risk.js';
import { classifyHazards } from '../js/hazards.js';
import { summarizeWind } from '../js/wind.js';

// Modello nel piano: x verso est, y verso nord (metri) attorno a (0,0), lon/lat con scala 1 m = 1/111320 gradi circa.
const LAT = 46, MX = 111320 * Math.cos((LAT * Math.PI) / 180), MY = 110574;
const model = (f) => (lon, lat) => f(lon * MX, (lat - LAT) * MY);
const run = (f, x = 0, y = 0) => riskAt(model(f), x / MX, LAT + y / MY);
const FIELD = { overH: 0, overDist: 1, concave: 2, ridgeOn: 3, ridgeAspect: 4, ridgeSlope: 5, crestH: 6, crestDist: 7, crestFace: 8, crestNear: 9 };

test('pendio uniforme a 20°: nessun pendio ripido sopra né conca', () => {
  const r = run((x, y) => 2500 + y * Math.tan(0.349));
  assert.equal(r[FIELD.overH], 0);
  assert.ok(r[FIELD.concave] < 0.5);
  assert.equal(r[FIELD.ridgeOn], 0);
});
test('canale: i due lati salgono, e sopra c\'è un pendio ripido', () => {
  // canale lungo y, lati a 35° verso est e ovest
  const r = run((x, y) => 2500 + Math.abs(x) * 0.7);
  assert.ok(r[FIELD.concave] >= 6);
  assert.ok(r[FIELD.overH] >= 15);
});
test('cresta a tenda: lato est più ripido, cornice a est', () => {
  const r = run((x, y) => 3000 - (x > 0 ? x * 0.9 : -x * 0.3));
  assert.equal(r[FIELD.ridgeOn], 1);
  assert.equal(r[FIELD.ridgeAspect], 90);
  assert.ok(r[FIELD.ridgeSlope] > 30);
});
test('cresta sopra: sotto la cresta, sul lato sottovento', () => {
  // si sale verso est fino a x=100 (35°), poi si scende ripidi
  const f = (x) => 2500 + (x < 100 ? x * 0.7 : 70 - (x - 100) * 0.9);
  const r = run((x) => f(x), 0, 0);
  assert.ok(r[FIELD.crestH] > 50);
  assert.equal(r[FIELD.crestFace], 270); // il pendio guarda a ovest, verso la traccia
  assert.ok(r[FIELD.crestNear] > 30);
});
test('classifica: cornice solo se sottovento quando il vento è forte', () => {
  const r = new Float32Array(RISK_STRIDE);
  r.set([0, NaN, 0, 1, 90, 40, NaN, NaN, NaN, NaN]);
  const west = summarizeWind(Array.from({ length: 20 }, () => ({ speed: 60, dir: 270 }))); // da ovest: lee = est (90)
  assert.equal(classifyHazards(r, [2500], [10], west).cornice[0], 1);
  const east = summarizeWind(Array.from({ length: 20 }, () => ({ speed: 60, dir: 90 })));
  assert.equal(classifyHazards(r, [2500], [10], east).cornice[0], 0);
  assert.equal(classifyHazards(r, [2500], [10], null).cornice[0], 1); // senza vento: possibili
  assert.equal(classifyHazards(r, [1500], [10], null).cornice[0], 0); // sotto 1800 m non conta
});

test('terreno trappola: soglie strette', () => {
  const mk = (overH, overDist, concave) => { const r = new Float32Array(RISK_STRIDE).fill(NaN); r.set([overH, overDist, concave, 0]); return r; };
  assert.equal(classifyHazards(mk(30, 100, 12), [2500], [20]).trap[0], 1); // canale vero
  assert.equal(classifyHazards(mk(30, 100, 7), [2500], [20]).trap[0], 0); // conca appena accennata
  assert.equal(classifyHazards(mk(30, 220, 12), [2500], [20]).trap[0], 0); // pendio ripido troppo lontano
  assert.equal(classifyHazards(mk(35, 60, 0), [2500], [10]).runout[0], 1); // piano ai piedi di un pendio ripido
  assert.equal(classifyHazards(mk(35, 60, 0), [2500], [18]).runout[0], 0); // troppo inclinato per essere un arrivo
});
