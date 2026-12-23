import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, stationsGeoJSON, parseLatest, parseNow, parseStamp, parseDotStamp, nowUrl, popupHtml } from '../js/stations.js';

const meta = 'station_abbr;station_name;station_height_masl;station_coordinates_wgs84_lat;station_coordinates_wgs84_lon\r\nDAV;Davos;1594;46.8128;9.8431\r\nXXX;Rotta;;;\r\n';
test('elenco stazioni -> punti, scarta quelle senza coordinate', () => {
  const g = stationsGeoJSON(parseCsv(meta));
  assert.equal(g.features.length, 1);
  assert.deepEqual(g.features[0].geometry.coordinates, [9.8431, 46.8128]);
  assert.equal(g.features[0].properties.ele, 1594);
});
test('ultimi valori di tutte le stazioni', () => {
  const t = 'Station/Location;Date;tre200s0;fu3010z0\nTAE;202612141110;6.70;10.40\nCOM;202612141110;-;3\n';
  const { map, time } = parseLatest(t);
  assert.equal(map.get('TAE').temp, 6.7);
  assert.equal(map.get('COM').temp, null);
  assert.equal(map.get('COM').wind, 3);
  assert.equal(time.toISOString(), '2026-12-14T11:10:00.000Z');
});
test('file t_now: ultimo valore presente, neve non misurata = null', () => {
  const t = 'station_abbr;reference_timestamp;tre200s0;fu3010z0;fu3010z1;dkl010z0;htoauts0\nDAV;14.12.2026 00:00;-1.6;1.8;5.4;224;53\nDAV;14.12.2026 00:10;-1.7;;;;\n';
  const d = parseNow(t);
  assert.equal(d.temp, -1.7);
  assert.equal(d.wind, 1.8);
  assert.equal(d.snow, 53);
  assert.equal(parseNow('station_abbr;reference_timestamp;htoauts0\nX;14.12.2026 00:00;\n').snow, null);
  assert.equal(parseDotStamp('14.12.2026 00:10').toISOString(), '2026-12-14T00:10:00.000Z');
  assert.equal(parseStamp('x'), null);
});
test('url e fumetto', () => {
  assert.match(nowUrl('DAV'), /ogd-smn\/dav\/ogd-smn_dav_t_now\.csv$/);
  assert.match(popupHtml({ name: 'Da<v>os', ele: 1594 }, { temp: -1.7, snow: 53, wind: 2, dir: 224, gust: 5, time: new Date() }), /53 cm/);
  assert.match(popupHtml({ name: 'A', ele: 1 }, null), /non disponibili/);
});

import { toResults, searchUrl, typeLabel } from '../js/search.js';
test('ricerca: risultati puliti, senza doppioni né senza nome', () => {
  const j = { features: [
    { properties: { name: 'Cervino', osm_value: 'peak', country: 'Svizzera', state: 'Vallese' }, geometry: { coordinates: [7.6586, 45.9764] } },
    { properties: { name: 'Cervino', osm_value: 'peak', country: 'Svizzera', state: 'Vallese' }, geometry: { coordinates: [7.6586, 45.9764] } },
    { properties: { osm_value: 'peak' }, geometry: { coordinates: [7, 45] } },
    { properties: { name: 'Rifugio X', osm_value: 'alpine_hut' }, geometry: { coordinates: [7, 45] } },
  ] };
  const r = toResults(j);
  assert.equal(r.length, 2);
  assert.equal(r[0].sub, 'Cima · Vallese, Svizzera');
  assert.equal(r[0].zoom, 14);
  assert.equal(typeLabel({ osm_value: 'alpine_hut' }), 'Rifugio');
  assert.match(searchUrl('a b', { lat: 46, lng: 7 }), /q=a\+b.*lat=46\.000/);
});

import { networkFeatures, romeToUtc } from '../js/stations.js';
test('rete di stazioni: punti con etichetta, niente doppioni, ora italiana -> UTC', () => {
  const have = [{ geometry: { coordinates: [7.2, 45.1] } }];
  const f = networkFeatures({ stations: [
    { id: 'a:b', n: ' Pila ', alt: 2250, lat: 45.669, lon: 7.321, t: -2.8, avg: 5, gust: 8, dir: 14, snow: 34, ts: '2026-12-14 13:00:42' },
    { id: 'dup', n: 'Doppione', lat: 45.1001, lon: 7.2001, t: 1 },
    { id: 'x', lat: null, lon: 1 },
  ] }, have, Date.UTC(2026, 11, 14, 13));
  assert.equal(f.length, 1);
  assert.equal(f[0].properties.label, '-3°');
  assert.equal(f[0].properties.name, 'Pila');
  assert.equal(f[0].properties.time, '2026-12-14T12:00:42.000Z');
  assert.equal(romeToUtc('2026-07-14 12:30:00'), '2026-07-14T10:30:00.000Z');
  assert.match(popupHtml(f[0].properties, { snow: 34, time: new Date() }), /rete di stazioni/);
});

import { sourceOf } from '../js/stations.js';
test('fonte per stazione e neve 24 h nel popup', () => {
  assert.equal(sourceOf('slf-BED4'), 'SLF');
  assert.match(sourceOf('lom-12'), /ARPA/);
  assert.match(sourceOf('94:A4:08:E8:A9:15'), /Asti/);
  assert.match(sourceOf('antagnod'), /Asti/);
  assert.match(sourceOf('vda-1040'), /Centro Funzionale VdA/);
  assert.equal(sourceOf('smn-ZER'), 'MeteoSvizzera');
  const h = popupHtml({ name: 'A', ele: 1, source: 'SLF' }, { snow: 50, s24: 12, time: new Date() });
  assert.match(h, /ultime 24 h <b>12 cm/);
  assert.match(h, /Fonte: SLF/);
});

import { parseHourly, loadHistory } from '../js/stations.js';
test('storico orario MeteoSvizzera: coda tagliata, ultimi 30 giorni', async () => {
  const now = Date.UTC(2026, 11, 23, 9);
  const head = 'station_abbr;reference_timestamp;tre200h0;htoauths\nZER;23.12.2026 08:00;-6;17\n';
  const tail = ';tre;5\nZER;01.10.2026 00:00;1;0\nZER;22.12.2026 23:00;-5.8;\n';
  assert.deepEqual(parseHourly(head, tail, now).map((p) => [p[1], p[2]]), [[-5.8, null], [-6, 17]]);
  const get = async () => ({ ok: true, json: async () => ({ source: 'x', points: [[1, 2, 3]] }) });
  assert.match((await loadHistory({ src: 'rete', abbr: 'vda-1040' }, get)).source, /VdA/);
});

import { historyHtml, shownDays } from '../js/station-chart.js';
test('Arpa Piemonte: fonte, 7 giorni e precipitazioni', () => {
  assert.equal(sourceOf('arpa-001019900'), 'Arpa Piemonte (CC BY 4.0)');
  assert.equal(shownDays({ maxDays: 7 }, 30), 7);
  const now = Date.now() / 1000;
  const h = historyHtml({ maxDays: 7, source: 'x', points: [[now - 3600, -2, 30, 1.2]] }, 30, now);
  assert.match(h, /Precipitazioni/);
  assert.match(h, /ultima settimana/);
});

import { isOld, parseLatest as latestOf } from '../js/stations.js';
test('stazioni ferme o senza data: niente etichetta, avviso nel popup; neve mai negativa', () => {
  const now = Date.UTC(2026, 11, 23, 14, 30);
  const mk = (ts, extra = {}) => networkFeatures({ stations: [{ id: 'a', n: 'A', lat: 45, lon: 7, t: 2, ts, ...extra }] }, [], now)[0].properties;
  assert.equal(mk('23/12/2026 15:25').time, '2026-12-23T14:25:00.000Z');
  assert.equal(mk('23/12/2026 15:25').label, '2°');
  assert.equal(mk('2026-10-22 15:25:00').label, '');
  assert.equal(mk(null).label, '');
  assert.equal(mk('2026-12-23T14:00:00Z', { snow: -5 }).snow, 0);
  assert.equal(isOld('2026-12-23T05:00:00Z', now), false); // ARPA Lombardia arriva con ore di ritardo
  assert.match(popupHtml({ name: 'A', src: 'rete' }, { temp: 2, time: new Date(0) }), /Stazione ferma/);
  assert.match(popupHtml({ name: 'A', src: 'rete' }, { temp: 2, time: null }), /sconosciuta/);
  assert.equal(latestOf('Station/Location;Date;tre200s0;fu3010z0\nZER;202612231410;-2;5\n').map.get('ZER').time.toISOString(), '2026-12-23T14:10:00.000Z');
});
