// random.js: seeded random numbers, so every run can be replayed exactly.
export function rng(seed) {   // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// An independent stream per cycle and purpose: a fault or another SF in one cycle
// never shifts the random numbers of a later one.
export const stream = (seed, cycle, purpose) => rng(
  Math.imul(seed, 73856093) ^ Math.imul(cycle + 1, 19349663) ^ Math.imul(purpose + 1, 83492791));
export const gauss = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
