import test from 'node:test';
import assert from 'node:assert/strict';
import { dist, buildGraph, snapPoint, shortestTree, graphPath, measured, projectOn, pointAt, toLines, spread } from '../src/lib/geo.js';
import { buildLineModel, estimateVehicles, Fleet, matchStop, sampleStops, align, smoothTimes, motion, legTime } from '../src/lib/vehicles.js';
import { parseSiri, parseJourneys, parsePtObjects, parseLineStops, parseDepartures, monitoringRefOf, lineRefOf, lineIdOfRef, modeOf, normLine, navitiaTime, toNavitiaTime } from '../src/api/parse.js';
import { buildSteps, status, advance, matchDeparture, lookAhead } from '../src/lib/guide.js';
import { demo } from '../src/api/demo.js';
import { prim } from '../src/api/prim.js';
import { MOODS, SoundPlayer } from '../src/lib/sound.js';
import { MAP } from '../src/sounds/map.js';
import { readFileSync } from 'node:fs';
import { Sheet } from '../src/sheet.js';

// Ligne en Y : tronc A→B puis deux branches B→C et B→D.
const trunk = [[2.30, 48.85], [2.32, 48.85], [2.34, 48.85]];
const brC = [[2.34, 48.85], [2.36, 48.86], [2.38, 48.87]];
const brD = [[2.3401, 48.8501], [2.36, 48.84], [2.38, 48.83]]; // départ décalé de ~13 m : doit être raccordé
const stops = [
  { id: 'stop_area:IDFM:1', name: 'Alpha', lon: 2.30, lat: 48.85, pointIds: ['stop_point:IDFM:101'] },
  { id: 'stop_area:IDFM:2', name: 'Bravo', lon: 2.32, lat: 48.85, pointIds: ['stop_point:IDFM:102'] },
  { id: 'stop_area:IDFM:3', name: 'Gare de Charlie', lon: 2.38, lat: 48.87, pointIds: [] },
  { id: 'stop_area:IDFM:4', name: 'Delta', lon: 2.38, lat: 48.83, pointIds: [] },
];

test('graphe : branches raccordées et plus court chemin', () => {
  const g = buildGraph([trunk, brC, brD]);
  const [a] = snapPoint(g, [2.30, 48.85]);
  const [d] = snapPoint(g, [2.38, 48.83]);
  const t = shortestTree(g, d);
  const straight = dist([2.30, 48.85], [2.34, 48.85]) + dist([2.34, 48.85], [2.36, 48.84]) + dist([2.36, 48.84], [2.38, 48.83]);
  assert.ok(isFinite(t.d[a]), 'la branche D doit être atteignable');
  assert.ok(Math.abs(t.d[a] - straight) < 60, `distance ${t.d[a]} ≈ ${straight}`);
  const nodes = graphPath(g, a, d);
  assert.ok(Math.abs(measured(nodes.map((i) => g.coords[i])).cum.at(-1) - t.d[a]) < 1, 'même longueur dans les deux sens de calcul');
  assert.equal(graphPath(g, a, d, 500), null, 'abandonne au-delà de la limite');
});

test('arrêts : posés exactement sur chaque tracé qui passe devant', () => {
  // Aller et retour dans deux rues parallèles, à 25 m l'une de l'autre.
  const there = [[2.30, 48.85], [2.32, 48.85]], back = [[2.32, 48.84978], [2.30, 48.84978]];
  const g = buildGraph([there, back]);
  const nodes = snapPoint(g, [2.3071234, 48.85005]);
  assert.equal(nodes.length, 2, 'un nœud sur chaque rue');
  assert.ok(dist(g.coords[nodes[0]], [2.3071234, 48.85]) < 0.5, 'au plus près de l\'arrêt, pas au sommet voisin');
  // Chaque sens prend sa rue.
  const [w] = snapPoint(g, [2.301, 48.8499]), [e] = snapPoint(g, [2.319, 48.8499]);
  const lat = (a, b) => { const p = graphPath(g, a, b).map((i) => g.coords[i][1]); return p[p.length >> 1]; };
  assert.equal(lat(w, e), 48.85, 'vers l\'est : la rue du nord');
  assert.equal(lat(e, w), 48.84978, 'vers l\'ouest : la rue du sud');
});

test('trajet : projection et position', () => {
  const path = measured([[2.30, 48.85], [2.32, 48.85], [2.32, 48.86], [2.30, 48.8501]]);
  const p = projectOn(path, [2.31, 48.8501]);
  assert.ok(Math.abs(p.s - dist([2.30, 48.85], [2.31, 48.85])) < 2 && p.off < 15);
  assert.ok(Math.abs(pointAt(path, 700).bearing - 90) < 1, 'cap plein est');
  const end = path.cum.at(-1);
  assert.ok(projectOn(path, [2.30, 48.85005], end).s > end - 20, 'dans une boucle, on reste du bon côté');
});

test('appariement : garde l\'ordre et sait sauter un élément', () => {
  const a = [10, 20, 30], b = [11, 19, 25, 31];
  const pairs = align(3, 4, (i, j) => Math.abs(a[i] - b[j]), () => 8, () => 3);
  assert.deepEqual(pairs, [[0, 0], [1, 1], [2, 3]]);
});

test('heures lissées : les arrondis se compensent', () => {
  // Vrais passages toutes les 90 s, annoncés à la minute.
  const real = [0, 90, 180, 270, 360, 450, 540];
  const told = real.map((t) => Math.round((t + 7) / 60) * 60);
  const x = smoothTimes(told, real.slice(1).map(() => 90), () => 18, () => 10);
  const err = (l) => Math.sqrt(l.reduce((t, v, i) => t + (v - real[i]) ** 2, 0) / l.length);
  assert.ok(err(x) < err(told) * 0.75, `${err(told).toFixed(1)} s → ${err(x).toFixed(1)} s`);
});

test('mouvement : accélère, roule, freine, et arrive pile à l\'heure', () => {
  assert.equal(motion(0, 600, 60, 1), 0);
  assert.equal(motion(60, 600, 60, 1), 600);
  assert.ok(Math.abs(motion(30, 600, 60, 1) - 300) < 1e-6, 'symétrique');
  const v = (u) => motion(u + 0.5, 600, 60, 1) - motion(u - 0.5, 600, 60, 1);
  assert.ok(v(2) < v(10) && v(10) < v(30) && v(58) < v(30), 'lent au départ et à l\'arrivée');
  for (let u = 0; u < 20; u++) assert.ok(motion(u + 1, 500, 20, 1) >= motion(u, 500, 20, 1), 'trajet trop court pour l\'accélération : jamais de recul');
});

/* Petite ligne droite de 12 arrêts, tous les 400 m, vers l'est. */
const LINE = Array.from({ length: 12 }, (_, i) => ({ id: `stop_area:IDFM:${200 + i}`, name: `Arrêt ${String.fromCharCode(65 + i)}`, lon: 2.30 + i * 0.00546, lat: 48.85, pointIds: [] }));
const lineModel = () => buildLineModel([[[2.299, 48.85], [2.362, 48.85]]], LINE.map((s) => ({ ...s })));
const NOW = 1_800_000_000_000;
const STEP = legTime('bus', dist([LINE[0].lon, 48.85], [LINE[1].lon, 48.85])); // s d'un arrêt au suivant

/** Horaires façon RATP : à chaque arrêt, les 2 prochains bus, avec un compteur propre à l'arrêt. */
function ratpFeed(starts, now, next = 2) {
  return LINE.flatMap((s, i) => (i === LINE.length - 1 ? [] : starts
    .map((t0) => t0 + i * STEP * 1000).filter((t) => t > now - 5000).sort((a, b) => a - b).slice(0, next)
    .map((time, k) => ({ journeyId: `RATP:VehicleJourney::${50 + ((i * 7) % 9) + k}.A:LOC`, stopRef: `STIF:StopArea:SP:${200 + i}:`, destRef: 'STIF:StopArea:SP:211:', destName: 'Arrêt L', time, arrival: time }))));
}
const lonOf = (t0, t) => { // vraie longitude d'un bus parti à t0 (arrêté, ou à peu près au milieu de son trajet)
  const n = Math.max(0, Math.min(11, (t - t0) / 1000 / STEP));
  return LINE[0].lon + n * 0.00546;
};

test('véhicules : identifiants RATP mélangés, un seul véhicule par vrai bus', () => {
  const starts = [NOW - 620_000, NOW - 330_000, NOW - 45_000];
  const later = NOW + 500_000; // le suivant n'est pas encore à quai
  const vs = estimateVehicles(lineModel(), ratpFeed([...starts, later], NOW), NOW, 'bus').filter((v) => v.pose(NOW));
  assert.equal(vs.length, 3, 'trois bus en ligne, pas un de plus');
  for (const t0 of starts) {
    const near = Math.min(...vs.map((v) => dist(v.pose(NOW).pos, [lonOf(t0, NOW), 48.85])));
    assert.ok(near < 130, `bus parti il y a ${Math.round((NOW - t0) / 1000)} s : à ${Math.round(near)} m`);
  }
});

test('véhicules : s\'arrêtent à chaque arrêt, à l\'heure annoncée', () => {
  const t0 = NOW - 330_000;
  const [v] = estimateVehicles(lineModel(), ratpFeed([t0], NOW), NOW, 'bus');
  for (let i = 5; i < 10; i++) {
    const t = t0 + i * STEP * 1000;
    assert.ok(dist(v.pose(t).pos, [LINE[i].lon, 48.85]) < 3, `à l'arrêt ${i} à l'heure`);
  }
  let still = 0;
  for (let t = NOW + 90_000; t < NOW + 390_000; t += 1000) if (dist(v.pose(t).pos, v.pose(t + 1000).pos) < 0.05) still++;
  assert.ok(still > 30 && still < 80, `à l'arrêt ${still} s sur 300`);
  assert.equal(v.nextStop(NOW).stop.name, 'Arrêt F');
  assert.ok(Math.abs(v.pose(NOW).bearing - 90) < 1, 'roule vers l\'est');
});

test('flotte : chaque bus garde son identité et avance sans à-coup', () => {
  const starts = [NOW - 620_000, NOW - 330_000, NOW - 45_000];
  const fleet = new Fleet(lineModel(), 'bus');
  let ids = null;
  const last = new Map();
  for (let ms = 0; ms < 330_000; ms += 100) {
    const t = NOW + ms;
    if (ms % 30_000 === 0) {
      // Un retard de 25 s est annoncé en cours de route pour le deuxième bus.
      const late = ms >= 90_000 ? 25_000 : 0;
      fleet.update(ratpFeed([starts[0], starts[1] + late, starts[2]], t), t);
    }
    for (const v of fleet.vehicles) {
      const s = v.show(t);
      if (s === null) continue;
      if (last.has(v.id)) {
        const d = s - last.get(v.id);
        assert.ok(d >= -0.01, `recul de ${(-d).toFixed(1)} m`);
        assert.ok(d < 3, `bond de ${d.toFixed(1)} m en 0,1 s`);
      }
      last.set(v.id, s);
    }
    if (ms === 0) ids = fleet.visible(t).map((v) => v.id).sort();
  }
  const left = fleet.visible(NOW + 329_900).map((v) => v.id);
  assert.equal(left.length, 2, 'le premier bus est arrivé');
  assert.ok(left.every((id) => ids.includes(id)), 'les deux autres sont toujours les mêmes');
});

test('véhicules : terminus, origine en cours de ligne et train direct', () => {
  const call = (id, i, min, x = {}) => ({ journeyId: `SNCF:VehicleJourney::${id}:LOC`, stopRef: `STIF:StopArea:SP:${200 + i}:`, destRef: 'STIF:StopArea:SP:211:', originRef: 'STIF:StopArea:SP:200:', time: NOW + min * 60_000 + 20_000, arrival: NOW + min * 60_000, ...x });
  const run = (id, from, t0, x) => Array.from({ length: 12 - from }, (_, k) => call(id, from + k, t0 + k * 1.6, x));
  const calls = [
    ...run('part-bientot', 0, 2), // au terminus, départ dans 2 min
    ...run('part-plus-tard', 0, 25),
    ...run('part-du-milieu', 6, 9, { originRef: 'STIF:StopArea:SP:206:' }), // naît à l'arrêt G dans 9 min
    ...run('omnibus', 3, 0.5),
    call('direct', 9, 5), call('direct', 11, 8), // sans arrêt depuis l'origine
  ];
  const vs = estimateVehicles(lineModel(), calls, NOW, 'rer');
  const at = (id, t = NOW) => vs.find((v) => v.id.includes(id))?.pose(t);
  assert.ok(dist(at('part-bientot').pos, [LINE[0].lon, 48.85]) < 2, 'attend au terminus');
  assert.equal(at('part-plus-tard') ?? null, null, 'pas encore à quai');
  assert.equal(at('part-du-milieu') ?? null, null, 'ne vient pas de l\'amont');
  assert.ok(dist(at('part-du-milieu', NOW + 6 * 60_000).pos, [LINE[6].lon, 48.85]) < 2, 'puis attend à sa gare de départ');
  assert.ok(at('omnibus').pos[0] > LINE[2].lon - 1e-6 && at('omnibus').pos[0] < LINE[3].lon, 'entre les gares C et D');
  assert.ok(at('direct').pos[0] < LINE[7].lon, 'le direct est loin en amont, pas collé à la gare précédente');
});

test('véhicules : disparaissent après le terminus, pas avant', () => {
  const t0 = NOW - 10 * STEP * 1000;
  const [v] = estimateVehicles(lineModel(), ratpFeed([t0], NOW), NOW, 'bus');
  assert.ok(dist(v.pose(NOW + STEP * 1000 + 5000).pos, [LINE[11].lon, 48.85]) < 2, 'finit son trajet même si le terminus n\'est pas annoncé');
  assert.equal(v.pose(NOW + STEP * 1000 + 90_000), null);
});

test('correspondance des arrêts par identifiant ou par nom', () => {
  const model = buildLineModel([trunk], stops.map((s) => ({ ...s })));
  assert.equal(matchStop(model, 'STIF:StopPoint:Q:101:', '').name, 'Alpha');
  assert.equal(matchStop(model, 'STIF:StopArea:SP:4:', '').name, 'Delta');
  assert.equal(matchStop(model, '', 'CHARLIE gare').name, 'Gare de Charlie');
  assert.equal(matchStop(model, '', 'Zoulou'), null);
  assert.equal(sampleStops(model, 2, 'stop_area:IDFM:2').length, 2);
  assert.ok(sampleStops(model, 2, 'stop_area:IDFM:2').some((s) => s.id === 'stop_area:IDFM:2'));
  assert.equal(spread([[0, 0], [1, 1], [5, 5], [5.1, 5]], 2).length, 2);
});

test('SIRI : prochains passages (StopMonitoring et EstimatedTimetable)', () => {
  const sm = {
    Siri: { ServiceDelivery: { StopMonitoringDelivery: [{ MonitoredStopVisit: [{
      MonitoringRef: { value: 'STIF:StopPoint:Q:22092:' },
      MonitoredVehicleJourney: {
        LineRef: { value: 'STIF:Line::C01374:' },
        FramedVehicleJourneyRef: { DataFrameRef: { value: 'any' }, DatedVehicleJourneyRef: 'RATP:VJ:1' },
        DestinationRef: { value: 'STIF:StopPoint:Q:463158:' },
        DestinationName: [{ value: 'Bagneux' }],
        MonitoredCall: {
          StopPointName: [{ value: 'Châtelet' }], VehicleAtStop: false,
          DestinationDisplay: [{ value: 'Bagneux - Lucie Aubrac' }],
          ExpectedArrivalTime: '2026-12-05T02:10:00.000Z', ExpectedDepartureTime: '2026-12-05T02:10:30.000Z', DepartureStatus: 'onTime',
        },
      },
    }] }] } },
  };
  const [d] = parseSiri(sm);
  assert.equal(d.lineId, 'line:IDFM:C01374');
  assert.equal(d.destName, 'Bagneux - Lucie Aubrac');
  assert.equal(d.journeyId, 'RATP:VJ:1');
  assert.equal(d.time, Date.parse('2026-12-05T02:10:30.000Z'));
  assert.equal(d.arrival, Date.parse('2026-12-05T02:10:00.000Z'));
  assert.equal(d.realtime, true);
  const et = { Siri: { ServiceDelivery: { EstimatedTimetableDelivery: [{ EstimatedJourneyVersionFrame: [{ EstimatedVehicleJourney: [{
    LineRef: { value: 'STIF:Line::C01742:' }, DatedVehicleJourneyRef: { value: 'X' }, DestinationName: [{ value: 'Robinson' }],
    EstimatedCalls: { EstimatedCall: [{ StopPointRef: { value: 'STIF:StopPoint:Q:1:' }, ExpectedArrivalTime: '2026-12-05T02:10:00.000Z', ArrivalStatus: 'cancelled' }] },
  }] }] }] } } };
  const [e] = parseSiri(et);
  assert.equal(e.cancelled, true);
  assert.equal(e.stopRef, 'STIF:StopPoint:Q:1:');
  assert.deepEqual(parseSiri({}), []);
  assert.deepEqual(parseSiri({ Siri: { ServiceDelivery: { StopMonitoringDelivery: [{ MonitoredStopVisit: [] }] } } }), []);
});

test('Navitia : identifiants, lignes, arrêts, départs, itinéraires', () => {
  assert.equal(monitoringRefOf('stop_area:IDFM:71264'), 'STIF:StopArea:SP:71264:');
  assert.equal(monitoringRefOf('stop_point:IDFM:22092'), 'STIF:StopPoint:Q:22092:');
  assert.equal(monitoringRefOf('stop_point:IDFM:monomodalStopPlace:43114'), 'STIF:StopArea:SP:43114:');
  assert.equal(lineRefOf('line:IDFM:C01742'), 'STIF:Line::C01742:');
  assert.equal(lineIdOfRef('STIF:Line::C01742:'), 'line:IDFM:C01742');
  assert.equal(modeOf('physical_mode:RapidTransit'), 'rer');
  assert.equal(modeOf('physical_mode:LocalTrain'), 'train');
  assert.equal(modeOf('physical_mode:Tramway'), 'tram');
  assert.equal(modeOf('physical_mode:Metro'), 'metro');
  assert.equal(modeOf('physical_mode:Bus'), 'bus');
  const l = normLine({ id: 'line:IDFM:C01742', code: 'B', name: 'RER B', color: '5291CE', text_color: 'FFFFFF', physical_modes: [{ id: 'physical_mode:RapidTransit' }] });
  assert.deepEqual([l.code, l.color, l.mode], ['B', '#5291CE', 'rer']);
  assert.equal(normLine({ id: 'x', code: '1', color: 'FFCD00' }).textColor, '#111111');
  const o = parsePtObjects({ pt_objects: [
    { embedded_type: 'stop_area', name: 'Châtelet (Paris)', stop_area: { id: 'stop_area:IDFM:71264', name: 'Châtelet', coord: { lon: '2.347', lat: '48.858' } } },
    { embedded_type: 'line', line: { id: 'line:IDFM:C01374', code: '4', color: 'BE418D' } },
  ] });
  assert.equal(o.stops[0].lon, 2.347);
  assert.equal(o.lines[0].code, '4');
  const areas = parseLineStops([{ stop_points: [
    { id: 'stop_point:IDFM:1', name: 'A', coord: { lon: '2.1', lat: '48.1' }, stop_area: { id: 'stop_area:IDFM:9', name: 'A', coord: { lon: '2.1', lat: '48.1' } } },
    { id: 'stop_point:IDFM:2', name: 'A', coord: { lon: '2.101', lat: '48.1' }, stop_area: { id: 'stop_area:IDFM:9', name: 'A', coord: { lon: '2.1', lat: '48.1' } } },
  ] }]);
  assert.equal(areas.length, 1);
  assert.deepEqual(areas[0].pointIds, ['stop_point:IDFM:1', 'stop_point:IDFM:2']);
  assert.ok(Math.abs(areas[0].lon - 2.1005) < 1e-9, 'au milieu des quais de la ligne, pas au centre du pôle');
  const t = navitiaTime('20261205T031500');
  assert.equal(new Date(t).getHours(), 3);
  const dep = parseDepartures({ departures: [{ display_informations: { code: '38', direction: 'Porte d\'Orléans (Paris)', color: '0064B0' }, stop_date_time: { departure_date_time: '20261205T031500', data_freshness: 'base_schedule' }, route: { line: { id: 'line:IDFM:C01083', code: '38', color: '0064B0' } } }] });
  assert.equal(dep[0].destName, 'Porte d\'Orléans');
  assert.equal(dep[0].realtime, false);
  const js = parseJourneys({ journeys: [{ duration: 1200, departure_date_time: '20261205T031500', arrival_date_time: '20261205T033500', nb_transfers: 0, sections: [
    { type: 'street_network', mode: 'walking', duration: 300, geojson: { type: 'LineString', coordinates: [[2.3, 48.8], [2.31, 48.8]] }, from: { name: 'A' }, to: { name: 'B' } },
    { type: 'waiting', duration: 60 },
    { type: 'public_transport', duration: 800, display_informations: { code: 'B', color: '5291CE', physical_mode: 'RER', direction: 'Saint-Rémy (X)' }, links: [{ type: 'line', id: 'line:IDFM:C01742' }], stop_date_times: [{}, {}, {}], geojson: { type: 'LineString', coordinates: [[2.31, 48.8], [2.4, 48.7]] } },
  ] }] });
  assert.equal(js[0].sections.length, 3);
  assert.equal(js[0].sections[2].line.mode, 'rer');
  assert.equal(js[0].sections[2].stops, 2);
  assert.equal(toLines({ type: 'MultiLineString', coordinates: [[[1, 2], [3, 4]], [[5, 6]]] }).length, 1);
});

test('SIRI : une course SNCF publiée deux fois ne compte qu\'une fois', () => {
  const j = (id, rec, time) => ({ RecordedAtTime: rec, LineRef: { value: 'STIF:Line::C01743:' }, DatedVehicleJourneyRef: { value: id }, DestinationName: [{ value: 'Robinson' }], EstimatedCalls: { EstimatedCall: [{ StopPointRef: { value: 'STIF:StopArea:SP:1:' }, ExpectedDepartureTime: time, ArrivalProximityText: { value: 'à l\'approche' } }] } });
  const out = parseSiri({ Siri: { ServiceDelivery: { EstimatedTimetableDelivery: [{ EstimatedJourneyVersionFrame: [{ EstimatedVehicleJourney: [
    j('SNCF_MAGENTA_PRD:VehicleJourney::abc:LOC', '2026-12-20T22:00:00Z', '2026-12-21T08:00:00Z'),
    j('SNCF:VehicleJourney::abc:LOC', '2026-12-21T07:55:00Z', '2026-12-21T08:04:00Z'),
    j('SNCF:VehicleJourney::def:LOC', '2026-12-21T07:55:00Z', '2026-12-21T08:10:00Z'),
  ] }] }] } } });
  assert.deepEqual(out.map((c) => c.journeyId), ['SNCF:VehicleJourney::abc:LOC', 'SNCF:VehicleJourney::def:LOC']);
  assert.equal(out[0].approach, true);
});

test('mode démo : passages cohérents et véhicules en mouvement', async () => {
  const { lines } = await demo.search('');
  assert.equal(lines.length, 4);
  for (const line of lines) {
    const det = await demo.lineDetails(line.id);
    const model = buildLineModel(det.lines, det.stops);
    const now = Date.now();
    const { calls } = await demo.lineCalls(line.id);
    assert.ok(calls.every((c) => c.time >= now - 1000), 'aucun passage dans le passé');
    const vs = estimateVehicles(model, calls, now, line.mode);
    assert.ok(vs.length >= 2, `${line.code} : ${vs.length} véhicules`);
    // Un véhicule peut être à l'arrêt pendant la fenêtre observée : il suffit que l'un d'eux avance.
    const moves = (v) => { const a = v.pose(now), b = v.pose(now + 40_000); return a && b && dist(a.pos, b.pos) > 20; };
    assert.ok(vs.some(moves), `${line.code} : le véhicule bouge`);
    // Voitures d'une rame : espacées comme demandé, même au-delà du terminus.
    const [front, back] = vs[0].place(vs[0].abscissa(now) ?? 0, [300, -300]);
    const gap = dist(front.pos, back.pos);
    assert.ok(gap > 300 && gap < 603, `${line.code} : voitures espacées (${Math.round(gap)} m)`);
    const deps = await demo.departures(det.stops[3].id);
    assert.ok(deps.length >= 4 && deps[0].time <= deps[1].time);
  }
  const j = await demo.journeys({ name: 'A', lon: 2.2945, lat: 48.8590 }, { name: 'B', lon: 2.369, lat: 48.853 });
  assert.equal(j[0].sections[1].kind, 'pt');
});

test('itinéraire : partir à / arriver à', async () => {
  const A = { name: 'A', lon: 2.2950, lat: 48.8590 }, B = { name: 'B', lon: 2.369, lat: 48.853 };
  const at = new Date(2027, 0, 5, 8, 30).getTime();
  const dep = await demo.journeys(A, B, { mode: 'dep', at });
  assert.ok(dep.length > 1 && dep.every((j) => j.dep >= at), 'aucun départ avant l\'heure choisie');
  const arr = await demo.journeys(A, B, { mode: 'arr', at });
  assert.ok(arr.length && arr.every((j) => j.arr <= at), 'aucune arrivée après l\'heure choisie');
  assert.ok(at - arr[0].arr < 15 * 60_000, 'le premier proposé arrive au plus près');
  assert.equal(toNavitiaTime(at), '20270105T083000');
  assert.equal(navitiaTime(toNavitiaTime(at)), at);
});

test('guidage : les étapes avancent avec le GPS, puis avec les horaires sans GPS', async () => {
  const [j] = await demo.journeys({ name: 'Maison', lon: 2.2950, lat: 48.8610 }, { name: 'Bureau', lon: 2.3700, lat: 48.8560 });
  const steps = buildSteps(j);
  assert.deepEqual(steps.map((s) => s.type), ['walk', 'board', 'ride', 'walk', 'done']);
  const [walk, board, ride] = steps;
  const at = (pos, t) => ({ pos, acc: 10, t });
  const home = [2.2950, 48.8610];

  assert.equal(advance(steps, 0, at(home, walk.dep), walk.dep), 0, 'au départ, on marche');
  assert.ok(Math.abs(status(walk, at(home, walk.dep), walk.dep).meters - dist(home, walk.end)) < 5);
  assert.equal(advance(steps, 0, at(walk.end, walk.arr - 30_000), walk.arr - 30_000), 1, 'arrivé à l\'arrêt : on attend');
  assert.equal(advance(steps, 1, at(board.end, board.dep + 30_000), board.dep + 30_000), 1, 'à quai, pas encore monté');
  assert.ok(status(board, at(board.end, board.dep + 120_000), board.dep + 120_000).missed, 'toujours à l\'arrêt : bus raté');
  assert.ok(!status(board, at(board.end, board.dep + 120_000), board.dep + 120_000, 300_000).missed, 'un retard connu n\'est pas un bus raté');

  const third = ride.stopList[3];
  assert.equal(advance(steps, 1, at([third.lon, third.lat], third.arr), third.arr), 2, 'loin sur la ligne : on est à bord');
  const st = status(ride, at([third.lon, third.lat], third.arr), third.arr);
  assert.equal(st.left, ride.stopList.length - 4);
  assert.equal(st.next, ride.stopList[4].name);
  const before = ride.stopList.at(-2);
  assert.ok(status(ride, at([before.lon, before.lat], before.arr), before.arr).soon, 'prévient avant la descente');
  assert.equal(advance(steps, 2, at(ride.end, ride.arr), ride.arr), 3, 'descendu : on marche');
  assert.equal(advance(steps, 3, at([2.3700, 48.8560], j.arr), j.arr), 4, 'arrivé');

  // Sous terre : la dernière position est périmée, seules les heures comptent.
  const old = at(board.end, board.dep - 60_000);
  assert.equal(advance(steps, 1, old, board.dep + 60_000), 2);
  assert.equal(advance(steps, 1, old, board.dep + 60_000, 300_000), 1, 'le retard décale la montée');
  assert.equal(advance(steps, 1, null, ride.arr + 30_000), 3);
});

test('guidage : retrouve le passage réel dans la bonne direction', () => {
  const dep = 1_800_000_000_000;
  const step = { direction: 'Gare de Lyon', dep };
  const d = (destName, dt, x = {}) => ({ destName, time: dep + dt, realtime: true, ...x });
  assert.equal(matchDeparture(step, [d('Nanterre', 0), d('Paris Gare de Lyon', 180_000), d('Gare de Lyon', 900_000)]).time, dep + 180_000);
  assert.equal(matchDeparture(step, [d('Nanterre', 0), d('Gare de Lyon', 0, { cancelled: true })]), null);
  assert.equal(matchDeparture(step, [d('Gare de Lyon', 0, { realtime: false })]), null);
});

test('guidage : la carte regarde vers la suite du trajet', () => {
  const path = [[2.30, 48.85], [2.31, 48.85], [2.31, 48.86]];
  const p = lookAhead(path, [2.305, 48.85], 100);
  assert.ok(Math.abs(dist(p, [2.305, 48.85]) - 100) < 3 && p[0] > 2.305);
  assert.deepEqual(lookAhead(path, [2.31, 48.86], 100), [2.31, 48.86]);
});

test('PRIM : une requête pour toute la ligne, repli sur quelques arrêts si besoin', async () => {
  const model = lineModel();
  const real = globalThis.fetch;
  const asked = [];
  const passes = (now) => ({ Siri: { ServiceDelivery: { StopMonitoringDelivery: [{ MonitoredStopVisit: ratpFeed([now - 330_000], now).map((c) => ({
    MonitoringRef: { value: c.stopRef }, MonitoredVehicleJourney: { LineRef: { value: 'STIF:Line::C01:' }, DestinationRef: { value: c.destRef }, FramedVehicleJourneyRef: { DatedVehicleJourneyRef: c.journeyId }, MonitoredCall: { ExpectedDepartureTime: new Date(c.time).toISOString() } },
  })) }] } } });
  let open = ['line-query'];
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname.split('/marketplace/')[1];
    asked.push(path);
    const ok = open.some((p) => path.startsWith(p));
    return { ok, status: ok ? 200 : 403, text: async () => JSON.stringify(ok ? passes(Date.now()) : {}) };
  };
  try {
    prim.setKey('cle');
    let r = await prim.lineCalls('line:IDFM:C01', model, null);
    assert.deepEqual(asked, ['line-query'], 'une seule requête');
    assert.ok(r.calls.length > 5 && r.asked === null && r.every >= 30_000);

    open = ['estimated-timetable'];
    prim.setKey('cle');
    asked.length = 0;
    await prim.lineCalls('line:IDFM:C01', model, null);
    await prim.lineCalls('line:IDFM:C01', model, null);
    assert.deepEqual(asked, ['line-query', 'estimated-timetable', 'estimated-timetable'], 'une API refusée n\'est pas redemandée tout de suite');

    open = ['stop-monitoring'];
    prim.setKey('cle');
    asked.length = 0;
    r = await prim.lineCalls('line:IDFM:C01', model, 'stop_area:IDFM:203');
    assert.ok(asked.length <= 10, `${asked.length} requêtes en repli`);
    assert.ok(r.asked.has('stop_area:IDFM:203') && r.asked.size === 8 && r.every >= 60_000, 'moins souvent, et avec l\'arrêt regardé');
  } finally {
    globalThis.fetch = real;
    prim.setKey('');
  }
});

test('véhicules : horaires demandés à quelques arrêts seulement', () => {
  const t0 = NOW - 330_000;
  const known = new Set(['stop_area:IDFM:200', 'stop_area:IDFM:204', 'stop_area:IDFM:208', 'stop_area:IDFM:211']);
  const feed = ratpFeed([t0, NOW + 100_000], NOW).filter((c) => known.has(c.stopRef.replace('STIF:StopArea:SP:', 'stop_area:IDFM:').slice(0, -1)));
  const vs = estimateVehicles(lineModel(), feed, NOW, 'bus', known);
  const v = vs.find((x) => x.pose(NOW) && x.pose(NOW).pos[0] > LINE[1].lon);
  assert.ok(dist(v.pose(NOW).pos, [lonOf(t0, NOW), 48.85]) < 250, 'bien placé entre deux arrêts interrogés');
  const stops = v.knots.map((k) => k.stop.name);
  assert.ok(stops.includes('Arrêt F') && stops.includes('Arrêt G'), 'marque aussi les arrêts non interrogés');
});

test('véhicules : entre quels arrêts de la liste', () => {
  const t0 = NOW - 330_000;
  const [v] = estimateVehicles(lineModel(), ratpFeed([t0], NOW), NOW, 'bus');
  for (let t = NOW; t < NOW + 200_000; t += 7000) {
    const w = v.between(t);
    const at = w.from.lon + (w.to.lon - w.from.lon) * w.part;
    assert.ok(w.part >= 0 && w.part <= 1 && w.to.lon > w.from.lon);
    assert.ok(Math.abs(at - v.pose(t).pos[0]) < 0.0003, 'la liste et la carte disent la même chose');
  }
});

test('sons : chaque ambiance est complète et tient dans son fichier', () => {
  const names = Object.keys(MAP.bois);
  assert.deepEqual(Object.keys(MAP.transports), ['bus', 'tram', 'metro', 'rer', 'train']);
  for (const file of [...MOODS, 'transports']) {
    if (file !== 'transports') assert.deepEqual(Object.keys(MAP[file]), names, file);
    // Durée réelle du fichier : position du dernier bloc Ogg, en échantillons à 48 kHz.
    const ogg = readFileSync(new URL(`../src/sounds/${file}.ogg`, import.meta.url));
    const last = ogg.lastIndexOf('OggS');
    const total = Number(ogg.readBigInt64LE(last + 6)) / 48000;
    let end = 0;
    for (const [name, takes] of Object.entries(MAP[file])) {
      for (const [from, length] of takes) {
        assert.ok(from >= end, `${file}/${name} ne déborde pas sur le précédent`);
        assert.ok(length > 0.05 && length < 4, `${file}/${name} dure ${length} s`);
        end = from + length;
      }
    }
    assert.ok(end <= total, `${file} : ${end} s annoncées, ${total} s dans le fichier`);
  }
  assert.ok(names.every((n) => MAP.bulles[n].length > 0) && MAP.bois.tap.length >= 3, 'plusieurs variantes pour les sons fréquents');
});

test('sons : variantes sans répétition, transports plus discrets quand ils reviennent, silence respecté', async () => {
  const real = [globalThis.AudioContext, globalThis.OfflineAudioContext];
  const node = () => ({ gain: { value: 1 }, connect: (n) => n });
  globalThis.AudioContext = class { constructor() { this.state = 'running'; } createGain() { return node(); } createBufferSource() { return { connect: (n) => n, start() {} }; } resume() { return Promise.resolve(); } suspend() { return Promise.resolve(); } };
  globalThis.OfflineAudioContext = class { decodeAudioData(x) { return Promise.resolve(x); } };
  try {
    const p = new SoundPlayer(async (n) => ({ n }));
    const heard = [];
    p.start = (buf, [from], gain) => heard.push([buf.n, from, gain]);
    await p.prepare();
    for (let i = 0; i < 12; i++) { p.last.tap && (p.last.tap.at = 0); p.play('tap'); }
    assert.equal(heard.length, 12);
    assert.ok(heard.every((h, i) => !i || h[1] !== heard[i - 1][1]), 'jamais deux fois la même prise');
    p.play('bus'); p.play('tram');
    assert.deepEqual(heard.slice(-2).map((h) => [h[0], h[2]]), [['transports', 1], ['transports', 0.6]]);
    await p.setMood('cristal'); p.last = {}; p.play('tap');
    assert.equal(heard.at(-1)[0], 'cristal');
    const n = heard.length;
    p.silent = true; p.last = {}; p.play('tap'); p.silent = false; p.enabled = false; p.play('main'); p.enabled = true; p.play('inconnu');
    assert.equal(heard.length, n, 'rien en silencieux, ni quand les sons sont coupés');
    clearTimeout(p.timer);
  } finally { [globalThis.AudioContext, globalThis.OfflineAudioContext] = real; }
});

test('volet : suit le doigt, un cran par geste, laisse défiler la liste ouverte', () => {
  const box = (o) => ({ style: {}, dataset: {}, classList: { add() {}, remove() {} }, addEventListener() {}, ...o });
  const real = [globalThis.innerHeight, globalThis.addEventListener, globalThis.getComputedStyle];
  Object.assign(globalThis, { innerHeight: 900, addEventListener() {}, getComputedStyle: () => ({ paddingBottom: '80px' }) });
  try {
    const list = {};
    const body = box({ offsetTop: 70, scrollTop: 0, scrollHeight: 2000, clientHeight: 632, lastElementChild: { offsetTop: 0, offsetHeight: 2000 }, contains: (t) => t === list });
    const snaps = [];
    const s = new Sheet(box(), box(), body, { move() {}, settle() {}, snap: (n) => snaps.push(n) });
    s.update(0);
    assert.deepEqual(s.at, { mini: 70, low: 225, high: 702 });
    const swipe = (y0, y1, ms, target) => { s.down(200, y0, 0, target); let took = false; for (let i = 1; i <= 10; i++) took = s.drag(200, y0 + ((y1 - y0) * i) / 10, (ms * i) / 10); s.up(ms + 5); return took; };
    swipe(700, 640, 80);
    assert.equal(s.snap, 'high', 'geste vif vers le haut');
    assert.equal(swipe(600, 300, 200, list), false, 'la liste défile, le volet ne bouge pas');
    assert.equal(s.h, 702);
    body.scrollTop = 40;
    assert.equal(swipe(300, 600, 200, list), false, 'on remonte d\'abord la liste');
    body.scrollTop = 0;
    swipe(250, 640, 150, list);
    assert.equal(s.snap, 'low', 'un seul cran, même si le geste est très vif');
    swipe(700, 880, 300);
    assert.equal(s.snap, 'mini');
    swipe(850, 838, 400);
    assert.equal(s.snap, 'mini', 'petit geste lent : il revient');
    assert.deepEqual(snaps, ['high', 'low', 'mini']);
  } finally {
    [globalThis.innerHeight, globalThis.addEventListener, globalThis.getComputedStyle] = real;
  }
});

/* ---------- Supporter ---------- */

const { Supporter, RECHECK, GRACE } = await import('../src/lib/supporter.js');
const { LIVERIES, LOOKS, tint } = await import('../src/lib/looks.js');
const GONE = { status: 404, data: { error: 'ResourceNotFound', detail: 'License key not found' } };

/** Faux Polar : `answers` dit quoi répondre à chaque appel (valeur, ou 'panne' pour une absence de réseau). */
function shop(answers, saved = null) {
  const box = { t: 1e12, calls: [], saved, answers };
  box.sup = new Supporter({
    org: 'org-1',
    now: () => box.t,
    load: () => box.saved,
    save: (s) => { box.saved = s; },
    post: async (url, body) => {
      const what = url.split('/').pop();
      box.calls.push([what, body]);
      const a = box.answers[what];
      if (a === 'panne') throw new Error('réseau');
      return a;
    },
  });
  return box;
}
const ACTIVATED = { status: 200, data: { id: 'act-1', license_key: { created_at: '2026-12-01T10:00:00Z' } } };
const GRANTED = { status: 200, data: { status: 'granted', limit_activations: 3, created_at: '2026-12-01T10:00:00Z' } };

test('Supporter : une bonne clé débloque les bonus, et ils restent après un redémarrage', async () => {
  const b = shop({ activate: ACTIVATED, validate: GRANTED });
  assert.equal(b.sup.active, false);
  assert.equal(await b.sup.activate('  BUSY-1234 \n5678 '), 'ok');
  assert.deepEqual(b.calls[0][1], { key: 'BUSY-12345678', label: 'Busy Android', organization_id: 'org-1' });
  assert.ok(b.sup.active);
  assert.equal(new Date(b.sup.since).getUTCMonth(), 11);
  const again = shop({ validate: GRANTED }, b.saved);
  assert.ok(again.sup.active);
  assert.equal(await again.sup.check(), 'skip'); // déjà vérifiée aujourd'hui
  again.t += RECHECK;
  assert.equal(await again.sup.check(), 'ok');
  assert.deepEqual(again.calls[0][1], { key: 'BUSY-12345678', activation_id: 'act-1', organization_id: 'org-1' });
});

test('Supporter : chaque refus a son explication, et rien n’est enregistré', async () => {
  const say = async (answers) => { const b = shop(answers); const r = await b.sup.activate('X'); assert.equal(b.saved, null); assert.equal(b.sup.active, false); return r; };
  assert.equal(await shop({}).sup.activate('  '), 'empty');
  assert.equal(await say({ activate: GONE }), 'unknown');
  assert.equal(await say({ activate: { status: 422, data: { detail: [] } } }), 'unknown');
  assert.equal(await say({ activate: { status: 403, data: {} }, validate: GRANTED }), 'full');
  assert.equal(await say({ activate: { status: 403, data: {} }, validate: GONE }), 'unknown');
  assert.equal(await say({ activate: { status: 500, data: null } }), 'server');
  assert.equal(await say({ activate: 'panne' }), 'network');
  // Offre créée sans limite de téléphones : l'activation est refusée, mais la clé est bonne.
  const free = shop({ activate: { status: 403, data: {} }, validate: { status: 200, data: { ...GRANTED.data, limit_activations: null } } });
  assert.equal(await free.sup.activate('X'), 'ok');
  assert.ok(free.sup.active);
});

test('Supporter : fin d’abonnement nette, mais une panne ne punit personne', async () => {
  const start = async () => { const b = shop({ activate: ACTIVATED, validate: 'panne' }); await b.sup.activate('X'); return b; };
  // Sans réseau : les bonus tiennent deux semaines, pas plus, et reviennent avec le réseau.
  const off = await start();
  off.t += GRACE - 1;
  assert.equal(await off.sup.check(), 'network');
  assert.ok(off.sup.active);
  off.t += 2;
  assert.equal(off.sup.active, false);
  off.answers.validate = GRANTED;
  assert.equal(await off.sup.check(), 'ok');
  assert.ok(off.sup.active);
  // Un 404 qui ne vient pas de Polar (Wi-Fi d'hôtel, page d'erreur) ne coupe rien.
  const wifi = await start();
  wifi.t += RECHECK;
  for (const r of [{ status: 404, data: '<html>' }, { status: 404, data: null }, { status: 503, data: null }]) {
    wifi.answers.validate = r;
    assert.equal(await wifi.sup.check(), 'network');
    assert.ok(wifi.sup.active);
  }
  // Abonnement résilié : fini tout de suite. S'il est repris, tout revient.
  wifi.answers.validate = GONE;
  assert.equal(await wifi.sup.check(), 'ended');
  assert.ok(!wifi.sup.active && wifi.sup.ended);
  assert.equal(await wifi.sup.check(), 'skip');
  wifi.t += RECHECK;
  wifi.answers.validate = GRANTED;
  assert.equal(await wifi.sup.check(), 'ok');
  assert.ok(wifi.sup.active);
});

test('Supporter : retirer la clé libère le téléphone', async () => {
  const b = shop({ activate: ACTIVATED, deactivate: 'panne' });
  await b.sup.activate('X');
  assert.equal(await b.sup.release(), 'network');
  assert.ok(b.sup.active); // sans réseau, la place ne serait pas libérée : on garde la clé
  b.answers.deactivate = { status: 204, data: null };
  assert.equal(await b.sup.release(), 'ok');
  assert.equal(b.saved, null);
  assert.deepEqual(b.calls.at(-1), ['deactivate', { key: 'X', activation_id: 'act-1', organization_id: 'org-1' }]);
});

test('Supporter : toutes les livrées se construisent sur tous les véhicules', async () => {
  const { vehicleModel } = await import('../src/map/models.js');
  for (const mode of ['bus', 'tram', 'metro', 'rer', 'train']) {
    const plain = vehicleModel(mode, '#00A88F');
    for (const l of LIVERIES) {
      const m = vehicleModel(mode, '#00A88F', l.id);
      assert.equal(m.length, plain.length);
      m.cars.forEach((c, i) => {
        assert.equal(c.geometry.groups.length, 4);
        const col = c.geometry.attributes.color.array;
        assert.ok(col.every((v) => v >= 0 && v <= 1), `${mode} ${l.id}`);
        if (l.id) assert.notDeepEqual(col.slice(0, 900), plain.cars[i].geometry.attributes.color.array.slice(0, 900), `${mode} ${l.id} identique`);
      });
    }
  }
});

test('Supporter : les couleurs gardent la clarté du fond et un texte lisible', () => {
  const lum = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0); };
  for (const l of LOOKS) {
    assert.ok((lum(l.accent) + 0.05) / (lum('#17140A') + 0.05) > 7, l.name); // texte des boutons
    if (l.hue === undefined) continue;
    for (const c of ['#101113', '#2B2F36', '#F3F3F1', '#D9DDE1']) assert.ok(Math.abs(lum(tint(c, l.hue, 0.42)) - lum(c)) < 0.07, `${l.name} ${c}`);
  }
});
