import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyTile, lonToTileX, latToTileY } from '../js/chmask.js';

const tile = (lon, lat, z) => [z, Math.floor(lonToTileX(lon, z)), Math.floor(latToTileY(lat, z))];

test('tessere dentro, fuori e sul confine', () => {
  assert.equal(classifyTile(...tile(7.75, 46.02, 14)), 'in'); // Zermatt
  assert.equal(classifyTile(...tile(7.68, 45.74, 14)), 'out'); // Aosta
  assert.equal(classifyTile(...tile(7.69, 45.88, 14)), 'out'); // sotto Breuil-Cervinia
  assert.equal(classifyTile(...tile(7.66, 45.98, 12)), 'edge'); // Cervino: confine
  assert.equal(classifyTile(...tile(9.0, 45.0, 10)), 'out'); // Pianura
});
