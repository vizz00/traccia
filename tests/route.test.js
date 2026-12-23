import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPath, slopeCost, simplify, gridSpec, cellToLonLat, lonLatToCell } from '../js/route.js';

// Montagna finta: una parete ripida (60°) al centro con un solo varco a destra.
function wall(nx = 61, ny = 41, gap = 52) {
  const h = new Float32Array(nx * ny);
  for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) h[r * nx + c] = c >= 28 && c <= 32 && !(c >= 28 && Math.abs(r - 8) < 3) ? 200 : 0;
  return { h, nx, ny, cellX: 10, cellY: 10 };
}

test('costo: piatto 1, cresce con la pendenza, barriera oltre la soglia', () => {
  assert.ok(slopeCost(0, 35) < slopeCost(25, 35));
  assert.ok(slopeCost(25, 35) < slopeCost(34, 35));
  assert.ok(slopeCost(45, 35) > 3 * slopeCost(34, 35));
  assert.equal(slopeCost(-20, 35), slopeCost(20, 35));
});

test('terreno piatto: percorso quasi dritto', () => {
  const g = { h: new Float32Array(50 * 50), nx: 50, ny: 50, cellX: 10, cellY: 10 };
  const p = findPath(g, [2, 25], [47, 25]);
  assert.ok(p.length <= 47);
  assert.deepEqual(p[0], [2, 25]);
  assert.deepEqual(p[p.length - 1], [47, 25]);
});

test('aggira la parete passando dal varco', () => {
  const g = wall();
  const p = findPath(g, [5, 30], [55, 30], { maxDeg: 35 });
  assert.ok(p, 'trovato');
  for (let i = 1; i < p.length; i++) {
    const a = g.h[p[i - 1][1] * g.nx + p[i - 1][0]], b = g.h[p[i][1] * g.nx + p[i][0]];
    assert.ok(Math.abs(b - a) < 50, 'mai sulla parete');
  }
  assert.ok(p.some(([, r]) => r < 12), 'passa dal varco in alto');
});

test('dati mancanti: nessun percorso', () => {
  const g = { h: new Float32Array(20 * 20).fill(NaN), nx: 20, ny: 20, cellX: 10, cellY: 10 };
  assert.equal(findPath(g, [1, 1], [18, 18]), null);
});

test('semplifica e ritrova i punti ai due estremi', () => {
  const s = simplify([[0, 0], [1, 0.001], [2, 0], [3, 0], [4, 5]], 0.1);
  assert.deepEqual(s[0], [0, 0]);
  assert.deepEqual(s[s.length - 1], [4, 5]);
  assert.ok(s.length < 5);
});

test('griglia: celle <= maxSide e conversione di andata e ritorno', () => {
  const spec = gridSpec([7.0, 46.0], [7.3, 46.2], { maxSide: 400 });
  assert.ok(spec.nx <= 401 && spec.ny <= 401);
  const [c, r] = lonLatToCell(spec, 7.1, 46.1);
  const [lon, lat] = cellToLonLat(spec, c, r);
  assert.ok(Math.abs(lon - 7.1) < 0.01 && Math.abs(lat - 46.1) < 0.01);
});

import { terrainSlope, steepMeters } from '../js/route.js';
test('non attraversa in costa un pendio oltre la soglia se accanto c\'è una terrazza', () => {
  // versante a 45° con una terrazza piana due celle più in basso; A e B alla stessa quota
  const nx = 110, ny = 60, cell = 12, h = new Float32Array(nx * ny);
  const drop = (r) => cell * Math.tan(((r < 30 ? 45 : 3) * Math.PI) / 180);
  for (let c = 0; c < nx; c++) { let z = 2500; for (let r = 0; r < ny; r++) { h[r * nx + c] = z; z -= drop(r); } }
  const grid = { h, nx, ny, cellX: cell, cellY: cell };
  const p = findPath(grid, [2, 28], [107, 28], { maxDeg: 35 });
  const s = terrainSlope(grid);
  assert.ok(p.filter(([c, r]) => s[r * nx + c] > 35).length < 12);
  assert.ok(steepMeters(grid, p, 35) < 150);
  const wall = { ...grid, h: h.map((_, i) => 2500 - ((i / nx) | 0) * cell) }; // tutto a 45°: passa, ma lo dice
  assert.ok(steepMeters(wall, findPath(wall, [2, 28], [107, 28], { maxDeg: 35 }), 35) > 1200);
});
