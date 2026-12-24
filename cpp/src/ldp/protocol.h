// The two protocol state machines: no radio, no clock. One endCycle() per cycle.
// A "profile" is an index into Config::ladder; 0 is HOME.
#ifndef LDP_PROTOCOL_H
#define LDP_PROTOCOL_H

#include <stdint.h>

#include "config.h"

namespace ldp {

// What a DATA packet says about the rocket.
struct Header {
  uint8_t p;        // profile in use
  uint8_t prev;     // the one before the last switch
  bool confirmed;   // false while a switch is still on trial
  uint8_t miss;     // cycles in a row without a REPORT, stops at 255
};

class Rocket {
 public:
  explicit Rocket(const Config& c) : c_(c), p(0), prev(0), confirmed(true), miss(0) {}
  Header header() const { Header h = {p, prev, confirmed, miss}; return h; }
  void endCycle(int request);  // requested profile, or kNone if no REPORT arrived

 private:
  Config c_;

 public:  // state, read-only by convention
  uint8_t p, prev;
  bool confirmed;
  uint8_t miss;
};

class Ground {
 public:
  explicit Ground(const Config& c);

  // Every profile the rocket could be on, fastest first. Returns how many.
  int listenSet(uint8_t out[kMaxProfiles]) const;

  // `signal` is in dBm, referred to the usual noise floor. Updates the speed-up counters.
  uint8_t want(uint8_t p, double signal);

  // h is the last header heard, or null if the cycle was silent. Returns the profile to put
  // in the REPORT, or kNone: send nothing. `force` replaces the ground's own choice.
  int endCycle(const Header* h, double signal = 0, int force = kNone);

 private:
  Config c_;
  double sens_[kMaxProfiles];

 public:  // state, read-only by convention
  uint8_t base[2];
  uint8_t baseCount;
  uint8_t asked;
  uint8_t silent;                 // silent cycles in a row, stops at 255
  uint8_t lastMiss;
  uint8_t good[kMaxProfiles];     // per profile: cycles in a row with upDb of margin
};

}  // namespace ldp
#endif
