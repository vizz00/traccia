import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { summarizeBulletin, dangerAt, applyToTrack, candidateServices, zoneInGeojson, inElevation } from '../js/avalanche.js';

const json = JSON.parse(readFileSync(new URL('./fixtures/eaws-IT-23.it.json', import.meta.url)));
const b = summarizeBulletin(json, 'IT-23-AO-20');

test('il bollettino ha gradi per quota', () => {
  assert.ok(b);
  assert.equal(dangerAt(b, 2000), 3); // sotto 2400
  assert.equal(dangerAt(b, 2800), 4); // sopra 2400
});
test('problemi e traccia: pendio, esposizione e quota', () => {
  const ele = [2000, 2600, 2600, 2600];
  const slope = [40, 40, 25, 40];
  const aspect = [0, 0, 0, NaN];
  const r = applyToTrack(b, ele, slope, aspect, 30);
  assert.equal(r.hit[0].length, 1); // neve fresca su tutte le quote, neve ventata solo sopra 2400
  assert.equal(r.hit[1].length, 2);
  assert.equal(r.hit[2].length, 0); // pendio troppo dolce
  assert.equal(r.hit[3].length, 0); // esposizione ignota
  assert.deepEqual(r.grade, [3, 4, 4, 4]);
});
test('inElevation con limite del bosco', () => {
  assert.equal(inElevation({ lowerBound: 'treeline' }, 2100), true);
  assert.equal(inElevation({ upperBound: 'treeline' }, 2100), false);
});
test('servizi candidati per punto', () => {
  assert.ok(candidateServices(45.93, 7.7).includes('IT-23')); // Cervinia
  assert.ok(candidateServices(46.0, 7.75).includes('CH'));
});
test('zona da geojson', () => {
  const g = { features: [{ properties: { id: 'X-1' }, geometry: { type: 'Polygon', coordinates: [[[7, 45], [8, 45], [8, 46], [7, 46], [7, 45]]] } }] };
  assert.equal(zoneInGeojson(g, 45.5, 7.5), 'X-1');
  assert.equal(zoneInGeojson(g, 47, 7.5), null);
});

import { zoneLevels, zoneFeatures, servicesIn } from '../js/avalmap.js';
test('livello mappa: grado più alto per zona, poligoni validi oggi, servizi nel riquadro', () => {
  const lv = zoneLevels(json);
  assert.equal(lv.get('IT-23-AO-20').level, 4);
  const geo = { features: [
    { properties: { id: 'IT-23-AO-20' }, geometry: { type: 'Polygon', coordinates: [] } },
    { properties: { id: 'X', end_date: '2020-01-01' }, geometry: { type: 'Polygon', coordinates: [] } },
    { properties: { id: 'Y' }, geometry: { type: 'Polygon', coordinates: [] } },
  ] };
  const f = zoneFeatures(geo, lv, '2026-02-15');
  assert.deepEqual(f.map((x) => [x.properties.id, x.properties.level]), [['IT-23-AO-20', 4], ['Y', 0]]);
  assert.ok(servicesIn([7, 45.9, 7.5, 46.0]).includes('IT-23'));
});

import { summarizeBulletin as sumB, applyToTrack as applyB, noProblemsText } from '../js/avalanche.js';
test('"nessun problema" di SLF non è un problema; Météo-France non pubblica i problemi', () => {
  const mk = (b) => ({ bulletins: [{ regions: [{ regionID: 'Z' }], dangerRatings: [{ mainValue: 'low' }], ...b }] });
  const slf = sumB(mk({ avalancheProblems: [{ problemType: 'no_distinct_avalanche_problem', aspects: ['N'] }] }), 'Z');
  assert.equal(slf.problems[0].label, 'Nessun problema evidente');
  assert.equal(applyB(slf, [2500], [35], [0]).problems.length, 0);
  assert.deepEqual(applyB(slf, [2500], [35], [0]).hit, [[]]);
  assert.match(noProblemsText(slf), /Nessun problema/);
  const fr = sumB(mk({}), 'Z');
  assert.equal(fr.problemsPublished, false);
  assert.match(noProblemsText(fr), /non fornisce/);
});
