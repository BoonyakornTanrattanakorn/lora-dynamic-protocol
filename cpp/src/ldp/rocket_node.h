// The rocket's whole cycle, driven by update() from your loop.
// Call update() at least every couple of milliseconds: a packet that would start more than
// half a guard (5 ms) late is skipped, because the ground station times the cycle from it.
#ifndef LDP_ROCKET_NODE_H
#define LDP_ROCKET_NODE_H

#include <stddef.h>
#include <stdint.h>

#include "config.h"
#include "messages.h"
#include "phy.h"
#include "protocol.h"
#include "radio.h"

namespace ldp {

struct RocketStats {
  uint32_t cycles;          // completed
  uint32_t packetsSent;
  uint32_t packetsSkipped;  // loop too slow, or the radio was still busy
  uint32_t reports;         // cycles in which a REPORT arrived
  uint32_t radioErrors;
};

class RocketNode {
 public:
  RocketNode(Radio& radio, const Config& c, uint8_t linkId);

  // False if the Config is invalid; checkConfig() says why. The first update() starts cycle 0.
  bool begin();

  // The bytes that go out in every following packet, until replaced. At most userBytes().
  void setPayload(const void* data, size_t len);
  size_t userBytes() const { return c_.payload - kDataHeaderBytes; }

  // nowUs: any free-running 32-bit microsecond clock, for example micros(). It may wrap.
  void update(uint32_t nowUs);

  uint8_t profile() const { return rocket_.p; }
  uint8_t sf() const { return c_.ladder[rocket_.p]; }
  bool confirmed() const { return rocket_.confirmed; }
  uint8_t misses() const { return rocket_.miss; }
  uint16_t cycle() const { return cycle_; }
  const PacketInfo& lastReport() const { return lastReport_; }
  const RocketStats& stats() const { return stats_; }

 private:
  void enterCycle();
  void tune();
  void poll();
  void transmit(uint32_t nowUs, uint32_t elapsed);

  Radio& radio_;
  Config c_;
  uint8_t linkId_;
  Rocket rocket_;
  CycleLayout layout_;
  PacketInfo lastReport_;
  RocketStats stats_;
  uint32_t cycleStart_, sendStart_;
  uint16_t cycle_;
  int next_;                // next packet of this cycle
  int request_;             // from this cycle's REPORT, or kNone
  bool ok_, started_, tuned_, sending_, listening_;
  uint8_t user_[kMaxPacketBytes];
  uint8_t buf_[kMaxPacketBytes];
};

}  // namespace ldp
#endif
