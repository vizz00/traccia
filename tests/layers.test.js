import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeSettings, defaultSettings, OVERLAYS, BASES } from '../js/layers.js';

test('impostazioni vuote o rotte danno i default', () => {
  assert.deepEqual(mergeSettings(null), defaultSettings());
  assert.deepEqual(mergeSettings('x'), defaultSettings());
});

test('tiene i valori validi e scarta gli altri', () => {
  const s = mergeSettings({
    base: 'satellite',
    view: { center: [8, 46], zoom: 10, bearing: 20 },
    overlays: { slope: { on: true, opacity: 3 }, inesistente: { on: true } },
  });
  assert.equal(s.base, 'satellite');
  assert.deepEqual(s.view, { center: [8, 46], zoom: 10, bearing: 20 });
  assert.equal(s.overlays.slope.on, true);
  assert.equal(s.overlays.slope.opacity, 1);
  assert.equal(s.overlays.inesistente, undefined);
  assert.equal(mergeSettings({ base: 'boh' }).base, 'mappa');
});

test('ogni livello ha titolo e spiegazione, id unici', () => {
  const ids = new Set();
  for (const o of [...OVERLAYS, ...BASES]) {
    assert.ok(o.title);
    assert.ok(!ids.has(o.id));
    ids.add(o.id);
  }
  for (const o of OVERLAYS) assert.ok(o.info);
});
