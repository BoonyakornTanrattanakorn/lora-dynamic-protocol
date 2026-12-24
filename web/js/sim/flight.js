// flight.js: a point-mass rocket flight (thrust, drag, gravity, wind, two parachutes). No DOM.
import { rng, gauss } from './random.js';
export const EARTH_R = 6371e3;
const G0 = 9.80665, R_AIR = 287.053, ISP = 200, DT = 0.02, KEEP = 5; // keep a sample every 0.1 s

// International Standard Atmosphere: [base height m, temperature K, lapse K/m, pressure Pa]
const LAYERS = [[0, 288.15, -0.0065, 101325], [11000, 216.65, 0, 22632.1], [20000, 216.65, 0.001, 5474.89],
                [32000, 228.65, 0.0028, 868.02], [47000, 270.65, 0, 110.91]];
export function atmosphere(h) {                  // { rho kg/m3, a = speed of sound m/s }
  h = Math.max(0, h);
  const [h0, t0, lapse, p0] = LAYERS.findLast(l => h >= l[0]);
  const T = t0 + lapse * (h - h0);
  const p = lapse ? p0 * (T / t0) ** (-G0 / (R_AIR * lapse)) : p0 * Math.exp(-G0 * (h - h0) / (R_AIR * t0));
  return { rho: p / (R_AIR * T), a: Math.sqrt(1.4 * R_AIR * T) };
}
// Typical slender-rocket drag coefficient against Mach number (assumed, not measured).
export const dragCoeff = M => M < 0.8 ? 0.45 : M < 1.1 ? 0.45 + M - 0.8 : Math.max(0.35, 0.75 - 0.16 * (M - 1.1));
// Wind grows with height by the 1/7 power law, from its value at 10 m.
export const windAt = (h, wind10) => wind10 * (Math.max(10, Math.min(h, 12000)) / 10) ** (1 / 7);

function ascend(c, impulse, keep) {
  const area = Math.PI * (c.diaMm / 1000) ** 2 / 4, prop = impulse / (ISP * G0), thrust = impulse / c.burnS;
  const el = c.launchDeg * Math.PI / 180;
  let t = 0, x = 0, h = 0, vx = 0, vh = 0, k = 0, maxSpeed = 0, maxMach = 0, maxG = 0;
  while (t < 600) {
    const v = Math.hypot(vx, vh), { rho, a } = atmosphere(h), g = G0 * (EARTH_R / (EARTH_R + h)) ** 2;
    const mass = c.dryKg + prop * Math.max(0, 1 - t / c.burnS);
    const onRail = h < 5 || v < 1, ux = onRail ? Math.cos(el) : vx / v, uh = onRail ? Math.sin(el) : vh / v;
    const force = (t < c.burnS ? thrust : 0) - 0.5 * rho * v * v * dragCoeff(v / a) * area;
    maxG = Math.max(maxG, Math.abs(force / mass) / G0);
    maxSpeed = Math.max(maxSpeed, v); maxMach = Math.max(maxMach, v / a);
    if (keep && k++ % KEEP === 0) keep(t, x, h, v);
    vx += force / mass * ux * DT; vh += (force / mass * uh - g) * DT;
    x += vx * DT; h += vh * DT; t += DT;
    if (h < 0 || (vh <= 0 && t > c.burnS)) break;
  }
  return { t, x, h, vx, maxSpeed, maxMach, maxG, liftoffTW: thrust / ((c.dryKg + prop) * G0) };
}

// Solve the impulse for the requested apogee, then fly up and back down.
// Times count from liftoff. `ok` is false when no reasonable motor reaches apogeeM.
export function flyTrack(c) {
  let lo = 0, hi = 2e6;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (ascend(c, m).h < c.apogeeM) lo = m; else hi = m; }
  const T = [], X = [], H = [], V = [], keep = (t, x, h, v) => { T.push(t); X.push(x); H.push(h); V.push(v); };
  const up = ascend(c, hi, keep), r = rng(c.seed + 2e6);
  let { t, x, h, vx } = up, vd = 0, gust = 0, k = 0, maxDescentMs = 0;
  const decay = Math.exp(-DT / 5);               // gusts last about 5 s
  while (h > 0 && t < 20000) {
    const chute = h > c.mainAltM ? c.drogueMs : c.mainMs, thin = atmosphere(h).rho / atmosphere(0).rho;
    vd = (vd + G0 * DT) / (1 + G0 * thin * vd / chute ** 2 * DT);
    if (c.gust) gust = decay * gust + Math.sqrt(1 - decay * decay) * gauss(r);
    const wind = windAt(h, c.windMs) * (1 + c.gust * gust);
    vx += (wind - vx) * Math.min(1, 2 * G0 * thin / chute * DT);
    if (k++ % KEEP === 0) keep(t, x, h, Math.hypot(vd, vx));
    h -= vd * DT; x += vx * DT; t += DT; maxDescentMs = Math.max(maxDescentMs, vd);
  }
  keep(t, x, 0, Math.hypot(vd, vx));
  return { ok: Math.abs(up.h - c.apogeeM) < 0.01 * c.apogeeM + 1, T, X, H, V,
           apogeeM: up.h, apogeeT: up.t, landT: t, landX: x, impulse: hi, maxSpeed: up.maxSpeed,
           maxMach: up.maxMach, maxG: up.maxG, liftoffTW: up.liftoffTW, maxDescentMs };
}

// Rocket state t seconds after the simulation starts. x = metres downrange of the pad.
// axis = where the nose points, as [downrange, up]: along the path while climbing, upright under a parachute.
export function flightAt(track, t, c) {
  const u = t - c.padS;
  if (u <= 0) return { phase: 'pad', x: 0, h: 0, v: 0, antM: c.padAntM,
    axis: [Math.cos(c.launchDeg * Math.PI / 180), Math.sin(c.launchDeg * Math.PI / 180)] };
  if (u >= track.landT) return { phase: 'landed', x: track.landX, h: 0, v: 0, antM: c.landedAntM, axis: null };
  let lo = 0, hi = track.T.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (track.T[m] <= u) lo = m; else hi = m; }
  const w = Math.min(1, Math.max(0, (u - track.T[lo]) / (track.T[hi] - track.T[lo] || 1)));
  const mix = a => a[lo] + w * (a[hi] - a[lo]), h = mix(track.H);
  const climbing = u < track.apogeeT, dx = track.X[hi] - track.X[lo], dh = track.H[hi] - track.H[lo], step = Math.hypot(dx, dh);
  return { phase: climbing ? 'ascent' : 'descent', axis: climbing && step ? [dx / step, dh / step] : [0, 1], x: mix(track.X), h, v: mix(track.V),
           antM: Math.max(c.landedAntM, h) };    // antenna height above ground
}
