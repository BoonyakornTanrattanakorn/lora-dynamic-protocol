// Settings that the rocket and the ground station must share exactly.
#ifndef LDP_CONFIG_H
#define LDP_CONFIG_H

#include <stdint.h>

namespace ldp {

const uint8_t kMaxProfiles = 6;   // SF12..SF7
const int kNone = -1;             // "no REPORT", "nothing forced"

// The LoRa bandwidths in Hz. The narrow ones are fractions of 500 kHz, and the names are rounded
// labels. Use these: 10400 for "10.4 kHz" would put a long packet tens of milliseconds out.
const double kBw7k8 = 7812.5, kBw10k4 = 125000.0 / 12, kBw15k6 = 15625, kBw20k8 = 125000.0 / 6,
             kBw31k25 = 31250, kBw41k7 = 125000.0 / 3, kBw62k5 = 62500, kBw125k = 125000,
             kBw250k = 250000, kBw500k = 500000;

enum Ldro { kLdroAuto, kLdroOn, kLdroOff };

struct Config {
  // Radio. Your own radio setup must use the same values: the protocol computes its timing from them.
  uint8_t ladder[kMaxProfiles] = {11, 9, 8, 7, 0, 0};  // spreading factors, slowest first; 0 is HOME
  uint8_t profiles = 4;           // entries of ladder in use
  double bwHz = kBw500k;          // one of the kBw... values above
  uint8_t cr = 1;                 // 1..4 means coding rate 4/5..4/8
  uint16_t preamble = 8;          // symbols
  uint16_t payload = 32;          // bytes of a whole DATA packet on air
  uint16_t reportBytes = 8;       // bytes of a whole REPORT on air
  bool crc = true;
  bool implicitHeader = false;
  Ldro ldro = kLdroAuto;
  double noiseFigureDb = 6;

  // Protocol.
  double cycleS = 1;
  double guardS = 0.01;
  double gapS = 0.003;
  double upDb = 10;               // margin needed to speed up
  double downDb = 6;              // slow down below this margin
  uint8_t upCycles = 3;           // ...and upDb must hold this many cycles in a row
  uint8_t missLimit = 3;          // cycles without a REPORT before going HOME
  // Rule 9, off by default: the ground listens on every profile the rocket could be on.
  // Off: it listens only on the one it last asked for, so a REPORT lost during a switch leaves
  // the two apart until both fall back to HOME. On: it scans, which can lose a packet and needs
  // the radio to change SF within the cycle.
  bool rule9 = false;
};

enum ConfigError {
  kConfigOk,
  kBadLadder,     // not 1..6 entries of SF7..SF12, strictly slowest (highest SF) first
  kBadRange,      // some other value is out of range (bwHz must be a LoRa bandwidth)
  kNoFit,         // a profile has no room for even one DATA packet and a REPORT in the cycle
  kCannotScan     // rule9 only: a one-radio ground station could miss a whole cycle on some listen set
};

ConfigError checkConfig(const Config& c);
inline bool valid(const Config& c) { return checkConfig(c) == kConfigOk; }

}  // namespace ldp
#endif
