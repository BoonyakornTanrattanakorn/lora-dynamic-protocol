#include "ground_node.h"

namespace ldp {

GroundNode::GroundNode(Radio& radio, const Config& c, uint8_t linkId)
    : radio_(radio), c_(c), linkId_(linkId), ground_(c), callback_(0), context_(0), stats_(),
      lastPacket_(), heard_(), layout_(), plan_(), planSteps_(0), step_(0), force_(kNone),
      signalSum_(0), lastSignal_(0), count_(0), cycleStart_(0), sendStart_(0), cycle_(0),
      tunedTo_(0), ok_(false), synced_(false), decided_(false), tuned_(false), sending_(false),
      listening_(false) {
  heard_.confirmed = true;
}

bool GroundNode::begin() {
  ok_ = valid(c_);
  return ok_;
}

void GroundNode::forceProfile(int profile) {
  if (profile >= c_.profiles) profile = c_.profiles - 1;
  force_ = profile < 0 ? kNone : profile;
}

void GroundNode::listenOn(uint8_t profile) {
  if (tuned_ && tunedTo_ == profile && listening_) return;  // don't interrupt a packet
  listening_ = false;
  tunedTo_ = profile;
  tuned_ = radio_.setSpreadingFactor(c_.ladder[profile]);
  if (tuned_) listening_ = radio_.startReceive();
  if (!listening_) { stats_.radioErrors++; tuned_ = false; }
}

void GroundNode::poll(uint32_t nowUs) {
  PacketInfo info = PacketInfo();
  const int len = radio_.receive(buf_, sizeof buf_, info);
  if (len < 0) { stats_.radioErrors++; listening_ = tuned_ = false; return; }
  DataPacket m;
  if (len == 0 || !decodeData(buf_, len, linkId_, c_, m) || m.header.p != tunedTo_) return;

  stats_.packets++;
  lastPacket_ = info;
  layout_ = cycleLayout(c_.ladder[m.header.p], c_);
  const uint32_t start = nowUs - info.ageUs - layout_.dataUs - layout_.startUs(m.k);
  const bool sameCycle = synced_ && m.cycle == cycle_;
  // A packet of a cycle that is already decided changes nothing.
  if (!(sameCycle && decided_)) {
    if (sameCycle && count_ > 0) {
      // Delays only ever make the estimate late, so the earliest one is the best.
      if (static_cast<int32_t>(start - cycleStart_) < 0) cycleStart_ = start;
    } else {
      if (!synced_) stats_.syncs++;
      cycleStart_ = start;
      cycle_ = m.cycle;
      count_ = 0;
      signalSum_ = 0;
      decided_ = false;
      synced_ = true;
    }
    heard_ = m.header;
    count_++;
    // Below the noise floor LoRa's RSSI reads mostly noise; adding the negative SNR gives the signal.
    signalSum_ += info.rssiDbm + (info.snrDb < 0 ? info.snrDb : 0);
  }
  if (callback_) callback_(context_, buf_ + kDataHeaderBytes, len - kDataHeaderBytes, info);
}

void GroundNode::decide(uint32_t nowUs, uint32_t elapsed) {
  decided_ = true;
  if (count_ == 0) {
    ground_.endCycle(0);
    stats_.silentCycles++;
    return;
  }
  lastSignal_ = signalSum_ / count_;
  const int request = ground_.endCycle(&heard_, lastSignal_, force_);

  // The REPORT goes out on the SF the packets were heard on, at its fixed place in the cycle.
  // Too late and it would overrun into the rocket's next cycle: drop it, as if it were lost.
  if (elapsed - layout_.reportAtUs > layout_.guardUs / 2) { stats_.reportsLate++; return; }
  Report r;
  r.request = static_cast<uint8_t>(request);
  r.cycle = cycle_;
  const size_t len = encodeReport(r, linkId_, c_, buf_, sizeof buf_);
  if (tuned_ && radio_.startSend(buf_, len)) {
    sending_ = true;
    listening_ = false;
    sendStart_ = nowUs;
    stats_.reportsSent++;
  } else {
    stats_.radioErrors++;
    listening_ = tuned_ = false;
  }
}

void GroundNode::nextCycle() {
  cycleStart_ += toUs(c_.cycleS);
  cycle_++;
  count_ = 0;
  signalSum_ = 0;
  decided_ = false;
  step_ = 0;
  if (ground_.silent >= c_.missLimit) { synced_ = false; return; }
  uint8_t set[kMaxProfiles];
  const int n = ground_.listenSet(set);
  planSteps_ = scanPlan(c_, set, n, plan_);
  // Until something is heard, time the decision for the slowest candidate: its REPORT is longest.
  layout_ = cycleLayout(c_.ladder[set[n - 1]], c_);
}

void GroundNode::update(uint32_t nowUs) {
  if (!ok_) return;
  if (sending_) {
    if (radio_.sendDone()) {
      sending_ = false;
    } else if (nowUs - sendStart_ > layout_.reportUs + 2 * layout_.guardUs) {
      stats_.radioErrors++;            // never finished: listenOn() below resets the radio
      sending_ = tuned_ = false;
    }
  }
  if (listening_) poll(nowUs);

  // cycleStart_ is never in the future, so the unsigned difference is safe across a clock wrap.
  int closed = 0;
  while (synced_) {
    const uint32_t elapsed = nowUs - cycleStart_;
    if (!decided_ && elapsed >= layout_.reportAtUs) decide(nowUs, elapsed);
    if (elapsed < toUs(c_.cycleS)) break;
    nextCycle();
    if (++closed > c_.missLimit) synced_ = false;  // stalled too long to trust the timing
  }
  if (sending_) return;

  uint8_t profile = 0;                 // out of step: HOME
  if (synced_) {
    if (count_ > 0) {
      profile = heard_.p;              // stay where the rocket was heard
    } else {
      const uint32_t elapsed = nowUs - cycleStart_;
      while (step_ + 1 < planSteps_ && elapsed >= plan_[step_].untilUs) step_++;
      profile = plan_[step_].profile;
    }
  }
  listenOn(profile);
}

}  // namespace ldp
