#include "phy.h"

#include <math.h>

namespace ldp {

double requiredSnrDb(uint8_t sf) { return -7.5 - 2.5 * (static_cast<int>(sf) - 7); }

double symbolTime(uint8_t sf, const Config& c) { return static_cast<double>(1UL << sf) / c.bwHz; }

bool ldroOn(uint8_t sf, const Config& c) {
  return c.ldro == kLdroOn || (c.ldro != kLdroOff && symbolTime(sf, c) > 0.016);
}

double airtime(uint8_t sf, unsigned bytes, const Config& c) {
  const long bits = 8L * static_cast<long>(bytes) - 4L * sf + 28 + (c.crc ? 16 : 0) -
                    (c.implicitHeader ? 20 : 0);
  double n = ceil(static_cast<double>(bits) / (4 * (sf - (ldroOn(sf, c) ? 2 : 0)))) * (c.cr + 4);
  if (n < 0) n = 0;
  return (c.preamble + 4.25 + 8 + n) * symbolTime(sf, c);
}

double sensitivity(uint8_t sf, const Config& c) {
  return -174 + 10 * log10(c.bwHz) + c.noiseFigureDb + requiredSnrDb(sf);
}

int packetsPerCycle(uint8_t sf, const Config& c) {
  const double n = floor((c.cycleS - airtime(sf, c.reportBytes, c) - 4 * c.guardS) /
                         (airtime(sf, c.payload, c) + c.gapS));
  if (!(n > 0)) return 0;
  return n > 1e6 ? 1000000 : static_cast<int>(n);
}

double minCycle(uint8_t sf, const Config& c, int packets) {
  return packets * (airtime(sf, c.payload, c) + c.gapS) + airtime(sf, c.reportBytes, c) + 4 * c.guardS;
}

CycleLayout cycleLayout(uint8_t sf, const Config& c) {
  const double data = airtime(sf, c.payload, c), report = airtime(sf, c.reportBytes, c);
  CycleLayout l;
  l.cycleUs = toUs(c.cycleS);
  l.guardUs = toUs(c.guardS);
  l.dataUs = toUs(data);
  l.reportUs = toUs(report);
  l.slotUs = toUs(data + c.gapS);
  l.reportAtUs = toUs(c.cycleS - c.guardS - report);
  l.packets = packetsPerCycle(sf, c);
  return l;
}

}  // namespace ldp
