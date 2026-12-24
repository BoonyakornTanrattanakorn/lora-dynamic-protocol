// params.test.mjs: URL round trips, hostile input and every validation rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, RANDOMNESS, FLIGHTS, SCRIPTS } from '../js/sim/config.js';
import { GROUPS, validate, encodeHash, decodeHash, derived } from '../js/params.js';
import { rng } from '../js/sim/random.js';
import { packetsPerCycle } from '../js/sim/protocol.js';
import { runFlight } from '../js/sim/sim.js';

const D = DEFAULTS;
const fields = GROUPS.flatMap(g => g.fields);
const check = changes => validate({ ...D, ...changes });
const keys = list => list.map(e => e.key);

test('every setting has a field, and only those that should', () => {
  const skip = ['mode', 'guardS', 'gapS', 'randomness'];
  assert.deepEqual(fields.map(f => f.key).sort(), Object.keys(D).filter(k => !skip.includes(k)).sort());
  assert.deepEqual(GROUPS.map(g => g.id), ['radio', 'protocol', 'flight', 'ground', 'randomness']);
  for (const f of fields) {
    assert.ok(f.label && f.help, f.key);
    if (f.type === 'number') assert.ok(f.min < f.max && f.step > 0, f.key);
  }
});

test('the defaults and every preset are valid', () => {
  assert.deepEqual(validate(D), { errors: [], warnings: [] });
  for (const preset of [...Object.values(FLIGHTS), ...Object.values(RANDOMNESS)])
    assert.deepEqual(check(preset).errors, []);
});

test('derived values', () => {
  assert.deepEqual(derived(D).map(r => [r.sf, +r.airtimeMs.toFixed(1), r.packets, +r.sensitivityDbm.toFixed(1)]),
    [[11, 205.8, 4, -128.5], [9, 61.7, 14, -123.5], [8, 33.4, 25, -121], [7, 18, 45, -118.5]]);
  assert.deepEqual(derived({}), []);
});

const roundTrip = state => assert.deepEqual(decodeHash(encodeHash(state)), state);

test('defaults encode to nothing', () => {
  assert.equal(encodeHash({ params: { ...D }, faults: {}, script: null }), '');
  assert.deepEqual(decodeHash(''), { params: { ...D }, faults: {}, script: null });
});

test('a readable hash round trips exactly', () => {
  const hash = 'apogeeM=3000&ladder=11.9.8.7&faults=12:r,40:d,41:rd,60:f0&script=lost-request';
  const state = decodeHash('#' + hash);
  assert.equal(state.params.apogeeM, 3000);
  assert.deepEqual(state.faults, { 12: { dropReport: true }, 40: { dropData: true },
    41: { dropReport: true, dropData: true }, 60: { force: 0 } });
  assert.equal(state.script, 'lost-request');
  assert.equal(encodeHash(state), 'apogeeM=3000&faults=12:r,40:d,41:rd,60:f0&script=lost-request');
  roundTrip(state);
});

test('commanded losses travel as percentages', () => {
  const hash = 'faults=12:r,13:d50,14:r25d25f0';
  const { faults } = decodeHash(hash);
  assert.deepEqual(faults, { 12: { dropReport: true }, 13: { dropData: 0.5 }, 14: { dropReport: 0.25, dropData: 0.25, force: 0 } });
  assert.equal(encodeHash({ faults }), hash);
  assert.deepEqual(decodeHash('faults=1:r0,2:d100,3:d5x,4:r05,5:d-5,6:r2.5,7:25,8:dr,9:rd99').faults,
    { 9: { dropReport: true, dropData: 0.99 } });
});

test('random settings round trip', () => {
  const r = rng(11), pick = a => a[Math.floor(r() * a.length)];
  for (let n = 0; n < 500; n++) {
    const randomness = pick(['off', 'calm', 'typical', 'harsh', 'custom']);
    const params = { ...D, ...RANDOMNESS[randomness], randomness };
    for (const f of fields) {
      if (r() < 0.6) continue;
      if (f.type === 'bool') params[f.key] = r() < 0.5;
      else if (f.type === 'select') params[f.key] = pick(f.options).value;
      else if (f.type === 'ladder') params[f.key] = pick([[12, 7], [9, 8, 7], [12, 11, 10, 9, 8, 7]]);
      else params[f.key] = f.integer ? Math.floor(f.min + r() * (f.max - f.min)) : f.min + r() * (f.max - f.min);
    }
    const faults = {};
    for (let i = 0; i < 5; i++) faults[Math.floor(r() * 5000)] =
      pick([{ dropReport: true }, { dropData: true }, { force: 1 }, { dropData: true, force: 0 },
      { dropData: 0.25 }, { dropReport: 0.5, dropData: 0.75, force: 1 }, { dropReport: 0.01 }]);
    roundTrip({ params, faults, script: pick([null, ...Object.keys(SCRIPTS)]) });
  }
  roundTrip({ params: { ...D, antennaGainDb: 1e-7, randomness: 'custom' }, faults: {}, script: null });
});

test('a randomness level in the URL brings its settings with it', () => {
  assert.equal(decodeHash('randomness=harsh').params.slowSd, RANDOMNESS.harsh.slowSd);
  assert.equal(decodeHash('randomness=harsh&slowSd=1').params.slowSd, 1);
  assert.equal(encodeHash({ params: decodeHash('randomness=off').params }), 'randomness=off');
  assert.equal(decodeHash('rule9=1').params.rule9, true);
  assert.equal(decodeHash('rule9=0').params.rule9, false);
});

test('hostile hashes are survived and junk is dropped', () => {
  const many = Array.from({ length: 20000 }, (_, i) => `${i}:r`).join(',');
  const hostile = [
    null, undefined, 5, {}, '#', '&&&===', '%', 'apogeeM=%E0%A4%A', '__proto__=1&constructor=2&toString=3',
    'apogeeM=NaN&burnS=Infinity&dryKg=1e999&diaMm=0x10&windMs=&padS=1,5', 'ladder=' + '7.'.repeat(1e6),
    'ladder=1000000000', 'faults=' + many, 'faults=__proto__:r,1:x,2:f9,3:,-4:r,99999:r,5:f-1',
    'script=__proto__', 'script=hasOwnProperty', 'randomness=__proto__', 'crc=maybe&cr=9&bwHz=1&ldro=sometimes',
    'mode=3&guardS=5&gapS=-1', 'a='.repeat(1e6), '&'.repeat(1e6),
  ];
  for (const h of hostile) {
    const s = decodeHash(h);
    assert.deepEqual(Object.keys(s.params).sort(), Object.keys(D).sort());
    assert.equal(Object.getPrototypeOf(s.params), Object.prototype);
    assert.ok(Object.keys(s.faults).length <= 5000);
    assert.equal(s.script, null);
    assert.deepEqual([s.params.mode, s.params.guardS, s.params.gapS], [D.mode, D.guardS, D.gapS]);
    if (typeof h !== 'string' || !h.startsWith('faults=')) assert.deepEqual(s.params, { ...D }, String(h).slice(0, 60));
    validate(s.params);
  }
  assert.deepEqual(decodeHash('faults=__proto__:r,1:x,2:f9,3:,-4:r,99999:r,5:f-1,6:f3').faults, { 6: { force: 3 } });
  assert.deepEqual(decodeHash('faults=1:f3&ladder=9.7').faults, {}, 'force must be inside the ladder');
  assert.equal({}.dropReport, undefined);
});

test('the decoded ladder is a copy', () => {
  decodeHash('').params.ladder.push(1);
  assert.equal(D.ladder.length, 4);
});

test('validate never throws on garbage', () => {
  for (const g of [null, undefined, 1, 'x', [], () => 0]) assert.ok(validate(g).errors.length, String(g));
  const junk = [NaN, Infinity, -Infinity, null, undefined, '5', {}, [], true, -1e300, 1e300, new Array(1e9)];
  for (const key of Object.keys(D)) for (const v of junk) {
    const out = validate({ ...D, [key]: v });
    if (key !== 'randomness' && !(typeof v === 'boolean' && typeof D[key] === 'boolean'))
      assert.ok(out.errors.length, `${key} = ${typeof v === 'object' ? 'object' : String(v)}`);
  }
});

test('ladder rules', () => {
  for (const ladder of [[11], [], [7, 9], [9, 9], [13, 7], [9, 6], [9.5, 7], '11.9', new Array(1e9)])
    assert.deepEqual(keys(check({ ladder }).errors), ['ladder']);
  assert.deepEqual(check({ ladder: [12, 7], cycleS: 10 }).errors, []);
});

test('numbers outside their limits are errors', () => {
  for (const f of fields.filter(f => f.type === 'number')) {
    for (const v of [f.min - 1, f.max + 1, NaN]) assert.ok(keys(check({ [f.key]: v }).errors).includes(f.key), f.key);
  }
  for (const key of ['upCycles', 'missLimit', 'payload', 'seed'])
    assert.ok(keys(check({ [key]: 2.5 }).errors).includes(key), key);
  assert.ok(check({ upCycles: 0 }).errors.length && check({ missLimit: 0 }).errors.length);
});

test('the slow-down margin must be below the speed-up margin', () => {
  const [error] = check({ downDb: 10 }).errors;
  assert.equal(error.key, 'downDb');
  assert.deepEqual(check({ downDb: 10, ...error.fix.changes }).errors, []);
});

test('an SF that does not fit two packets is an error with a working fix', () => {
  const { errors } = check({ ladder: [12, 11, 7] });
  assert.ok(errors.length && errors[0].message.startsWith('SF12'));
  for (const changes of [{ ladder: [12, 11, 7] }, { bwHz: 125e3 }, { cycleS: 0.1 },
    { ladder: [12, 7], bwHz: 125e3, payload: 255, reportBytes: 255, cr: 4, preamble: 64 }]) {
    const c = { ...D, ...changes }, [error] = validate(c).errors;
    assert.equal(error.key, 'cycleS');
    const fixed = { ...c, ...error.fix.changes };
    assert.deepEqual(validate(fixed).errors, [], JSON.stringify(changes));
    assert.ok(fixed.ladder.every(sf => packetsPerCycle(sf, fixed) >= 2));
  }
});

test('too many cycles is an error with a working fix', () => {
  const c = { ...D, ladder: [8, 7], cycleS: 0.2, padS: 600, tailS: 600 };
  const [error] = validate(c).errors;
  assert.match(error.message, /cycles/);
  const fixed = { ...c, ...error.fix.changes };
  assert.deepEqual(validate(fixed).errors, []);
  assert.ok(runFlight(fixed).rows.length <= 5000);
});

test('an unreachable apogee is an error', () => {
  const { errors } = check({ apogeeM: 50000, dryKg: 500, diaMm: 600, burnS: 60 });
  assert.deepEqual(keys(errors), ['apogeeM']);
});

test('warnings', () => {
  assert.deepEqual(keys(check({ crc: false }).warnings), ['crc']);
  assert.deepEqual(keys(check({ implicitHeader: true }).warnings), ['implicitHeader']);
  assert.deepEqual(keys(check({ burnS: 40 }).warnings), ['burnS']);
  assert.deepEqual(keys(check({ apogeeM: 200, mainAltM: 300, burnS: 1 }).warnings), ['mainAltM']);
});

test('mode must be adaptive or an SF in the list', () => {
  assert.deepEqual(check({ mode: 3 }).errors, []);
  for (const mode of [4, -1, 1.5, 'fast']) assert.deepEqual(keys(check({ mode }).errors), ['mode']);
});

test('every bandwidth works after its suggested fix and survives the link', () => {
  const options = GROUPS.flatMap(g => g.fields).find(f => f.key === 'bwHz').options;
  assert.deepEqual(options.map(o => parseFloat(o.label)), [7.8, 10.4, 15.6, 20.8, 31.25, 41.7, 62.5, 125, 250, 500]);
  for (const { value: bwHz, label } of options) for (const ladder of [D.ladder, [12, 7]]) {
    assert.ok(Math.abs(bwHz / 1000 - parseFloat(label)) < 0.05, label);
    let c = { ...D, bwHz, ladder };
    for (const e of validate(c).errors) c = { ...c, ...e.fix.changes };
    assert.deepEqual(validate(c).errors, [], label);
    assert.equal(validate(c).warnings.some(w => w.key === 'bwHz'), bwHz < 62500);
    assert.ok(runFlight(c).stats.packets > 0, label);
    assert.equal(decodeHash(encodeHash({ params: c })).params.bwHz, bwHz);
  }
});
