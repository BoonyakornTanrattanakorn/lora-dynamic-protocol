import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explain, EVENT_LABELS } from '../js/explain.js';
import { runFlight } from '../js/sim/sim.js';
import { RANDOMNESS, FLIGHTS, SCRIPTS } from '../js/sim/config.js';
import { rng } from '../js/sim/random.js';

const check = (run, tag) => {
  for (const row of run.rows) {
    const s = explain(row, run.c), at = `${tag} cycle ${row.cycle}: ${s}`;
    assert.ok(s.length > 20, at);
    assert.doesNotMatch(s, /undefined|NaN|null|Infinity|\[object|\.\.| {2}/, at);
    assert.ok(s.endsWith('.'), at);
    assert.ok(s.split(/\. (?=[A-Z])/).length <= 2, at);
    if (row.reportDropped) assert.match(s, /REPORT .*lost on command/, at);
    if (!row.reportDropped && !row.dropped.includes(true)) assert.doesNotMatch(s, /on command/, at);
    if (!row.inSync) assert.match(s, /not hearing each other/, at);
  }
};

test('every event type has a label and appears with text', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const run = runFlight({ ...RANDOMNESS.harsh, randomness: 'harsh', seed, rule9: seed % 2 === 0 });
    check(run, `harsh ${seed}`);
    run.rows.forEach(r => r.events.forEach(e => seen.add(e)));
  }
  assert.deepEqual([...seen].sort(), Object.keys(EVENT_LABELS).sort());
});

test('varied settings with random faults never give broken text', () => {
  const ladders = [[11, 9, 8, 7], [12, 10, 7], [12, 7], [10, 9], [9]];
  let rows = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const r = rng(seed), pick = a => a[Math.floor(r() * a.length)];
    const ladder = pick(ladders), name = pick(Object.keys(RANDOMNESS));
    const faults = {};
    for (let i = 0; i < 80; i++) faults[Math.floor(r() * 250)] = pick([
      { dropReport: true }, { dropData: true }, { force: Math.floor(r() * ladder.length) }, { dropData: true, dropReport: true },
      { dropData: 0.25 }, { dropData: 0.75, dropReport: 0.5 }]);
    const run = runFlight({ ...RANDOMNESS[name], randomness: name, seed, ladder, ...pick(Object.values(FLIGHTS)),
      cycleS: pick([0.5, 1, 2]), missLimit: pick([1, 2, 3, 5]), rule9: r() < 0.7, txDbm: pick([22, 0, -15]),
      mode: r() < 0.15 ? 0 : 'adaptive' }, faults);
    check(run, `seed ${seed}`);
    rows += run.rows.length;
  }
  assert.ok(rows > 5000);
});

const calm = { ...RANDOMNESS.off, randomness: 'off' };
const script = (name, extra = {}) => {
  const run = runFlight({ ...calm, ...extra }, {}, name);
  check(run, name);
  return run.rows.map(r => explain(r, run.c));
};

test('scripted scenarios read as expected', () => {
  for (const name of Object.keys(SCRIPTS)) { script(name); script(name, { rule9: true }); }
  const lost = script('lost-request', { rule9: true });
  assert.equal(lost[0], 'The REPORT asking for SF7 was lost on command, so the rocket stays on SF11 (missed REPORT 1 of 3). Next cycle the ground station listens on SF7 and SF11, so it will still hear the rocket.');
  assert.match(script('lost-request', { rule9: false })[0], /listens only on SF7 while the rocket is on SF11/);
  assert.match(script('lost-confirmation', { rule9: true })[1], /confirming SF7.*trial fails.*SF11/);
  assert.ok(script('uplink-dies').some(s => /goes back to HOME \(SF11\)/.test(s)));
  assert.match(script('blackout')[4], /Both sides give up after 3 cycles/);
});

test('a partial loss blames the command only for what it killed', () => {
  const run = runFlight({ ...calm, mode: 3 }, Object.fromEntries(Array.from({ length: 5 }, (_, i) => [100 + i, { dropData: 0.5 }])));
  for (const row of run.rows.slice(100, 105)) {
    const n = row.dropped.filter(Boolean).length;
    assert.ok(n > 0 && n < row.packets.length);
    assert.match(explain(row, run.c), new RegExp(`\\(${n} lost on command`));
  }
});
