// params.js: what every setting means, which values are allowed, and how they travel in the URL. No DOM.
import { DEFAULTS, RANDOMNESS, SCRIPTS } from './sim/config.js';
import { airtime, sensitivity, packetsPerCycle, minCycle } from './sim/protocol.js';
import { getTrack } from './sim/sim.js';

const MAX_LADDER = 6, MAX_CYCLES = 5000;

const num = (key, label, min, max, step, unit, help, extra) =>
  ({ key, label, type: 'number', min, max, step, unit, help, ...extra });
const whole = (key, label, min, max, unit, help, extra) =>
  num(key, label, min, max, 1, unit, help, { integer: true, ...extra });
const bool = (key, label, help, extra) => ({ key, label, type: 'bool', help, ...extra });
const select = (key, label, options, help, extra) =>
  ({ key, label, type: 'select', options: options.map(([value, l]) => ({ value, label: l })), help, ...extra });
const adv = { advanced: true };

export const GROUPS = [
  { id: 'radio', title: 'Radio', fields: [
    { key: 'ladder', label: 'SFs to use', type: 'ladder', min: 7, max: 12,
      help: 'The SFs the link may use, slowest (HOME) first; pick at least two.' },
    // The narrow ones are 500 kHz divided by 64, 48, 32, 24, 16, 12 and 8; their usual names are rounded.
    select('bwHz', 'Bandwidth', [[7812.5, '7.8 kHz'], [10417, '10.4 kHz'], [15625, '15.6 kHz'], [20833, '20.8 kHz'],
      [31250, '31.25 kHz'], [41667, '41.7 kHz'], [62500, '62.5 kHz'], [125e3, '125 kHz'], [250e3, '250 kHz'], [500e3, '500 kHz']],
      'A wider bandwidth sends faster but hears weak signals less well. A narrow one needs a longer cycle.'),
    num('txDbm', 'Transmit power', -9, 33, 1, 'dBm', 'Power the rocket sends with.'),
    num('freqMHz', 'Frequency', 137, 1020, 1, 'MHz', 'A higher frequency loses more signal over the same distance.'),
    whole('payload', 'DATA size', 1, 255, 'bytes', 'Bytes in each DATA packet.'),
    whole('reportBytes', 'REPORT size', 1, 255, 'bytes', 'Bytes in the ground station\'s REPORT.'),
    select('cr', 'Coding rate', [[1, '4/5'], [2, '4/6'], [3, '4/7'], [4, '4/8']],
      'In this simulator it only changes airtime, not how often packets get through.'),
    bool('crc', 'CRC check', 'Without CRC a real radio would not notice a damaged packet; this simulator still counts it as lost.'),
    num('antennaSwingDb', 'Monopole gain (±)', 0, 20, 0.5, 'dB',
      'Both antennas together: this much gain when they are side-on to each other, this much loss when both point end-on. 0 ignores the angle.'),
    num('antennaGainDb', 'Extra antenna gain', -20, 30, 0.5, 'dB', 'Added to the signal at every angle.', adv),
    num('uplinkOffsetDb', 'REPORT strength offset', -30, 30, 0.5, 'dB',
      'Added to the signal for the REPORT; negative means the rocket hears worse than the ground station does.', adv),
    num('noiseFigureDb', 'Receiver noise figure', 0, 20, 0.5, 'dB', 'Noise added by the receiver itself; more noise means less range.', adv),
    whole('preamble', 'Preamble length', 6, 64, 'symbols', 'Symbols sent before each packet; here it only changes airtime.', adv),
    bool('implicitHeader', 'Implicit header', 'Leaves out the LoRa header, so both ends must know the packet length in advance.', adv),
    select('ldro', 'Low data rate optimisation', [['auto', 'Automatic'], ['on', 'On'], ['off', 'Off']],
      'Automatic switches it on when a symbol lasts over 16 ms; here it only changes airtime.', adv),
  ] },
  { id: 'protocol', title: 'Protocol', fields: [
    num('cycleS', 'Cycle length', 0.1, 600, 0.1, 's', 'Time for one round of DATA packets and one REPORT.', { sliderMax: 60 }),
    num('upDb', 'Speed-up margin', -10, 40, 0.5, 'dB', 'Spare signal a faster SF needs before the link moves to it.'),
    num('downDb', 'Slow-down margin', -10, 40, 0.5, 'dB', 'With less spare signal than this, the link slows down at once.'),
    whole('upCycles', 'Good cycles before speeding up', 1, 100, 'cycles', 'How many cycles in a row must show enough margin.'),
    whole('missLimit', 'Missed cycles before HOME', 1, 100, 'cycles',
      'After this many cycles without contact, both ends go back to HOME.'),
    bool('rule9', 'Ground listens on every possible SF (rule 9)',
      'Keeps the two ends together when a REPORT is lost during a switch. The radio must then scan several SFs, which can cost a packet.'),
  ] },
  { id: 'flight', title: 'Flight', fields: [
    num('apogeeM', 'Peak altitude', 100, 50000, 100, 'm', 'The motor is sized to reach this height.'),
    num('burnS', 'Motor burn time', 0.3, 60, 0.1, 's', 'How long the motor pushes.'),
    num('dryKg', 'Rocket mass without propellant', 0.1, 500, 0.1, 'kg', 'Propellant mass is added from the motor size.'),
    num('drogueMs', 'Drogue descent speed', 5, 100, 1, 'm/s', 'Sea-level fall speed under the small parachute; higher up it falls faster.'),
    num('mainMs', 'Main descent speed', 2, 20, 0.5, 'm/s', 'Fall speed under the main parachute.'),
    num('mainAltM', 'Main parachute altitude', 0, 5000, 50, 'm', 'Height at which the main parachute opens.'),
    num('windMs', 'Wind at 10 m', 0, 30, 0.5, 'm/s', 'Wind grows with height and carries the parachutes downrange.'),
    num('diaMm', 'Body diameter', 20, 600, 1, 'mm', 'A wider rocket has more drag.', adv),
    num('launchDeg', 'Launch angle', 60, 90, 0.5, '°', 'Angle from the ground; 90° is straight up.', adv),
    num('padS', 'Time on the pad', 0, 600, 1, 's', 'Simulated time before liftoff.', adv),
    num('tailS', 'Time after landing', 0, 600, 1, 's', 'Simulated time after touchdown.', adv),
  ] },
  { id: 'ground', title: 'Ground station', fields: [
    num('gsHeightM', 'Ground antenna height', 0.5, 500, 0.5, 'm', 'A higher antenna sees farther, especially after landing.'),
    num('padDistM', 'Distance to the pad', 1, 100000, 10, 'm', 'Ground distance from the station to the launch pad.'),
    bool('curvature', 'Curved Earth', 'Adds the loss caused by the Earth getting in the way.'),
    num('landedLossDb', 'Extra loss after landing', 0, 60, 1, 'dB', 'Stands for the unknown antenna angle and grass around the landed rocket.'),
    num('padAntM', 'Antenna height on the pad', 0.1, 50, 0.1, 'm', 'Height of the rocket antenna before launch.', adv),
    num('landedAntM', 'Antenna height after landing', 0.05, 10, 0.05, 'm', 'Height of the rocket antenna once it lies on the ground.', adv),
  ] },
  { id: 'randomness', title: 'Randomness', fields: [
    whole('seed', 'Random seed', 0, 4294967295, '', 'The same seed and settings always give the same flight.'),
    num('slowSd', 'Slow fading', 0, 20, 0.5, 'dB', 'Typical size of slow signal swings; smaller after landing.'),
    num('slowTau', 'Slow fading time', 0.1, 600, 0.1, 's', 'How long a slow swing tends to last.'),
    bool('fastFading', 'Fast fading', 'Makes every packet fade on its own.'),
    num('ricianK', 'Steady signal share', -10, 40, 1, 'dB', 'Higher means weaker fast fading (Rician K).'),
    num('nullChance', 'Antenna null chance', 0, 1, 0.01, '', 'Chance per cycle, from 0 to 1, that the spinning rocket turns its antenna away in flight.'),
    num('nullDb', 'Antenna null depth', 0, 60, 1, 'dB', 'Signal lost during an antenna null.'),
    num('noiseSd', 'Noise variation', 0, 20, 0.5, 'dB', 'Typical extra noise at each receiver.'),
    num('burstChance', 'Interference chance', 0, 1, 0.01, '', 'Chance per cycle, from 0 to 1, of a burst of interference at each end.'),
    num('burstDb', 'Interference strength', 0, 60, 1, 'dB', 'Extra noise during a burst.'),
    num('measSd', 'Measurement error', 0, 20, 0.5, 'dB', 'Error in the ground station\'s signal reading.'),
    num('gust', 'Gusts', 0, 1, 0.05, '', 'Wind variation during descent, as a share of the wind speed.'),
  ] },
];

const FIELDS = new Map(GROUPS.flatMap(g => g.fields).map(f => [f.key, f]));
const LEVELS = ['off', 'calm', 'typical', 'harsh', 'custom'];
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

export const derived = c => (Array.isArray(c?.ladder) ? c.ladder.slice(0, MAX_LADDER) : []).map(sf => ({
  sf, airtimeMs: airtime(sf, c.payload, c) * 1000, packets: packetsPerCycle(sf, c), sensitivityDbm: sensitivity(sf, c),
}));

function fieldError(f, v) {
  if (f.type === 'bool') return typeof v === 'boolean' ? null : `${f.label} must be on or off.`;
  if (f.type === 'select') return f.options.some(o => o.value === v) ? null : `${f.label} has a value that is not offered.`;
  if (f.type === 'ladder') {
    if (!Array.isArray(v)) return 'The SF list is not a list.';
    if (v.length < 2) return 'Pick at least two SFs.';
    if (v.length > MAX_LADDER) return 'There are only six SFs, SF7 to SF12.';
    if (!v.every(sf => Number.isInteger(sf) && sf >= 7 && sf <= 12)) return 'SFs must be 7 to 12.';
    return v.every((sf, i) => !i || sf < v[i - 1]) ? null : 'List the SFs from slowest to fastest, each once, for example 11, 9, 8, 7.';
  }
  const range = `${f.label} must be from ${f.min} to ${f.max}${f.unit ? ' ' + f.unit : ''}.`;
  if (!Number.isFinite(v) || v < f.min || v > f.max) return range;
  return f.integer && !Number.isInteger(v) ? `${f.label} must be a whole number.` : null;
}

export function validate(config) {
  const errors = [], warnings = [];
  const fail = (key, message, fix) => errors.push(fix ? { key, message, fix } : { key, message });
  const warn = (key, message, fix) => warnings.push(fix ? { key, message, fix } : { key, message });
  if (!isObj(config)) { fail('', 'There are no settings to check.'); return { errors, warnings }; }
  const c = { ...DEFAULTS, ...config };

  for (const f of FIELDS.values()) {
    const message = fieldError(f, c[f.key]);
    if (message) fail(f.key, message);
  }
  for (const key of ['guardS', 'gapS'])
    if (!(Number.isFinite(c[key]) && c[key] >= 0 && c[key] <= 1)) fail(key, `${key} must be from 0 to 1 s.`);
  const bad = new Set(errors.map(e => e.key));
  const good = (...keys) => keys.every(k => !bad.has(k));
  if (good('ladder') && c.mode !== 'adaptive' && !(Number.isInteger(c.mode) && c.mode >= 0 && c.mode < c.ladder.length))
    fail('mode', 'The fixed SF must be one of the SFs in the list.');

  if (good('upDb', 'downDb') && c.downDb >= c.upDb)
    fail('downDb', 'The slow-down margin must be below the speed-up margin.',
      c.upDb - 1 >= FIELDS.get('downDb').min
        ? { label: `Set slow-down margin to ${c.upDb - 1} dB`, changes: { downDb: c.upDb - 1 } } : undefined);

  if (good('ladder', 'bwHz', 'cr', 'preamble', 'payload', 'reportBytes', 'crc', 'implicitHeader', 'ldro',
    'noiseFigureDb', 'cycleS', 'guardS', 'gapS')) {
    const short = c.ladder.filter(sf => packetsPerCycle(sf, c) < 2);
    if (short.length) {
      // One fix that is long enough for every SF in the list, not just the first offender.
      let tenths = Math.ceil(Math.max(...c.ladder.map(sf => minCycle(sf, c))) * 10 - 1e-9);
      while (c.ladder.some(sf => packetsPerCycle(sf, { ...c, cycleS: tenths / 10 }) < 2)) tenths++;
      const cycleS = tenths / 10;
      for (const sf of short) fail('cycleS',
        `SF${sf} fits ${packetsPerCycle(sf, c)} DATA ${packetsPerCycle(sf, c) === 1 ? 'packet' : 'packets'} in a ${c.cycleS} s cycle and needs at least 2, ` +
        `which takes a cycle of ${(Math.ceil(minCycle(sf, c) * 100 - 1e-9) / 100).toFixed(2)} s.`,
        cycleS <= FIELDS.get('cycleS').max ? { label: `Set cycle to ${cycleS} s`, changes: { cycleS } } : undefined);
    }
  }

  // The flight is only simulated once every number that shapes it is in range.
  if (!bad.size) {
    const track = getTrack(c);
    if (!track.ok) fail('apogeeM', `No reasonable motor takes this rocket to ${c.apogeeM} m. Lower the peak altitude or change the rocket.`);
    else {
      const total = c.padS + track.landT + c.tailS;
      if (Math.ceil(total / c.cycleS) > MAX_CYCLES) {
        const cycleS = Math.ceil(total / MAX_CYCLES * 10) / 10;
        fail('cycleS', `This flight would take ${Math.ceil(total / c.cycleS)} cycles; the limit is ${MAX_CYCLES}.`,
          cycleS <= FIELDS.get('cycleS').max ? { label: `Set cycle to ${cycleS} s`, changes: { cycleS } } : undefined);
      }
      if (track.liftoffTW < 3)
        warn('burnS', `Liftoff thrust is only ${track.liftoffTW.toFixed(1)} times the weight. Real rockets usually want at least 3; a shorter burn gives more thrust.`);
    }
  }

  if (good('bwHz') && c.bwHz < 62500)
    warn('bwHz', 'Real radios need very accurate clocks (TCXO) at this bandwidth, and a fast rocket adds Doppler shift. The simulator ignores both.');
  if (c.crc === false)
    warn('crc', 'Without CRC a real radio would pass damaged packets on unnoticed. The simulator still counts them as lost.',
      { label: 'Turn CRC on', changes: { crc: true } });
  if (c.implicitHeader === true)
    warn('implicitHeader', 'With an implicit header both ends must know every packet length in advance.',
      { label: 'Use the explicit header', changes: { implicitHeader: false } });
  if (good('mainAltM', 'apogeeM') && c.mainAltM > c.apogeeM)
    warn('mainAltM', 'The main parachute altitude is above the peak altitude, so the main opens right at the top.');
  return { errors, warnings };
}

// ---- URL hash: only what differs from the defaults (or from the chosen randomness level) ----

const baseline = level => ({ ...DEFAULTS, ...(Object.hasOwn(RANDOMNESS, level) ? RANDOMNESS[level] : {}), randomness: level });
const text = v => Array.isArray(v) ? v.join('.') : typeof v === 'boolean' ? String(+v) : String(v);

// A commanded loss: the letter alone means every packet, a number after it the percentage.
const lossFlag = (letter, v) => !v ? '' : v === true || v >= 1 ? letter
  : letter + Math.min(99, Math.max(1, Math.round(v * 100)));
const lossValue = percent => percent ? +percent / 100 : true;

export function encodeHash({ params = {}, faults = {}, script = null } = {}) {
  const level = LEVELS.includes(params.randomness) ? params.randomness : DEFAULTS.randomness;
  const base = baseline(level), out = [];
  if (level !== DEFAULTS.randomness) out.push(`randomness=${level}`);
  for (const key of FIELDS.keys()) {
    const v = params[key];
    if (v !== undefined && text(v) !== text(base[key])) out.push(`${key}=${text(v)}`);
  }
  const list = Object.keys(faults).map(Number).sort((a, b) => a - b).flatMap(cycle => {
    const f = faults[cycle];
    const flags = lossFlag('r', f?.dropReport) + lossFlag('d', f?.dropData) + (Number.isInteger(f?.force) ? 'f' + f.force : '');
    return flags && Number.isInteger(cycle) && cycle >= 0 && cycle < MAX_CYCLES ? [`${cycle}:${flags}`] : [];
  });
  if (list.length) out.push('faults=' + list.join(','));
  if (script && Object.hasOwn(SCRIPTS, script)) out.push('script=' + script);
  return out.join('&');
}

const NUMBER = /^-?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i;
const toNumber = s => NUMBER.test(s) && Number.isFinite(+s) ? +s : undefined;

// A value of the right type, or undefined. Ranges are left to validate(), which can explain them.
function parseField(f, s) {
  if (f.type === 'bool') return s === '1' || s === 'true' ? true : s === '0' || s === 'false' ? false : undefined;
  if (f.type === 'select') return f.options.find(o => String(o.value) === s || toNumber(s) === o.value)?.value;
  if (f.type === 'ladder') {
    const parts = s.split('.', MAX_LADDER + 1);
    return parts.length <= MAX_LADDER && parts.every(p => /^\d{1,2}$/.test(p)) ? parts.map(Number) : undefined;
  }
  return toNumber(s);
}

export function decodeHash(hash) {
  const raw = new Map();
  if (typeof hash === 'string') {
    for (const part of hash.slice(0, 100000).replace(/^#/, '').split('&', 200)) {
      const eq = part.indexOf('=');
      if (eq < 1) continue;
      try { raw.set(part.slice(0, eq), decodeURIComponent(part.slice(eq + 1))); } catch { /* bad escape: skip */ }
    }
  }
  const level = LEVELS.includes(raw.get('randomness')) ? raw.get('randomness') : DEFAULTS.randomness;
  const params = baseline(level);
  params.ladder = [...params.ladder];
  for (const [key, f] of FIELDS) {
    const v = raw.has(key) ? parseField(f, raw.get(key)) : undefined;
    if (v !== undefined) params[key] = v;
  }
  const faults = {};
  for (const entry of (raw.get('faults') ?? '').split(',', MAX_CYCLES)) {
    const m = /^(\d{1,4}):(?:(r)([1-9]\d?)?)?(?:(d)([1-9]\d?)?)?(?:f(\d))?$/.exec(entry);
    if (!m || +m[1] >= MAX_CYCLES) continue;
    const f = {};
    if (m[2]) f.dropReport = lossValue(m[3]);
    if (m[4]) f.dropData = lossValue(m[5]);
    if (m[6] !== undefined && +m[6] < params.ladder.length) f.force = +m[6];
    if (Object.keys(f).length) faults[+m[1]] = f;
  }
  const s = raw.get('script');
  return { params, faults, script: s !== undefined && Object.hasOwn(SCRIPTS, s) ? s : null };
}
