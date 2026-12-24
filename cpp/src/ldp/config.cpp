#include "config.h"

#include "phy.h"
#include "scan.h"

namespace ldp {

// Within 1 part in 10000, so that 10416.67 passes and the label value 10400 does not.
static bool isLoraBandwidth(double hz) {
  const double all[] = {kBw7k8, kBw10k4, kBw15k6, kBw20k8, kBw31k25,
                        kBw41k7, kBw62k5, kBw125k, kBw250k, kBw500k};
  for (unsigned i = 0; i < sizeof all / sizeof all[0]; i++)
    if (hz > all[i] * 0.9999 && hz < all[i] * 1.0001) return true;
  return false;
}

// The listen sets the ground can really reach are one or two profiles, plus perhaps HOME.
static bool scansEverySet(const Config& c) {
  for (int a = 0; a < c.profiles; a++) {
    for (int b = 0; b <= a; b++) {
      for (int home = 0; home < 2; home++) {
        uint8_t set[kMaxProfiles];
        int count = 0;
        for (int p = c.profiles - 1; p >= 0; p--)  // fastest first
          if (p == a || p == b || (p == 0 && home)) set[count++] = static_cast<uint8_t>(p);
        if (!scanCovers(c, set, count)) return false;
      }
    }
  }
  return true;
}

ConfigError checkConfig(const Config& c) {
  if (c.profiles < 1 || c.profiles > kMaxProfiles) return kBadLadder;
  for (int i = 0; i < c.profiles; i++) {
    if (c.ladder[i] < 7 || c.ladder[i] > 12) return kBadLadder;
    if (i > 0 && c.ladder[i] >= c.ladder[i - 1]) return kBadLadder;
  }
  // Written as "not inside the range" so that a NaN is rejected too.
  if (!isLoraBandwidth(c.bwHz) || c.cr < 1 || c.cr > 4 || c.preamble < 6) return kBadRange;
  // 7 and 5 are the sizes of the DATA header and the REPORT (messages.h).
  if (c.payload < 7 || c.payload > 255 || c.reportBytes < 5 || c.reportBytes > 255) return kBadRange;
  // Ten minutes at most: time differences on the 32-bit microsecond clock stay below 2^31.
  if (!(c.cycleS > 0 && c.cycleS <= 600) || !(c.guardS >= 0.001 && c.guardS <= c.cycleS) ||
      !(c.gapS >= 0 && c.gapS <= c.cycleS)) return kBadRange;
  if (!(c.downDb <= c.upDb) || !(c.noiseFigureDb >= 0 && c.noiseFigureDb <= 40)) return kBadRange;
  if (c.upCycles < 1 || c.missLimit < 1) return kBadRange;
  for (int i = 0; i < c.profiles; i++) {
    const int n = packetsPerCycle(c.ladder[i], c);
    if (n < 1) return kNoFit;
    if (n > 255) return kBadRange;  // the packet index is one byte
  }
  return !c.rule9 || scansEverySet(c) ? kConfigOk : kCannotScan;
}

}  // namespace ldp
