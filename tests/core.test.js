import test from 'node:test';
import assert from 'node:assert/strict';
import { dist, buildGraph, nearestNode, shortestTree, pathThrough, pointAt, toLines, spread } from '../src/lib/geo.js';
import { buildLineModel, estimateVehicles, matchStop, sampleStops } from '../src/lib/vehicles.js';
import { parseSiri, parseJourneys, parsePtObjects, parseLineStops, parseDepartures, monitoringRefOf, lineRefOf, lineIdOfRef, modeOf, normLine, navitiaTime, toNavitiaTime } from '../src/api/parse.js';
import { buildSteps, status, advance, matchDeparture, lookAhead } from '../src/lib/guide.js';
import { demo } from '../src/api/demo.js';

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
  const a = nearestNode(g, [2.30, 48.85]);
  const d = nearestNode(g, [2.38, 48.83]);
  const t = shortestTree(g, d);
  const straight = dist([2.30, 48.85], [2.34, 48.85]) + dist([2.34, 48.85], [2.36, 48.84]) + dist([2.36, 48.84], [2.38, 48.83]);
  assert.ok(isFinite(t.d[a]), 'la branche D doit être atteignable');
  assert.ok(Math.abs(t.d[a] - straight) < 60, `distance ${t.d[a]} ≈ ${straight}`);
});

test('chemin amont/aval autour d\'un arrêt', () => {
  const g = buildGraph([trunk, brC, brD]);
  const s = nearestNode(g, [2.32, 48.85]);
  const t = shortestTree(g, nearestNode(g, [2.38, 48.87]));
  const p = pathThrough(g, t, s, 5000, 500);
  assert.ok(p.s0 > 1300 && p.s0 < 1600, `amont limité au terminus Alpha (${p.s0})`);
  const before = pointAt(p, p.s0 - 700).pos;
  assert.ok(before[0] < 2.32 && before[0] > 2.30, 'en amont = côté Alpha');
  const after = pointAt(p, p.s0 + 300).pos;
  assert.ok(after[0] > 2.32, 'en aval = vers Charlie');
  assert.ok(Math.abs(pointAt(p, p.s0 - 700).bearing - 90) < 5, 'cap plein est');
});

test('véhicules : avancent selon le temps restant avant le prochain arrêt', () => {
  const model = buildLineModel([trunk, brC, brD], stops.map((s) => ({ ...s })));
  const now = 1_800_000_000_000;
  const calls = [
    { journeyId: 'J1', stopId: 'stop_area:IDFM:2', destName: 'Charlie', destRef: 'STIF:StopPoint:Q:999:', time: now + 60_000 },
    { journeyId: 'J1', stopId: 'stop_area:IDFM:3', destName: 'Charlie', time: now + 600_000 },
    { journeyId: 'J2', stopRef: 'STIF:StopPoint:Q:102:', destRef: 'STIF:StopArea:SP:1:', destName: 'Alpha', time: now + 30_000 },
    { journeyId: 'J3', stopId: 'stop_area:IDFM:2', destName: 'Inconnu', time: now + 50 * 60_000 },
  ];
  const vs = estimateVehicles(model, calls, now, 'bus');
  assert.equal(vs.length, 2, 'J3 est trop loin dans le temps');
  const j1 = vs.find((v) => v.id === 'J1');
  const j2 = vs.find((v) => v.id === 'J2');
  const bravo = [2.32, 48.85], charlie = [2.38, 48.87];

  // Avant Bravo : la distance restante suit le temps restant.
  const a = j1.pose(now), b = j1.pose(now + 30_000), c = j1.pose(now + 60_000);
  assert.ok(a.pos[0] < b.pos[0] && b.pos[0] < c.pos[0], 'J1 avance vers l\'est');
  const da = dist(a.pos, bravo), db = dist(b.pos, bravo);
  assert.ok(Math.abs(da - 2 * db) < 40, `à mi-temps, mi-distance (${Math.round(da)} m puis ${Math.round(db)} m)`);
  assert.ok(dist(c.pos, bravo) < 40, 'J1 est à Bravo à l\'heure annoncée');
  assert.ok(Math.abs(a.bearing - 90) < 5, 'cap plein est');

  // Pause à l'arrêt, puis arrivée à l'heure à Charlie.
  assert.ok(dist(j1.pose(now + 70_000).pos, bravo) < 40, 'J1 marque l\'arrêt à Bravo');
  const mid = j1.pose(now + 340_000).pos;
  assert.ok(mid[0] > 2.33 && mid[0] < 2.37, 'J1 est entre Bravo et Charlie');
  assert.ok(dist(j1.pose(now + 600_000).pos, charlie) < 40, 'J1 est à Charlie à l\'heure annoncée');
  assert.equal(j1.pose(now + 600_000 + 120_000), null, 'sans nouvelle donnée, le véhicule disparaît');

  // J2 va vers Alpha : il arrive de l'est.
  const q0 = j2.pose(now);
  assert.ok(q0.pos[0] > 2.32, 'J2 arrive de l\'est');
  assert.ok(Math.abs(q0.bearing - 270) < 5, 'J2 roule vers l\'ouest');
});

test('véhicules : pause aux arrêts intermédiaires en remontant la ligne', () => {
  const model = buildLineModel([trunk, brC], stops.slice(0, 3).map((s) => ({ ...s })));
  const now = 1_800_000_000_000;
  // Le bus arrive à Charlie dans 15 min ; il doit passer par Bravo avant.
  const [v] = estimateVehicles(model, [{ journeyId: 'X', stopId: 'stop_area:IDFM:3', destName: 'Gare de Charlie', time: now + 900_000 }], now, 'bus');
  const along = v.along.map((x) => x.stop.name);
  assert.deepEqual(along.slice(0, 3), ['Alpha', 'Bravo', 'Gare de Charlie']);
  // Cherche un moment où il est arrêté à Bravo (position identique pendant plusieurs secondes).
  let stopped = 0;
  for (let t = now; t < now + 900_000; t += 1000) {
    const p = v.pose(t).pos, q = v.pose(t + 1000).pos;
    if (dist(p, q) < 0.5 && dist(p, [2.32, 48.85]) < 40) stopped++;
  }
  assert.ok(stopped >= 10 && stopped <= 16, `arrêt à Bravo pendant ~15 s (${stopped} s)`);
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
    { id: 'stop_point:IDFM:2', name: 'A', coord: { lon: '2.1', lat: '48.1' }, stop_area: { id: 'stop_area:IDFM:9', name: 'A', coord: { lon: '2.1', lat: '48.1' } } },
  ] }]);
  assert.equal(areas.length, 1);
  assert.deepEqual(areas[0].pointIds, ['stop_point:IDFM:1', 'stop_point:IDFM:2']);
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

test('mode démo : passages cohérents et véhicules en mouvement', async () => {
  const { lines } = await demo.search('');
  assert.equal(lines.length, 4);
  for (const line of lines) {
    const det = await demo.lineDetails(line.id);
    const model = buildLineModel(det.lines, det.stops);
    const now = Date.now();
    const calls = await demo.lineCalls(line.id);
    assert.ok(calls.every((c) => c.time >= now - 1000), 'aucun passage dans le passé');
    const vs = estimateVehicles(model, calls, now, line.mode);
    assert.ok(vs.length >= 2, `${line.code} : ${vs.length} véhicules`);
    // Un véhicule peut être à l'arrêt pendant la fenêtre observée : il suffit que l'un d'eux avance.
    const moves = (v) => { const a = v.pose(now), b = v.pose(now + 40_000); return a && b && dist(a.pos, b.pos) > 20; };
    assert.ok(vs.some(moves), `${line.code} : le véhicule bouge`);
    // Voitures d'une rame : espacées comme demandé, même au-delà du terminus.
    const [front, back] = vs[0].poses(now, [300, -300]);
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
