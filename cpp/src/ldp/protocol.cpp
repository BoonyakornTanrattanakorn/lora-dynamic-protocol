#include "protocol.h"

#include "phy.h"

namespace ldp {

// Counters stop at 255. Every limit they are compared with is at most 255.
static void bump(uint8_t& n) { if (n < 255) n++; }
static uint8_t slower(uint8_t a, uint8_t b) { return a < b ? a : b; }

void Rocket::endCycle(int request) {
  if (request != kNone) {
    miss = 0;
    if (request != p) {
      prev = p;
      p = static_cast<uint8_t>(request);
      confirmed = false;             // a switch is a trial
    } else {
      confirmed = true;
    }
    return;
  }
  bump(miss);
  if (!confirmed) {                  // failed trial: end on the slower of the two
    p = slower(p, prev);
    confirmed = true;
  }
  if (miss >= c_.missLimit) {        // dead-man
    p = 0;
    confirmed = true;
  }
}

Ground::Ground(const Config& c)
    : c_(c), baseCount(1), asked(0), silent(0), lastMiss(0) {
  base[0] = base[1] = 0;
  for (int i = 0; i < kMaxProfiles; i++) {
    good[i] = 0;
    sens_[i] = i < c_.profiles ? sensitivity(c_.ladder[i], c_) : 0;
  }
}

int Ground::listenSet(uint8_t out[kMaxProfiles]) const {
  if (silent >= c_.missLimit) { out[0] = 0; return 1; }
  if (!c_.rule9) { out[0] = asked; return 1; }
  bool in[kMaxProfiles] = {false, false, false, false, false, false};
  for (int i = 0; i < baseCount; i++) in[base[i]] = true;
  if (lastMiss + 1 + silent >= c_.missLimit) in[0] = true;  // the rocket may have gone HOME
  int n = 0;
  for (int i = c_.profiles - 1; i >= 0; i--)
    if (in[i]) out[n++] = static_cast<uint8_t>(i);
  return n;
}

uint8_t Ground::want(uint8_t p, double signal) {
  uint8_t best = 0, up = p;
  for (uint8_t i = 0; i < c_.profiles && i < kMaxProfiles; i++) {
    const bool enough = signal - sens_[i] >= c_.upDb;
    if (enough) { bump(good[i]); best = i; } else { good[i] = 0; }
    if (i > p && good[i] >= c_.upCycles) up = i;
  }
  if (up > p) return up;
  return signal - sens_[p] < c_.downDb ? slower(best, p) : p;
}

int Ground::endCycle(const Header* h, double signal, int force) {
  if (!h) {                          // silence: send no REPORT
    bump(silent);
    for (int i = 0; i < kMaxProfiles; i++) good[i] = 0;
    return kNone;
  }
  silent = 0;
  lastMiss = h->miss;
  const uint8_t w = force == kNone ? want(h->p, signal) : static_cast<uint8_t>(force);
  base[0] = h->p;
  baseCount = 2;
  if (h->confirmed) {
    base[1] = w;
    asked = w;
  } else {                           // trial: accept it, or take the slower of the two
    base[1] = h->prev;
    asked = w >= h->p ? h->p : slower(h->p, h->prev);
  }
  return asked;
}

}  // namespace ldp
