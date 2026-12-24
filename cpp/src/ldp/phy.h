// LoRa airtime, sensitivity and where things sit inside a cycle.
// Uses double so that the results match the reference model bit for bit. It runs a few
// times per cycle, so the cost on a chip without a double FPU does not matter.
#ifndef LDP_PHY_H
#define LDP_PHY_H

#include <stdint.h>

#include "config.h"

namespace ldp {

double requiredSnrDb(uint8_t sf);
double symbolTime(uint8_t sf, const Config& c);              // seconds
bool ldroOn(uint8_t sf, const Config& c);
double airtime(uint8_t sf, unsigned bytes, const Config& c); // seconds
double sensitivity(uint8_t sf, const Config& c);             // dBm
int packetsPerCycle(uint8_t sf, const Config& c);
// Shortest cycle in seconds in which this SF fits `packets` DATA packets and a REPORT.
// Round it up a little before using it as Config::cycleS.
double minCycle(uint8_t sf, const Config& c, int packets = 2);

// Times in microseconds from the start of the cycle.
struct CycleLayout {
  uint32_t cycleUs, guardUs;
  uint32_t dataUs, reportUs;    // airtimes
  uint32_t slotUs;              // one DATA packet plus the gap
  uint32_t reportAtUs;          // when the REPORT starts
  int packets;
  uint32_t startUs(int k) const { return guardUs + static_cast<uint32_t>(k) * slotUs; }
};

CycleLayout cycleLayout(uint8_t sf, const Config& c);
inline uint32_t toUs(double seconds) { return static_cast<uint32_t>(seconds * 1e6 + 0.5); }

}  // namespace ldp
#endif
