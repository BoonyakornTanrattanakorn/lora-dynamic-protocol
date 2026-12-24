// sim.js: one step() = one cycle; runFlight() = a whole flight, replayable with injected faults. No DOM.
import { DEFAULTS, SCRIPTS } from './config.js';
import { sensitivity, packetsPerCycle, airtime, Rocket, Ground } from './protocol.js';
import { flyTrack, flightAt } from './flight.js';
import { meanLink, makeChannel, fastFade } from './channel.js';
import { stream } from './random.js';

const TRACK_KEYS = ['apogeeM', 'burnS', 'dryKg', 'diaMm', 'launchDeg', 'drogueMs', 'mainMs', 'mainAltM', 'windMs', 'gust'];
let cached = { key: null, track: null };
export function getTrack(c) {                    // the seed only matters when there are gusts
  const key = JSON.stringify([...TRACK_KEYS.map(k => c[k]), c.gust ? c.seed : 0]);
  if (cached.key !== key) cached = { key, track: flyTrack(c) };
  return cached.track;
}

export function createSim(params = {}) {
  const c = { ...DEFAULTS, ...params }, adaptive = c.mode === 'adaptive';
  const track = getTrack(c), channel = makeChannel(c);
  const rocket = new Rocket(c), ground = new Ground(c);
  const n = c.ladder.map(sf => packetsPerCycle(sf, c));
  const totalS = c.padS + track.landT + c.tailS;
  // With every random part off, a packet arrives exactly when it has margin.
  const certain = !(c.fastFading || c.slowSd || c.noiseSd || c.measSd || c.nullChance || c.burstChance);
  let i = 0;

  // inject: { dropReport, dropData, force, lossData, lossReport }. The last two replace the channel.
  function step(inject = {}) {
    const cycle = i++, t = cycle * c.cycleS;
    const force = inject.force === undefined ? undefined : Math.min(inject.force, c.ladder.length - 1);
    const state = flightAt(track, t, c), link = meanLink(state, c), ch = channel(cycle, state.phase);
    const rssi = link.meanDbm + ch.slow - ch.nullLoss;
    const p = adaptive ? rocket.p : c.mode, sf = c.ladder[p];
    const header = adaptive ? rocket.header() : { p, prev: p, confirmed: true, miss: 0 };
    const listen = adaptive ? ground.listenSet() : [p], inSync = listen.includes(p);
    const sens = sensitivity(sf, c), margin = rssi - ch.noiseDown - sens;
    const reportMargin = rssi + c.uplinkOffsetDb - ch.noiseUp - sens;
    const arrives = (r, m, loss) => {
      const x = r(), fade = c.fastFading ? fastFade(r, c.ricianK) : 0;
      if (loss !== undefined) return x >= loss;
      return certain ? m >= 0 : x < 1 / (1 + Math.exp(-2 * (m + fade)));
    };
    const rData = stream(c.seed, cycle, 1), rReport = stream(c.seed, cycle, 2);
    const packets = Array.from({ length: n[p] }, (_, k) => {
      const got = arrives(rData, margin, inject.lossData);
      if (!inSync) return 'wrong-sf';
      if (inject.dropData) return 'lost';
      if (k === 0 && listen.length > 1) return 'scan';        // assume scanning costs the first packet
      return got ? 'ok' : 'lost';
    });
    const received = packets.filter(x => x === 'ok').length;
    let report = 'none', request = null;
    const events = [], wasSilent = ground.silent;
    if (adaptive) {
      request = ground.endCycle(received ? header : null, rssi - ch.noiseDown + ch.measErr, force);
      const got = arrives(rReport, reportMargin, inject.lossReport) && !inject.dropReport;
      if (request !== null) report = got ? 'ok' : 'lost';
      rocket.endCycle(report === 'ok' ? request : null);
      const trial = !header.confirmed, dead = report !== 'ok' && header.miss + 1 >= c.missLimit;
      if (report === 'ok') {
        if (request !== p) events.push(trial ? 'trial-rejected' : 'switch');
        else if (trial) events.push('confirmed');
      } else {
        if (request !== null && request !== p) events.push('request-lost');
        if (trial) events.push('trial-failed');
        if (dead && p !== 0) events.push('rocket-home');
      }
      if (wasSilent < c.missLimit && ground.silent >= c.missLimit) events.push('ground-home');
    }
    return {
      cycle, t, phase: state.phase, x: state.x, h: state.h, v: state.v,
      link, ch, rssi, margin, reportMargin, p, sf, header, listen, inSync, packets, received,
      request, report, events, inject,
      next: adaptive ? rocket.p : p, nextListen: adaptive ? ground.listenSet() : [p],
    };
  }
  return { c, n, track, totalS, cycles: Math.ceil(totalS / c.cycleS), rocket, ground, step };
}

// injections: { [cycle]: inject }. script: a key of SCRIPTS, or null.
export function runFlight(params = {}, injections = {}, script = null) {
  const s = script ? SCRIPTS[script] : null, sim = createSim(params);
  const rows = Array.from({ length: s ? s.cycles : sim.cycles },
    (_, i) => sim.step({ ...s?.all, ...s?.inject[i], ...injections[i] }));
  return { c: sim.c, n: sim.n, track: sim.track, rows, stats: summarize(rows, sim.c) };
}

export function summarize(rows, c) {
  let packets = 0, sent = 0, silent = 0, longest = 0, switches = 0, apart = 0;
  for (const r of rows) {
    packets += r.received; sent += r.packets.length;
    silent = r.received ? 0 : silent + 1; longest = Math.max(longest, silent);
    if (r.next !== r.p) switches++;
    if (!r.inSync) apart++;
  }
  return { packets, sent, longestBlackoutS: longest * c.cycleS, switches, cyclesApart: apart };
}

// Same seed, every mode. Ignores injected faults.
export const compareModes = params => ['adaptive', ...(params.ladder ?? DEFAULTS.ladder).keys()].map(mode => ({
  mode, ...runFlight({ ...params, mode }).stats }));

// Packet and REPORT positions in a cycle, in seconds from its start, for drawing to scale.
export function cycleLayout(sf, c) {
  const data = airtime(sf, c.payload, c), report = airtime(sf, c.reportBytes, c);
  return { dataS: data, reportS: report, reportAt: c.cycleS - c.guardS - report,
           starts: Array.from({ length: packetsPerCycle(sf, c) }, (_, k) => c.guardS + k * (data + c.gapS)) };
}
