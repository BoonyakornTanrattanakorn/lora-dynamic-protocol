#include "rocket_node.h"

namespace ldp {

RocketNode::RocketNode(Radio& radio, const Config& c, uint8_t linkId)
    : radio_(radio), c_(c), linkId_(linkId), rocket_(c), layout_(), lastReport_(), stats_(),
      cycleStart_(0), sendStart_(0), cycle_(0), next_(0), request_(kNone),
      ok_(false), started_(false), tuned_(false), sending_(false), listening_(false), user_() {}

bool RocketNode::begin() {
  ok_ = valid(c_);
  return ok_;
}

void RocketNode::setPayload(const void* data, size_t len) {
  const uint8_t* src = static_cast<const uint8_t*>(data);
  for (size_t i = 0; i < sizeof user_; i++) user_[i] = i < len ? src[i] : 0;
}

void RocketNode::enterCycle() {
  layout_ = cycleLayout(sf(), c_);
  next_ = 0;
  request_ = kNone;
  sending_ = listening_ = tuned_ = false;
  tune();
}

void RocketNode::tune() {
  if (tuned_) return;
  tuned_ = radio_.setSpreadingFactor(sf());
  if (!tuned_) stats_.radioErrors++;
}

void RocketNode::poll() {
  PacketInfo info = PacketInfo();
  const int len = radio_.receive(buf_, sizeof buf_, info);
  if (len < 0) {                       // start over with the radio
    stats_.radioErrors++;
    listening_ = tuned_ = false;
    return;
  }
  Report r;
  if (len == 0 || request_ != kNone || !decodeReport(buf_, len, linkId_, c_, r) || r.cycle != cycle_) return;
  request_ = r.request;
  lastReport_ = info;
  stats_.reports++;
}

void RocketNode::transmit(uint32_t nowUs, uint32_t elapsed) {
  while (next_ < layout_.packets && elapsed >= layout_.startUs(next_)) {
    const int k = next_++;
    if (elapsed - layout_.startUs(k) > layout_.guardUs / 2) { stats_.packetsSkipped++; continue; }
    tune();
    DataPacket m;
    m.header = rocket_.header();
    m.k = static_cast<uint8_t>(k);
    m.cycle = cycle_;
    const size_t len = encodeData(m, linkId_, user_, userBytes(), c_, buf_, sizeof buf_);
    if (tuned_ && radio_.startSend(buf_, len)) {
      sending_ = true;
      sendStart_ = nowUs;
      stats_.packetsSent++;
    } else {
      stats_.radioErrors++;
      tuned_ = false;
    }
    return;
  }
}

void RocketNode::update(uint32_t nowUs) {
  if (!ok_) return;
  if (!started_) {
    started_ = true;
    cycleStart_ = nowUs;
    enterCycle();
  }
  if (sending_) {
    if (radio_.sendDone()) {
      sending_ = false;
    } else if (nowUs - sendStart_ > layout_.dataUs + 2 * layout_.guardUs) {
      stats_.radioErrors++;            // never finished: reset the radio and carry on
      sending_ = tuned_ = false;
    }
  }
  if (listening_) poll();              // before closing the cycle, so a late poll still counts

  // Unsigned differences stay right when the clock wraps.
  int closed = 0;
  while (nowUs - cycleStart_ >= layout_.cycleUs) {
    rocket_.endCycle(request_);
    stats_.cycles++;
    cycle_++;
    cycleStart_ += layout_.cycleUs;
    // After a very long stall there is nothing left to learn from replaying more cycles.
    if (++closed > c_.missLimit) cycleStart_ = nowUs;
    enterCycle();
  }

  if (sending_) return;
  transmit(nowUs, nowUs - cycleStart_);
  if (!sending_ && next_ >= layout_.packets && !listening_) {
    tune();
    listening_ = tuned_ && radio_.startReceive();
    if (tuned_ && !listening_) { stats_.radioErrors++; tuned_ = false; }
  }
}

}  // namespace ldp
