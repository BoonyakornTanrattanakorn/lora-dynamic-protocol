// protocol.js: LoRa airtime, sensitivity and the two protocol state machines. Pure logic, no DOM.
export const REQ_SNR = { 7: -7.5, 8: -10, 9: -12.5, 10: -15, 11: -17.5, 12: -20 };

export const symbolTime = (sf, c) => 2 ** sf / c.bwHz;
export const ldroOn = (sf, c) => c.ldro === 'on' || (c.ldro !== 'off' && symbolTime(sf, c) > 0.016);

export function airtime(sf, bytes, c) {          // seconds
  const bits = 8 * bytes - 4 * sf + 28 + (c.crc ? 16 : 0) - (c.implicitHeader ? 20 : 0);
  const n = Math.max(Math.ceil(bits / (4 * (sf - (ldroOn(sf, c) ? 2 : 0)))) * (c.cr + 4), 0);
  return (c.preamble + 4.25 + 8 + n) * symbolTime(sf, c);
}
export const sensitivity = (sf, c) =>
  -174 + 10 * Math.log10(c.bwHz) + c.noiseFigureDb + REQ_SNR[sf];
export const packetsPerCycle = (sf, c) => Math.max(0, Math.floor(
  (c.cycleS - airtime(sf, c.reportBytes, c) - 4 * c.guardS) / (airtime(sf, c.payload, c) + c.gapS)));
// Shortest cycle in which this SF fits `packets` DATA packets and a REPORT.
export const minCycle = (sf, c, packets = 2) =>
  packets * (airtime(sf, c.payload, c) + c.gapS) + airtime(sf, c.reportBytes, c) + 4 * c.guardS;

export class Rocket {
  constructor(c) { this.c = c; this.p = 0; this.prev = 0; this.confirmed = true; this.miss = 0; }
  header() { return { p: this.p, prev: this.prev, confirmed: this.confirmed, miss: this.miss }; }
  endCycle(req) {                                // req = requested profile, or null if no REPORT
    if (req !== null) {
      this.miss = 0;
      if (req !== this.p) { this.prev = this.p; this.p = req; this.confirmed = false; }
      else this.confirmed = true;
      return;
    }
    this.miss++;
    if (!this.confirmed) { this.p = Math.min(this.p, this.prev); this.confirmed = true; }
    if (this.miss >= this.c.missLimit) { this.p = 0; this.confirmed = true; }
  }
}

export class Ground {
  constructor(c) {
    this.c = c; this.base = [0]; this.asked = 0; this.silent = 0; this.lastMiss = 0;
    this.good = c.ladder.map(() => 0);           // per profile: cycles in a row with upDb of margin
  }
  listenSet() {                                  // every profile the rocket could be on
    if (this.silent >= this.c.missLimit) return [0];
    if (this.c.rule9 === false) return [this.asked];
    const s = new Set(this.base);
    if (this.lastMiss + 1 + this.silent >= this.c.missLimit) s.add(0);
    return [...s].sort((a, b) => b - a);         // fastest first
  }
  want(p, signal) {                              // signal = measured dBm above the usual noise floor
    const margin = i => signal - sensitivity(this.c.ladder[i], this.c);
    let best = 0, up = p;
    this.c.ladder.forEach((_, i) => {
      const enough = margin(i) >= this.c.upDb;
      this.good[i] = enough ? this.good[i] + 1 : 0;
      if (enough) best = i;
      if (i > p && this.good[i] >= this.c.upCycles) up = i;
    });
    if (up > p) return up;
    return margin(p) < this.c.downDb ? Math.min(best, p) : p;
  }
  endCycle(h, signal, force) {                   // h = last header heard, or null
    if (!h) { this.silent++; this.good.fill(0); return null; }   // silence: send no REPORT
    this.silent = 0; this.lastMiss = h.miss;
    const want = force ?? this.want(h.p, signal);
    if (h.confirmed) { this.base = [h.p, want]; return this.asked = want; }
    this.base = [h.p, h.prev];                   // trial: accept it, or take the slower of the two
    return this.asked = want >= h.p ? h.p : Math.min(h.p, h.prev);
  }
}
