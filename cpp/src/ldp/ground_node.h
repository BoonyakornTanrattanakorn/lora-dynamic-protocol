// The ground station's whole cycle, driven by update() from your loop.
//
// The rocket is the clock master. The ground takes the cycle start from each packet it hears
// (arrival time - airtime - the packet's place in the cycle) and free-runs in between. Until it
// has heard the rocket, and after missLimit silent cycles, it just listens on HOME.
//
// Call update() at least every couple of milliseconds. The REPORT fits if the rocket's send
// delay, this node's lateness in noticing the packet and in sending, and twice the radio's
// transmit start-up time add up to less than one guard (10 ms).
#ifndef LDP_GROUND_NODE_H
#define LDP_GROUND_NODE_H

#include <stddef.h>
#include <stdint.h>

#include "config.h"
#include "messages.h"
#include "phy.h"
#include "protocol.h"
#include "radio.h"
#include "scan.h"

namespace ldp {

// Called for every DATA packet of this link: the user bytes (Config::payload - 7 of them).
typedef void (*DataCallback)(void* context, const uint8_t* data, size_t len, const PacketInfo& info);

struct GroundStats {
  uint32_t packets;        // DATA packets accepted
  uint32_t reportsSent;
  uint32_t reportsLate;    // decided too late in the cycle to be sent
  uint32_t silentCycles;   // cycles closed without hearing anything, while in step
  uint32_t syncs;          // times it picked the rocket up from HOME
  uint32_t radioErrors;
};

class GroundNode {
 public:
  GroundNode(Radio& radio, const Config& c, uint8_t linkId);

  bool begin();            // false if the Config is invalid
  void onData(DataCallback fn, void* context) { callback_ = fn; context_ = context; }
  // Ask for this profile instead of the ground's own choice; kNone to stop.
  void forceProfile(int profile);
  void update(uint32_t nowUs);

  bool synced() const { return synced_; }
  uint8_t listeningSf() const { return c_.ladder[tunedTo_]; }
  uint8_t rocketProfile() const { return heard_.p; }      // from the last packet heard
  bool rocketConfirmed() const { return heard_.confirmed; }
  uint8_t rocketMisses() const { return heard_.miss; }
  uint8_t requestedProfile() const { return ground_.asked; }
  double lastSignalDbm() const { return lastSignal_; }    // cycle mean that was last decided on
  const PacketInfo& lastPacket() const { return lastPacket_; }
  const Ground& protocol() const { return ground_; }
  const GroundStats& stats() const { return stats_; }

 private:
  void poll(uint32_t nowUs);
  void decide(uint32_t nowUs, uint32_t elapsed);
  void nextCycle();
  void listenOn(uint8_t profile);

  Radio& radio_;
  Config c_;
  uint8_t linkId_;
  Ground ground_;
  DataCallback callback_;
  void* context_;
  GroundStats stats_;
  PacketInfo lastPacket_;
  Header heard_;
  CycleLayout layout_;     // of the profile the rocket was last heard on
  ScanStep plan_[kMaxProfiles];
  int planSteps_, step_;
  int force_;
  double signalSum_, lastSignal_;
  unsigned count_;         // packets heard in this cycle
  uint32_t cycleStart_, sendStart_;
  uint16_t cycle_;
  uint8_t tunedTo_;
  bool ok_, synced_, decided_, tuned_, sending_, listening_;
  uint8_t buf_[kMaxPacketBytes];
};

}  // namespace ldp
#endif
