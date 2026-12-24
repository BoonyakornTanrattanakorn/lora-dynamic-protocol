#include "scan.h"

#include "phy.h"

namespace ldp {

int scanPlan(const Config& c, const uint8_t* set, int count, ScanStep out[kMaxProfiles]) {
  uint32_t at = 0;
  for (int i = 0; i < count; i++) {
    const CycleLayout l = cycleLayout(c.ladder[set[i]], c);
    // A guard of margin covers a late rocket, a late ground and the time to retune.
    at += i == 0 ? l.guardUs + l.dataUs + l.guardUs : l.slotUs + l.dataUs + l.guardUs;
    out[i].profile = set[i];
    out[i].untilUs = i == count - 1 ? 0xFFFFFFFFUL : at;
  }
  return count;
}

bool scanCovers(const Config& c, const uint8_t* set, int count) {
  ScanStep plan[kMaxProfiles];
  scanPlan(c, set, count, plan);
  uint32_t from = 0;
  for (int i = 0; i < count; i++) {
    const CycleLayout l = cycleLayout(c.ladder[set[i]], c);
    const uint32_t slack = l.guardUs / 2;
    bool caught = false;
    for (int k = 0; k < l.packets && !caught; k++)
      caught = l.startUs(k) >= from + slack && l.startUs(k) + l.dataUs + slack <= plan[i].untilUs;
    if (!caught) return false;
    from = plan[i].untilUs;
  }
  return true;
}

}  // namespace ldp
