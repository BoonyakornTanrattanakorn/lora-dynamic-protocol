// core.test.mjs: airtime, protocol, flight, channel and whole-simulation checks. Run with `node --test`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, RANDOMNESS, FLIGHTS, SCRIPTS } from '../js/sim/config.js';
import { airtime, sensitivity, packetsPerCycle, ldroOn, Rocket, Ground } from '../js/sim/protocol.js';
import { rng } from '../js/sim/random.js';
import { atmosphere, flyTrack, flightAt } from '../js/sim/flight.js';
import { freeSpaceLoss, horizon, curvatureLoss, reflectionLoss, meanLink, monopoleGain } from '../js/sim/channel.js';
import { createSim, runFlight, compareModes, getTrack } from '../js/sim/sim.js';

const D = DEFAULTS;
const near = (actual, expected, tol, what = '') =>
  assert.ok(Math.abs(actual - expected) <= tol, `${what} ${actual} is not within ${tol} of ${expected}`);
const json = JSON.stringify;            // treats -0 and 0 alike, which is what "same rows" means

test('airtime, packets per cycle and sensitivity', () => {
  for (const [sf, ms, n, sens] of [[11, 205.8, 4, -128.5], [9, 61.7, 14, -123.5], [8, 33.4, 25, -121.0], [7, 18.0, 45, -118.5]]) {
    near(airtime(sf, 32, D) * 1000, ms, 0.05, `SF${sf} airtime`);
    assert.equal(packetsPerCycle(sf, D), n, `SF${sf} packets`);
    near(sensitivity(sf, D), sens, 0.05, `SF${sf} sensitivity`);
  }
  near(airtime(12, 32, { ...D, bwHz: 125e3 }), 1.81, 0.005);
  const noCrc = { ...D, crc: false };
  assert.equal(airtime(7, 32, noCrc), airtime(7, 32, D));
  assert.equal(airtime(11, 32, noCrc), airtime(11, 32, D));
  near(airtime(9, 32, noCrc) * 1000, 56.6, 0.05);
});

test('low data rate optimisation switches on only for long symbols', () => {
  const on = [];
  for (const bwHz of [125e3, 250e3, 500e3]) for (let sf = 7; sf <= 12; sf++)
    if (ldroOn(sf, { ...D, bwHz })) on.push(`${sf}/${bwHz / 1000}`);
  assert.deepEqual(on, ['11/125', '12/125', '12/250']);
});

test('the scripted scenarios follow their expected SFs', () => {
  for (const [name, s] of Object.entries(SCRIPTS)) {
    const { rows } = runFlight({ rule9: true }, {}, name);
    assert.equal(rows.length, s.cycles);
    assert.deepEqual(rows.slice(0, s.expect.length).map(r => r.sf), s.expect, name);
    assert.ok(rows.every(r => r.inSync), name);
  }
});

test('without rule 9, the default, a lost request leaves the two ends apart for three cycles', () => {
  assert.equal(D.rule9, false);
  const run = runFlight({}, {}, 'lost-request');
  assert.equal(run.stats.cyclesApart, 3);
});

// Drives the two state machines directly: much faster than the whole simulation.
function agreement(seed, cycles, missLimit, lossData, lossReport, rule9 = true) {
  const c = { ...D, missLimit, rule9 }, rocket = new Rocket(c), ground = new Ground(c), r = rng(seed);
  let apart = 0;
  for (let i = 0; i < cycles; i++) {
    const header = rocket.header();
    const inSync = ground.listenSet().includes(rocket.p);
    if (!inSync) apart++;
    const heard = r() >= lossData && inSync;
    const force = r() < 0.7 ? Math.floor(r() * c.ladder.length) : undefined;
    const request = ground.endCycle(heard ? header : null, -135 + 40 * r(), force);
    const got = r() >= lossReport && request !== null;
    rocket.endCycle(got ? request : null);
  }
  return apart;
}
const LOSSES = [[0.1, 0.1], [0.3, 0.3], [0.5, 0.5], [0.98, 0.98], [0, 0.7], [0.7, 0], [0.1, 0.98], [0.98, 0.1]];

test('the ground always listens on the SF the rocket is using (224,000 random cycles)', () => {
  let seed = 1;
  for (const missLimit of [1, 2, 3, 5]) for (const [d, u] of LOSSES)
    assert.equal(agreement(seed++, 7000, missLimit, d, u), 0, `missLimit ${missLimit}, loss ${d}/${u}`);
  assert.ok(agreement(1, 7000, 3, 0.3, 0.3, false) > 0, 'without rule 9 they should drift apart');
});

test('agreement also holds through the whole simulation', () => {
  const sim = createSim({ rule9: true }), r = rng(7);
  for (let i = 0; i < 3000; i++) {
    const [lossData, lossReport] = LOSSES[Math.floor(i / 50) % LOSSES.length];
    const row = sim.step({ lossData, lossReport, force: Math.floor(r() * 4) });
    assert.ok(row.inSync, `cycle ${i}`);
  }
});

test('rule 2: the requested SF itself must have had the margin every time', () => {
  const ground = new Ground(D), header = { p: 0, prev: 0, confirmed: true, miss: 0 };
  // Margin for SF9, SF9, then SF7: only SF9 has had it three times in a row.
  assert.deepEqual([-112, -112, -100].map(signal => ground.endCycle(header, signal)), [0, 0, 1]);
});

test('rule 2 holds for random signals and silences', () => {
  const r = rng(3), ground = new Ground(D);
  let heard = [], p = 0, confirmed = true, prev = 0, ups = 0;
  for (let i = 0; i < 100000; i++) {
    if (r() < 0.1) { ground.endCycle(null); heard = []; continue; }
    const signal = -130 + 30 * r() + (i % 40 < 20 ? 8 : 0);
    heard.push(signal);
    const request = ground.endCycle({ p, prev, confirmed, miss: 0 }, signal);
    if (request > p) {
      ups++;
      const last = heard.slice(-D.upCycles);
      assert.equal(last.length, D.upCycles);
      assert.ok(last.every(s => s - sensitivity(D.ladder[request], D) >= D.upDb), `cycle ${i}`);
    }
    confirmed = request === p; prev = p; p = request;
  }
  assert.ok(ups > 100, 'the test should see many speed-ups');
});

test('standard atmosphere density', () => {
  for (const [h, rho] of [[0, 1.2250], [11000, 0.36392], [20000, 0.088035], [30000, 0.018012]])
    near(atmosphere(h).rho / rho, 1, 0.002, `density at ${h} m`);
});

test('every flight preset reaches its apogee, lands under the main, and time only moves forward', () => {
  for (const [name, preset] of Object.entries(FLIGHTS)) {
    const c = { ...D, ...preset }, track = flyTrack(c);
    assert.ok(track.ok, name);
    near(track.apogeeM / preset.apogeeM, 1, 0.01, name);
    assert.ok(track.T.every((t, i) => !i || t >= track.T[i - 1]), `${name}: time order`);
    const i = track.T.length - 1 - 50;            // about 5 s before touchdown
    near((track.H[i] - track.H[i + 40]) / (track.T[i + 40] - track.T[i]), c.mainMs, 0.1 * c.mainMs, `${name}: descent`);
    assert.equal(flightAt(track, c.padS + track.landT + 1, c).phase, 'landed');
    assert.equal(flightAt(track, 0, c).phase, 'pad');
  }
});

test('with next to no drag the coast matches free flight under gravity', () => {
  const c = { ...D, diaMm: 1, dryKg: 200, apogeeM: 3000, launchDeg: 90, burnS: 3, gust: 0 }, track = flyTrack(c);
  const i = track.T.findIndex(t => t >= c.burnS + 0.1);
  near(track.H[i] + track.V[i] ** 2 / (2 * 9.80665), 3000, 15);
});

test('default flight, golden values', () => {
  const track = getTrack(D);
  near(track.apogeeT, 38.98, 0.05, 'time to apogee');
  near(track.landT, 340.66, 0.5, 'flight time');
  near(track.landX, 4987, 5, 'landing distance');
  near(track.maxMach, 2.544, 0.005, 'Mach');
  near(track.impulse, 36704, 20, 'impulse');
  near(track.liftoffTW, 15.32, 0.02, 'thrust to weight');
  assert.equal(createSim().cycles, Math.ceil((D.padS + track.landT + D.tailS) / D.cycleS));
});

test('free-space loss and radio horizon', () => {
  near(freeSpaceLoss(10, 915), 111.7, 0.05);
  near(horizon(2, 0.3), 8100, 50);
  near(horizon(10, 0.3), 15300, 50);
});

test('ground loss is finite, never negative, and has no jump at the horizon', () => {
  const heights = [0.3, 2, 10, 100, 500, 3000, 50000];
  for (const f of [137, 433, 915, 1020]) for (const h1 of heights) for (const h2 of heights) {
    for (let d = 1; d <= 300000; d *= 1.3) {
      for (const loss of [curvatureLoss(d, h1, h2, f), reflectionLoss(d, h1, h2, f)])
        assert.ok(Number.isFinite(loss) && loss >= 0, `${loss} at d=${d} h=${h1},${h2} f=${f}`);
    }
  }
  for (const [h1, h2] of [[2, 0.3], [10, 0.3], [10, 2], [10, 100], [100, 100]]) {
    const ground = d => Math.max(curvatureLoss(d, h1, h2, 915), reflectionLoss(d, h1, h2, 915));
    const far = horizon(h1, h2);
    for (let d = far - 3000; d < far + 3000; d += 50)
      near(ground(Math.max(50, d + 50)), ground(Math.max(50, d)), d > 500 ? 1 : 30, `h=${h1},${h2} d=${d}`);
  }
});

test('a higher ground antenna helps after landing, and a flat Earth has no horizon', () => {
  const state = { x: 9500, h: 0, antM: 0.3, phase: 'landed' };
  const loss = [2, 10, 50, 200].map(gsHeightM => meanLink(state, { ...D, gsHeightM }).ground);
  assert.ok(loss.every((v, i) => !i || v < loss[i - 1]), loss.join(' '));
  const c = { ...D, gsHeightM: 2 }, far = { ...state, x: 20000 };
  const round = meanLink(far, c), flat = meanLink(far, { ...c, curvature: false });
  assert.ok(round.beyondHorizon && !flat.beyondHorizon && flat.horizonM === Infinity);
  assert.ok(flat.ground < round.ground);
});

test('two monopoles give +6 dB side-on, -6 dB end-on, and never more', () => {
  near(monopoleGain(0, 3), 3, 1e-9);
  near(monopoleGain(1, 3), -3, 1e-9);
  near(monopoleGain(-1, 3), -3, 1e-9);
  near(10 * Math.log10((10 ** (monopoleGain(Math.SQRT1_2, 3) / 10) - 10 ** -0.3) / (10 ** 0.3 - 10 ** -0.3)), -4.0, 0.05); // textbook pattern at 45 degrees
  for (let x = -1; x < 1; x += 0.01) assert.ok(monopoleGain(x, 3) <= 3 && monopoleGain(x, 3) >= -3 - 1e-9);
  const total = (state, c = D) => { const l = meanLink(state, c); return l.antRocket + l.antGround; };
  const side = { phase: 'descent', x: 9500, h: D.gsHeightM, antM: D.gsHeightM, axis: [0, 1] }, over = { phase: 'ascent', x: -500, h: 5000, antM: 5000, axis: [0, 1] };
  near(total(side), 6, 1e-6, 'side-on');
  near(total(over), -6, 1e-6, 'overhead');
  near(total({ ...over, axis: [1, 0] }), 0, 1e-6, 'overhead, but flying level');
  near(meanLink(side, D).meanDbm - meanLink(side, { ...D, antennaSwingDb: 0 }).meanDbm, 6, 1e-6);
  assert.equal(total(over, { ...D, antennaSwingDb: 0 }), 0);
  for (const r of runFlight().rows) {
    assert.ok(Math.abs(r.link.antRocket + r.link.antGround) <= 6 + 1e-9, `cycle ${r.cycle}`);
    if (r.phase === 'landed') assert.equal(r.link.antRocket, 0);
  }
});

const off = { ...RANDOMNESS.off, randomness: 'off' };

test('the same seed always gives the same flight', () => {
  assert.equal(json(runFlight({ seed: 5 }).rows), json(runFlight({ seed: 5 }).rows));
  assert.notEqual(json(runFlight({ seed: 5 }).rows), json(runFlight({ seed: 6 }).rows));
});

test('with randomness off the seed changes nothing, and packets arrive exactly when there is margin', () => {
  const [a, b] = [1, 2].map(seed => runFlight({ ...off, seed }).rows);
  assert.equal(json(a), json(b));
  for (const r of a.filter(r => r.inSync))
    assert.ok(r.packets.every(x => x === 'scan' || (x === 'ok') === (r.margin >= 0)), `cycle ${r.cycle}`);
});

test('a fault changes nothing before its cycle', () => {
  const base = runFlight().rows;
  for (const k of [0, 40, 200]) {
    const rows = runFlight({}, { [k]: { dropData: true, dropReport: true } }).rows;
    assert.equal(json(rows.slice(0, k)), json(base.slice(0, k)));
    assert.notEqual(json(rows[k]), json(base[k]));
  }
});

test('every mode sees the same link and channel in each cycle', () => {
  const runs = ['adaptive', ...D.ladder.keys()].map(mode => runFlight({ mode }).rows);
  for (const rows of runs.slice(1))
    assert.equal(json(rows.map(r => [r.link, r.ch])), json(runs[0].map(r => [r.link, r.ch])));
});

// Regression only: these are what the code gives today. Re-read them after a deliberate model change.
test('frozen totals for the default flight, seed 1', () => {
  const totals = more => compareModes({ seed: 1, ...more }).map(r => [r.mode, r.packets, r.sent, r.longestBlackoutS, r.switches, r.cyclesApart]);
  assert.deepEqual(totals(), [
    ['adaptive', 16572, 17055, 90, 2, 0],
    [0, 1484, 1844, 90, 0, 0],
    [1, 5194, 6454, 90, 0, 0],
    [2, 9275, 11525, 90, 0, 0],
    [3, 16695, 20745, 90, 0, 0],
  ]);
  assert.deepEqual(totals({ antennaSwingDb: 0, gsHeightM: 10 }), [      // same gain in all directions, higher ground antenna
    ['adaptive', 16712, 17055, 3, 2, 0],
    [0, 1629, 1844, 3, 0, 0],
    [1, 5194, 6454, 90, 0, 0],
    [2, 9275, 11525, 90, 0, 0],
    [3, 16695, 20745, 90, 0, 0],
  ]);
});

test('a commanded share loses a superset of a smaller one and leaves the channel alone', () => {
  const inject = f => Object.fromEntries(Array.from({ length: 40 }, (_, i) => [50 + i, { dropData: f, dropReport: f }]));
  const base = runFlight({ mode: 3 }).rows;
  let before = base.map(r => r.dropped);
  for (const f of [0.01, 0.25, 0.5, 0.75, 0.99, true]) {
    const rows = runFlight({ mode: 3 }, inject(f)).rows;     // a fixed SF keeps the runs comparable
    assert.equal(json(rows.map(r => [r.link, r.ch])), json(base.map(r => [r.link, r.ch])));
    rows.forEach((r, i) => {
      assert.ok(before[i].every((d, k) => !d || r.dropped[k]), `${f} cycle ${i}`);
      r.packets.forEach((p, k) => assert.equal(p, r.dropped[k] ? 'lost' : base[i].packets[k], `${f} cycle ${i}`));
    });
    before = rows.map(r => r.dropped);
  }
  assert.ok(before.slice(50, 90).every(d => d.every(Boolean)));
});

test('a commanded share hits about that many packets and REPORTs, and only those that could arrive', () => {
  const faults = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [i, { dropData: 0.25, dropReport: 0.25 }]));
  const rows = runFlight({}, faults).rows.slice(0, 300);
  const dropped = rows.flatMap(r => r.dropped), sent = rows.filter(r => r.request !== null);
  near(dropped.filter(Boolean).length / dropped.length, 0.25, 0.03);
  near(sent.filter(r => r.reportDropped).length / sent.length, 0.25, 0.08);
  for (const r of rows) {
    assert.ok(!r.reportDropped || r.report === 'lost');
    assert.ok(r.inSync || !r.dropped.includes(true));
  }
});
