import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lossGroups, recovery } from '../js/recovery.js';
import { runFlight } from '../js/sim/sim.js';
import { RANDOMNESS, FLIGHTS, SCRIPTS } from '../js/sim/config.js';
import { rng } from '../js/sim/random.js';

const calm = { ...RANDOMNESS.off, randomness: 'off' };
const lose = (from, n, inject) => Object.fromEntries(Array.from({ length: n }, (_, i) => [from + i, inject]));
const story = (params, faults, script = null) => {
  const run = runFlight(params, faults, script);
  return { run, ...recovery(run.rows, run.c, lossGroups(faults)[0]) };
};
const text = s => s.steps.map(x => x.text).join(' ');

const check = (run, group, tag) => {
  const { steps, recoveredAt } = recovery(run.rows, run.c, group);
  const at = `${tag} ${JSON.stringify(group)}: ${steps.map(s => `${s.cycle} ${s.text}`).join(' | ')}`;
  assert.ok(group.from >= run.rows.length || steps.length, at);
  assert.ok(steps.length <= 12, at);
  steps.forEach((s, i) => {
    assert.ok(['loss', 'protocol', 'contact', 'recovered'].includes(s.kind), at);
    assert.ok(Number.isInteger(s.cycle) && s.cycle >= group.from && s.cycle < run.rows.length, at);
    assert.ok(!i || s.cycle > steps[i - 1].cycle, at);
    assert.ok(s.text.length > 20 && s.text.endsWith('.'), at);
    assert.doesNotMatch(s.text, /undefined|NaN|null|Infinity|\[object|\.\.| {2}|—/, at);
  });
  if (recoveredAt !== null) {
    const row = run.rows[recoveredAt];
    assert.ok(recoveredAt > group.from && row.received > 0 && (run.c.mode !== 'adaptive' || row.report === 'ok'), at);
  }
};

test('losses are grouped into runs of neighbouring cycles', () => {
  assert.deepEqual(lossGroups({ 9: { dropData: true }, 3: { dropReport: 0.5 }, 4: { dropData: 0.25 },
    5: { force: 1 }, 10: { dropReport: true, force: 0 } }), [{ from: 3, to: 4 }, { from: 9, to: 10 }]);
  assert.deepEqual(lossGroups({}), []);
});

test('five lost cycles in cruise: both go HOME, then climb back', () => {
  const s = story({}, lose(60, 5, { dropData: true, dropReport: true }));
  assert.match(s.steps[0].text, /^All 45 DATA packets on SF7 are lost on command\./);
  assert.match(text(s), /missed REPORT.*both sides give up.*losses end.*get through again.*back on SF7/);
  assert.equal(s.recoveredAt, 65);
  assert.equal(s.steps.at(-1).kind, 'recovered');
});

test('one lost REPORT costs one cycle and no SF change', () => {
  const s = story({}, lose(60, 1, { dropReport: true }));
  assert.equal(s.recoveredAt, 61);
  assert.match(s.steps.at(-1).text, /very next cycle\. The rocket stayed on SF7/);
});

test('losing half the DATA changes nothing, and the story says why', () => {
  const s = story({}, lose(60, 5, { dropData: 0.5 }));
  assert.equal(s.recoveredAt, null);
  assert.match(text(s), /Nothing changes.*signal strength, not the number of packets/);
});

test('without rule 9 the story says the two stopped hearing each other', () => {
  assert.match(text(story({ rule9: false }, lose(60, 5, { dropReport: true }))), /not hearing each other.*rule 9 is off/);
});

test('nothing to lose, a flight that ends, and a second loss that cuts the story short', () => {
  assert.match(text(story({ mode: 3 }, lose(60, 3, { dropReport: true }))), /Nothing was lost.*sends no REPORT/);
  const end = runFlight().rows.length;
  assert.match(text(story({}, lose(end - 3, 9, { dropData: true }))), /flight ends/i);
  const faults = { ...lose(60, 5, { dropData: true }), ...lose(66, 2, { dropData: true }) };
  const s = story({}, faults);
  assert.ok(s.steps.every(x => x.cycle < 66));
  assert.match(s.steps.at(-1).text, /next commanded loss starts/i);
  assert.deepEqual(story({}, lose(end + 5, 2, { dropData: true })).steps, []);
});

test('the scripted scenarios have stories too', () => {
  for (const [name, script] of Object.entries(SCRIPTS)) for (const rule9 of [true, false]) {
    const run = runFlight({ ...calm, rule9 }, {}, name);
    for (const group of lossGroups(script.inject)) {
      check(run, group, name);
      assert.doesNotMatch(text(recovery(run.rows, run.c, group)), /strong enough/, name);
    }
  }
});

test('random settings and losses never give broken stories', () => {
  const ladders = [[11, 9, 8, 7], [12, 10, 7], [12, 7], [10, 9], [9]];
  let stories = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const r = rng(seed), pick = a => a[Math.floor(r() * a.length)];
    const ladder = pick(ladders), name = pick(Object.keys(RANDOMNESS));
    const params = { ...RANDOMNESS[name], randomness: name, seed, ladder, ...pick(Object.values(FLIGHTS)),
      cycleS: pick([0.5, 1, 2]), missLimit: pick([1, 2, 3, 6]), upCycles: pick([1, 3]), rule9: r() < 0.7,
      txDbm: pick([22, 0, -15]), mode: r() < 0.15 ? 0 : 'adaptive' };
    const length = runFlight(params).rows.length, faults = {};
    for (let i = 0; i < 8; i++) {
      const share = pick([true, 0.25, 0.5, 0.75]);
      Object.assign(faults, lose(Math.floor(r() * (length + 2)), pick([1, 3, 5, 20]),
        pick([{ dropData: share }, { dropReport: share }, { dropData: share, dropReport: share }])));
    }
    const run = runFlight(params, faults);
    for (const group of lossGroups(faults)) { check(run, group, `seed ${seed}`); stories++; }
  }
  assert.ok(stories > 300);
});
