// How one radio covers several spreading factors in a cycle. Only needed with Config::rule9;
// without it the listen set always has one entry.
#ifndef LDP_SCAN_H
#define LDP_SCAN_H

#include <stdint.h>

#include "config.h"

namespace ldp {

struct ScanStep {
  uint8_t profile;
  uint32_t untilUs;  // from the cycle start; the last step has no end (0xFFFFFFFF)
};

// `set` is a listen set, fastest first. The fastest candidate is held until its first packet
// should be in; each middle one long enough to catch a whole packet even if it starts
// listening mid-packet; the slowest gets the rest of the cycle. Returns the number of steps.
int scanPlan(const Config& c, const uint8_t* set, int count, ScanStep out[kMaxProfiles]);

// True if, whichever profile of the set the rocket is on, at least one of its packets starts
// and ends inside that profile's window, with half a guard of timing error to spare.
bool scanCovers(const Config& c, const uint8_t* set, int count);

}  // namespace ldp
#endif
