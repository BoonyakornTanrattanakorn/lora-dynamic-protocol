// config.js: every default, preset and scripted scenario. Data only.
export const RANDOMNESS = {
  off:     { slowSd: 0, slowTau: 3, fastFading: false, ricianK: 10, nullChance: 0,    nullDb: 0,  noiseSd: 0,   burstChance: 0,    burstDb: 0,  measSd: 0,   gust: 0 },
  calm:    { slowSd: 2, slowTau: 4, fastFading: true,  ricianK: 14, nullChance: 0.03, nullDb: 10, noiseSd: 0.5, burstChance: 0.01, burstDb: 6,  measSd: 0.5, gust: 0.1 },
  typical: { slowSd: 4, slowTau: 3, fastFading: true,  ricianK: 10, nullChance: 0.08, nullDb: 15, noiseSd: 1,   burstChance: 0.02, burstDb: 10, measSd: 1,   gust: 0.2 },
  harsh:   { slowSd: 6, slowTau: 3, fastFading: true,  ricianK: 6,  nullChance: 0.12, nullDb: 20, noiseSd: 2,   burstChance: 0.05, burstDb: 12, measSd: 2,   gust: 0.4 },
};

// Rocket and recovery presets. The motor impulse is solved to reach apogeeM.
export const FLIGHTS = {
  '1km':  { apogeeM: 1000,  burnS: 1.8, dryKg: 1.6, diaMm: 66,  drogueMs: 18, mainMs: 6, mainAltM: 300 },
  '3km':  { apogeeM: 3000,  burnS: 3.5, dryKg: 8,   diaMm: 100, drogueMs: 25, mainMs: 6, mainAltM: 300 },
  '10km': { apogeeM: 10000, burnS: 6,   dryKg: 22,  diaMm: 150, drogueMs: 30, mainMs: 6, mainAltM: 300 },
  '30km': { apogeeM: 30000, burnS: 12,  dryKg: 25,  diaMm: 150, drogueMs: 35, mainMs: 6, mainAltM: 300 },
};

export const DEFAULTS = {
  // radio
  ladder: [11, 9, 8, 7],        // slowest first; index 0 is HOME
  bwHz: 500e3, cr: 1, preamble: 8, payload: 32, reportBytes: 8,
  crc: true, implicitHeader: false, ldro: 'auto',      // ldro: 'auto' | 'on' | 'off'
  txDbm: 22, freqMHz: 915, noiseFigureDb: 6, antennaSwingDb: 6, antennaGainDb: 0, uplinkOffsetDb: -3,
  // protocol
  cycleS: 1, guardS: 0.01, gapS: 0.003,
  upDb: 10, downDb: 6, upCycles: 3, missLimit: 3,
  rule9: false,                 // true: the ground listens on every profile the rocket could be on
  // flight
  ...FLIGHTS['10km'], launchDeg: 85, windMs: 5, padS: 30, tailS: 90,
  // ground station and propagation
  gsHeightM: 2, padDistM: 500, padAntM: 2, landedAntM: 0.3, landedLossDb: 10, curvature: true,
  // randomness
  randomness: 'typical', ...RANDOMNESS.typical,
  seed: 1,
  mode: 'adaptive',             // or a ladder index, for a fixed-SF baseline
};

// Scripted scenarios: perfect channel, SF7 requested every cycle, then one fault. `expect` holds with rule 9 on.
const FORCED = { lossData: 0, lossReport: 0, force: 3 };
const at = (from, to, inject) => Object.fromEntries(
  Array.from({ length: to - from + 1 }, (_, k) => [from + k, inject]));
export const SCRIPTS = {
  'lost-request':      { label: 'Lost request',      cycles: 12, all: FORCED, inject: at(0, 0, { dropReport: true }), pauseAt: 0, expect: [11, 11, 7, 7] },
  'lost-confirmation': { label: 'Lost confirmation', cycles: 12, all: FORCED, inject: at(1, 1, { dropReport: true }), pauseAt: 1, expect: [11, 7, 11, 7] },
  'uplink-dies':       { label: 'Uplink dies',       cycles: 12, all: FORCED, inject: at(2, 5, { dropReport: true }), pauseAt: 4, expect: [11, 7, 7, 7, 7, 11, 11, 7] },
  'blackout':          { label: 'Blackout',          cycles: 12, all: FORCED, inject: at(2, 5, { dropData: true }),   pauseAt: 4, expect: [11, 7, 7, 7, 7, 11, 11, 7, 7] },
};
