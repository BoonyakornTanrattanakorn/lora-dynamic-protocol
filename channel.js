// channel.js: path loss over a smooth round Earth, plus the random parts of the channel. No DOM.
import { EARTH_R } from './flight.js';
import { stream, gauss } from './random.js';
const K = 4 / 3;                                 // effective Earth radius factor for radio refraction

export const freeSpaceLoss = (km, freqMHz) => 20 * Math.log10(km) + 20 * Math.log10(freqMHz) + 32.44;
export const horizon = (h1, h2) => Math.sqrt(2 * K * EARTH_R) * (Math.sqrt(h1) + Math.sqrt(h2)); // m
export const slantRange = (d, h1, h2, curvature = true) => curvature
  ? Math.sqrt((h1 - h2) ** 2 + 4 * (EARTH_R + h1) * (EARTH_R + h2) * Math.sin(d / EARTH_R / 2) ** 2)
  : Math.hypot(d, h1 - h2);

// ITU-R P.526 section 3.1: first-term diffraction loss over a sphere of radius ae.
function sphereLoss(d, h1, h2, f, ae) {
  const a = ae / 1000, X = 2.188 * Math.cbrt(f) * a ** (-2 / 3) * d / 1000;
  const F = X >= 1.6 ? 11 + 10 * Math.log10(X) - 17.6 * X : -20 * Math.log10(X) - 5.6488 * X ** 1.425;
  const G = h => { const Y = 9.575e-3 * f ** (2 / 3) * a ** (-1 / 3) * h;
    return Y > 2 ? 17.6 * Math.sqrt(Y - 1.1) - 5 * Math.log10(Y - 1.1) - 8 : 20 * Math.log10(Y + 0.1 * Y ** 3); };
  return Math.max(0, -(F + G(h1) + G(h2)));
}
// ITU-R P.526 section 3.2: any distance, fading in as the path clearance shrinks.
export function curvatureLoss(d, h1, h2, f) {
  const ae = K * EARTH_R, far = horizon(h1, h2);
  if (d >= far) return sphereLoss(d, h1, h2, f, ae);
  const c = (h1 - h2) / (h1 + h2), m = d * d / (4 * ae * (h1 + h2));
  const b = 2 * Math.sqrt((m + 1) / (3 * m)) * Math.cos(Math.PI / 3 +
    Math.acos(Math.max(-1, Math.min(1, 1.5 * c * Math.sqrt(3 * m / (m + 1) ** 3)))) / 3);
  const d1 = d / 2 * (1 + b), d2 = d - d1;
  const clear = ((h1 - d1 * d1 / (2 * ae)) * d2 + (h2 - d2 * d2 / (2 * ae)) * d1) / d;
  const need = 0.552 * Math.sqrt(d1 * d2 * (299.792458 / f) / d);
  if (clear > need) return 0;
  return (1 - clear / need) * sphereLoss(d, h1, h2, f, 0.5 * (d / (Math.sqrt(h1) + Math.sqrt(h2))) ** 2);
}
// Ground reflection: plane-earth loss beyond free space.
export const reflectionLoss = (d, h1, h2, f) => Math.max(0,
  40 * Math.log10(d) - 20 * Math.log10(h1 * h2) - freeSpaceLoss(Math.hypot(d, h1 - h2) / 1000, f));

// Gain of one monopole in dB, from the cosine of the angle between the antenna and the other end:
// +peak side-on, -peak end-on, and the quarter-wave pattern in between.
export function monopoleGain(cos, peak) {
  const sin2 = 1 - cos * cos, f2 = sin2 > 1e-9 ? Math.cos(Math.PI / 2 * cos) ** 2 / sin2 : 0;
  const best = 10 ** (peak / 10), worst = 1 / best;
  return 10 * Math.log10(worst + (best - worst) * f2);
}

// Average link for a flight state from flightAt(). All losses are positive dB.
export function meanLink(state, c) {
  const d = Math.max(1, Math.abs(c.padDistM + state.x)), h1 = c.gsHeightM, h2 = state.antM;
  const slant = slantRange(d, h1, h2, c.curvature);
  const fspl = freeSpaceLoss(slant / 1000, c.freqMHz);
  const reflect = reflectionLoss(d, h1, h2, c.freqMHz);
  const curve = c.curvature ? curvatureLoss(d, h1, h2, c.freqMHz) : 0;
  const ground = Math.max(reflect, curve);       // both describe the same ground, so never add them
  // The ground antenna stands upright. How a landed rocket lies is unknown: landedLossDb covers that.
  const up = h2 - h1, away = c.padDistM + state.x, line = Math.hypot(away, up) || 1, peak = c.antennaSwingDb / 2;
  const antGround = monopoleGain(up / line, peak);
  const antRocket = state.axis ? monopoleGain((state.axis[0] * away + state.axis[1] * up) / line, peak) : 0;
  const landed = state.phase === 'landed' ? c.landedLossDb : 0;
  return { d, slant, fspl, ground, landed, antGround, antRocket, horizonM: c.curvature ? horizon(h1, h2) : Infinity,
           beyondHorizon: c.curvature && d > horizon(h1, h2),
           meanDbm: c.txDbm + c.antennaGainDb + antGround + antRocket - fspl - ground - landed };
}

// Random channel state for each cycle. Slow fading is a first-order process with memory slowTau.
export function makeChannel(c) {
  const decay = Math.exp(-c.cycleS / c.slowTau);
  let slow = 0;
  return (cycle, phase) => {
    const r = stream(c.seed, cycle, 0), z = gauss(r);
    slow = cycle ? decay * slow + Math.sqrt(1 - decay * decay) * z : z;
    const inFlight = phase === 'ascent' || phase === 'descent';
    const nulled = r() < c.nullChance && inFlight;            // the rocket spins only in flight
    const noise = () => Math.abs(c.noiseSd * gauss(r)) + (r() < c.burstChance ? c.burstDb : 0);
    const noiseDown = noise(), noiseUp = noise();
    return { slow: slow * c.slowSd * (phase === 'landed' ? 0.25 : 1), nulled, nullLoss: nulled ? c.nullDb : 0,
             noiseDown, noiseUp, measErr: c.measSd * gauss(r) };
  };
}
// Rician fast fading for one packet, in dB. K is the steady-to-scattered power ratio.
export function fastFade(r, kDb) {
  const k = 10 ** (kDb / 10), s = Math.sqrt(1 / (2 * (k + 1))), i = Math.sqrt(k / (k + 1)) + s * gauss(r), q = s * gauss(r);
  return 10 * Math.log10(i * i + q * q);
}
