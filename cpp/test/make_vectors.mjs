// Writes vectors.txt from the reference model, for test_vectors.cpp. Run: node make_vectors.mjs
import { writeFileSync } from 'node:fs';
import { airtime, sensitivity, packetsPerCycle, minCycle, Rocket, Ground } from '../../web/js/sim/protocol.js';
import { DEFAULTS } from '../../web/js/sim/config.js';
import { rng } from '../../web/js/sim/random.js';

const r = rng(12345), pick = a => a[Math.floor(r() * a.length)];
const out = [];

// P sf bwHz cr preamble payload reportBytes crc implicit ldro nf cycleS guardS gapS | airData airReport sensitivity packets minCycle
const ldro = ['auto', 'on', 'off'];
// The exact LoRa bandwidths: 10.4, 20.8 and 41.7 kHz are thirds and sixths, not the rounded labels.
const bandwidths = [7812.5, 125000 / 12, 15625, 125000 / 6, 31250, 125000 / 3, 62500, 125e3, 250e3, 500e3];
for (let i = 0; i < 900; i++) {
  const c = {
    ...DEFAULTS, bwHz: pick(bandwidths), cr: pick([1, 2, 3, 4]), preamble: pick([6, 8, 12, 16]),
    payload: pick([7, 12, 32, 64, 128, 255]), reportBytes: pick([5, 8, 16]), crc: r() < 0.5, implicitHeader: r() < 0.3,
    ldro: pick(ldro), noiseFigureDb: pick([3, 6, 9]), cycleS: pick([0.5, 1, 2, 5, 30, 120, 600]), guardS: pick([0.005, 0.01, 0.02]),
    gapS: pick([0, 0.003, 0.01]),
  };
  if (i < 6) Object.assign(c, DEFAULTS);
  const sf = i < 6 ? 7 + i : pick([7, 8, 9, 10, 11, 12]);
  out.push(['P', sf, c.bwHz, c.cr, c.preamble, c.payload, c.reportBytes, +c.crc, +c.implicitHeader, ldro.indexOf(c.ldro),
    c.noiseFigureDb, c.cycleS, c.guardS, c.gapS, airtime(sf, c.payload, c), airtime(sf, c.reportBytes, c),
    sensitivity(sf, c), packetsPerCycle(sf, c), minCycle(sf, c)].join(' '));
}

// T missLimit upCycles upDb downDb rule9 profiles ladder...
// then one line per cycle: heard signal*8 got force | request p prev confirmed miss listenMask
// Both modes are named on every trace: the vectors must not depend on the model's default.
const traces = [
  { rule9: true }, { rule9: false }, { rule9: true, missLimit: 1 }, { rule9: false, missLimit: 2, upCycles: 1 },
  { rule9: true, missLimit: 5, upCycles: 5 }, { rule9: true, ladder: [12, 11, 10, 9, 8, 7] },
  { rule9: false, ladder: [12, 10, 7], upDb: 6, downDb: 6 }, { rule9: false, ladder: [9] },
];
for (const [n, more] of traces.entries()) {
  const c = { ...DEFAULTS, ...more }, rocket = new Rocket(c), ground = new Ground(c), N = c.ladder.length;
  out.push(['T', c.missLimit, c.upCycles, c.upDb, c.downDb, +c.rule9, N, ...c.ladder].join(' '));
  let level = -110 * 8, lossData = 0, lossReport = 0, forcing = 0;
  for (let i = 0; i < 900; i++) {
    if (i % 25 === 0) {                        // a new stretch of weather
      lossData = pick([0, 0, 0.1, 0.5, 0.98]); lossReport = pick([0, 0, 0.1, 0.5, 0.98]); forcing = pick([0, 0, 0, 0.7]);
    }
    level = Math.max(-140 * 8, Math.min(-85 * 8, level + Math.round((r() - 0.5) * 80)));
    // Eighths of a dB are exact in binary, so both languages compare exactly the same numbers.
    const signal8 = level + Math.round((r() - 0.5) * 24);
    for (const sf of c.ladder) for (const db of [c.upDb, c.downDb])
      if (Math.abs(signal8 / 8 - sensitivity(sf, c) - db) < 1e-9) throw new Error('case on a threshold');
    const header = rocket.header();
    const heard = r() >= lossData && ground.listenSet().includes(rocket.p);
    const force = r() < forcing ? Math.floor(r() * N) : undefined;
    const request = ground.endCycle(heard ? header : null, signal8 / 8, force);
    const got = r() >= lossReport && request !== null;
    rocket.endCycle(got ? request : null);
    out.push([+heard, signal8, +got, force ?? -1, request ?? -1, rocket.p, rocket.prev, +rocket.confirmed,
      Math.min(rocket.miss, 255), ground.listenSet().reduce((m, p) => m | (1 << p), 0)].join(' '));
  }
}
writeFileSync(new URL('vectors.txt', import.meta.url), out.join('\n') + '\n');
