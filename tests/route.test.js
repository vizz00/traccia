import { test } from 'node:test';
import assert from 'node:assert/strict';
import { corridor, findPath, slopeCost, simplify, gridSpec, cellToLonLat, lonLatToCell } from '../js/route.js';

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

test('corridoio: contiene il percorso migliore, si allarga col margine, non entra nella parete', () => {
  const g = { h: new Float32Array(60 * 40), nx: 60, ny: 40, cellX: 10, cellY: 10 };
  const narrow = corridor(g, [3, 20], [56, 20], { slack: 1.05 });
  const wide = corridor(g, [3, 20], [56, 20], { slack: 1.4 });
  const count = (m) => m.mask.reduce((a, b) => a + b, 0);
  assert.equal(narrow.mask[20 * 60 + 30], 1);
  assert.ok(count(wide) > count(narrow));
  const w = wall();
  const c = corridor(w, [5, 30], [55, 30], { maxDeg: 35, slack: 1.3 });
  assert.equal(c.mask[30 * w.nx + 30], 0, 'la parete è fuori');
  assert.equal(c.mask[8 * w.nx + 30], 1, 'il varco è dentro');
});
