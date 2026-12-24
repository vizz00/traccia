import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeTrack, decodeTrack, simplify, shareHash, parseShare } from '../js/share.js';

const pts = Array.from({ length: 800 }, (_, i) => ({ lat: 45.9 + i * 0.0001, lon: 7.6 + Math.sin(i / 30) * 0.003, ele: 2000 + Math.sin(i / 100) * 400 }));

test('andata e ritorno del codice, con e senza quote', () => {
  const back = decodeTrack(encodeTrack(pts));
  assert.equal(back.length, pts.length);
  assert.ok(Math.abs(back[500].lat - pts[500].lat) < 1e-5);
  assert.ok(Math.abs(back[500].ele - pts[500].ele) <= 0.5);
  assert.equal(decodeTrack(encodeTrack(pts.map((p) => ({ ...p, ele: null }))))[3].ele, null);
});

test('la semplificazione accorcia ma tiene la cima', () => {
  const s = simplify(pts, 8);
  assert.ok(s.length < pts.length / 2);
  assert.ok(Math.max(...s.map((p) => p.ele)) > Math.max(...pts.map((p) => p.ele)) - 8);
});

test('link: nome, traccia, a capo nei messaggi ed errori', () => {
  const hash = shareHash('Cima d’Entrelor & co', pts);
  const cut = hash.slice(0, 40) + '\n' + hash.slice(40);
  const got = parseShare(`https://x.test/traccia/${cut}`);
  assert.equal(got.name, 'Cima d’Entrelor & co');
  assert.ok(got.points.length > 2);
  assert.ok(hash.length < 6300);
  assert.equal(parseShare('https://x.test/a.gpx'), null);
  assert.throws(() => parseShare('https://x.test/#g=zzz'));
});
