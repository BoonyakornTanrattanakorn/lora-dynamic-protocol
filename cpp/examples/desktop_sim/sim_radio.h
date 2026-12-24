// A pretend pair of radios sharing a pretend channel, with a pretend clock. Desktop only; used by
// the example and the tests. It models what matters to the protocol: packets take their airtime,
// nothing is heard on the wrong SF or while sending, and a receiver that starts listening after
// the preamble has begun gets nothing.
#ifndef LDP_SIM_RADIO_H
#define LDP_SIM_RADIO_H

#include <stdint.h>
#include <math.h>
#include <string.h>

#include <functional>
#include <memory>
#include <vector>

#include <LoraDynamicProtocol.h>

namespace sim {

struct Transmission {
  uint64_t startUs, endUs;
  uint8_t sf;
  std::vector<uint8_t> bytes;
  bool fromRocket;
  bool delivered;
  bool received;
};

struct Rng {
  uint32_t s;
  explicit Rng(uint32_t seed) : s(seed * 2654435761u + 1) {}
  uint32_t next() { s ^= s << 13; s ^= s >> 17; s ^= s << 5; return s; }
  double uniform() { return next() / 4294967296.0; }
};

class SimRadio : public ldp::Radio {
 public:
  SimRadio(const ldp::Config& c, const uint64_t& now, std::vector<Transmission>& log, bool isRocket)
      : c_(c), now_(now), log_(log), isRocket_(isRocket) {}

  uint32_t txDelayUs = 500;  // from startSend to the preamble going out
  bool reportsAge = true;    // false: PacketInfo::ageUs is always 0
  bool hangSends = false;    // sends never finish
  bool failCalls = false;    // every call fails

  bool setSpreadingFactor(uint8_t sf) override {
    if (failCalls) return false;
    idle();
    sf_ = sf;
    return true;
  }
  bool startReceive() override {
    if (failCalls) return false;
    idle();
    mode_ = kRx;
    rxSinceUs_ = now_;
    return true;
  }
  bool startSend(const uint8_t* data, size_t len) override {
    if (failCalls) return false;
    idle();
    mode_ = kTx;
    Transmission t;
    t.startUs = now_ + txDelayUs;
    t.endUs = t.startUs + ldp::toUs(ldp::airtime(sf_, static_cast<unsigned>(len), c_));
    t.sf = sf_;
    t.bytes.assign(data, data + len);
    t.fromRocket = isRocket_;
    t.delivered = t.received = false;
    txEndUs_ = t.endUs;
    log_.push_back(t);
    return true;
  }
  bool sendDone() override { return mode_ != kTx || (!hangSends && now_ >= txEndUs_); }
  int receive(uint8_t* buf, size_t cap, ldp::PacketInfo& info) override {
    if (failCalls) return -1;
    if (inbox_.empty() || inbox_.size() > cap) return 0;
    memcpy(buf, inbox_.data(), inbox_.size());
    const int len = static_cast<int>(inbox_.size());
    info = info_;
    info.ageUs = reportsAge ? static_cast<uint32_t>(now_ - arrivedUs_) : 0;
    inbox_.clear();
    return len;
  }

  // Called by the channel when a transmission ends. True if this radio got it.
  bool deliver(const Transmission& t, double signalDbm) {
    if (mode_ != kRx || sf_ != t.sf || rxSinceUs_ > t.startUs) return false;
    const double floor = -174 + 10 * log10(c_.bwHz) + c_.noiseFigureDb;
    const double snr = signalDbm - floor;
    if (snr < ldp::requiredSnrDb(t.sf)) return false;
    inbox_ = t.bytes;
    info_.snrDb = static_cast<float>(snr);
    info_.rssiDbm = static_cast<float>(snr < 0 ? floor : signalDbm);  // as a real RSSI reads
    arrivedUs_ = t.endUs;
    return true;
  }

 private:
  enum Mode { kIdle, kRx, kTx };
  void idle() {
    // Abandoning a send cuts the packet off.
    if (mode_ == kTx && now_ < txEndUs_ && !log_.empty())
      for (size_t i = log_.size(); i-- > 0;)
        if (log_[i].fromRocket == isRocket_) { log_[i].delivered = true; break; }
    mode_ = kIdle;
    inbox_.clear();
  }

  const ldp::Config& c_;
  const uint64_t& now_;
  std::vector<Transmission>& log_;
  bool isRocket_;
  Mode mode_ = kIdle;
  uint8_t sf_ = 0;
  uint64_t rxSinceUs_ = 0, txEndUs_ = 0, arrivedUs_ = 0;
  std::vector<uint8_t> inbox_;
  ldp::PacketInfo info_ = ldp::PacketInfo();
};

// The microsecond counter of one board: its own start value and crystal error.
struct Clock {
  uint32_t offset = 0;
  double ppm = 0;
  uint32_t at(uint64_t now) const {
    return offset + static_cast<uint32_t>(now + static_cast<int64_t>(now * ppm * 1e-6));
  }
};

// One rocket, one ground station and the air between them.
class World {
 public:
  explicit World(const ldp::Config& config = ldp::Config(), uint32_t seed = 1)
      : c(config), rocketRadio(c, now, log, true), groundRadio(c, now, log, false), rng(seed) {}

  ldp::Config c;
  uint64_t now = 0;                 // true time
  std::vector<Transmission> log;    // recent transmissions, oldest first
  SimRadio rocketRadio, groundRadio;
  Clock rocketClock, groundClock;
  std::unique_ptr<ldp::RocketNode> rocket;
  std::unique_ptr<ldp::GroundNode> ground;
  Rng rng;
  uint32_t pollMinUs = 100, pollMaxUs = 1000;   // how often each loop() calls update()

  // Signal level at the receiver in dBm.
  std::function<double(uint64_t)> signalDbm = [](uint64_t) { return -80.0; };
  std::function<bool(const Transmission&)> drop = [](const Transmission&) { return false; };
  // Sees every finished transmission, with `received` filled in.
  std::function<void(const Transmission&)> onAir = [](const Transmission&) {};

  void startRocket(uint8_t linkId = 7) {
    rocketRadio.setSpreadingFactor(c.ladder[0]);
    rocket.reset(new ldp::RocketNode(rocketRadio, c, linkId));
    rocket->begin();
    rocketPoll_ = now;
  }
  void startGround(uint8_t linkId = 7) {
    ground.reset(new ldp::GroundNode(groundRadio, c, linkId));
    ground->begin();
    groundPoll_ = now;
  }

  void run(uint64_t durationUs) {
    const uint64_t end = now + durationUs;
    for (;;) {
      uint64_t next = end;
      if (rocket && rocketPoll_ < next) next = rocketPoll_;
      if (ground && groundPoll_ < next) next = groundPoll_;
      for (const Transmission& t : log)
        if (!t.delivered && t.endUs < next) next = t.endUs;
      now = next;
      finishTransmissions();
      if (rocket && rocketPoll_ <= now) { rocket->update(rocketClock.at(now)); rocketPoll_ = now + pollGap(); }
      if (ground && groundPoll_ <= now) { ground->update(groundClock.at(now)); groundPoll_ = now + pollGap(); }
      if (now >= end) return;
    }
  }

 private:
  uint32_t pollGap() { return pollMinUs + static_cast<uint32_t>(rng.uniform() * (pollMaxUs - pollMinUs)); }
  void finishTransmissions() {
    for (Transmission& t : log) {
      if (t.delivered || t.endUs > now) continue;
      t.delivered = true;
      SimRadio& to = t.fromRocket ? groundRadio : rocketRadio;
      t.received = !drop(t) && to.deliver(t, signalDbm(t.startUs));
      onAir(t);
    }
    size_t done = 0;
    while (done < log.size() && log[done].delivered) done++;
    if (done > 64) log.erase(log.begin(), log.begin() + done);
  }
  uint64_t rocketPoll_ = 0, groundPoll_ = 0;
};

// The cycle counter written in a packet (see messages.h).
inline uint16_t packetCycle(const Transmission& t) {
  const size_t i = t.fromRocket ? 5 : 3;
  return static_cast<uint16_t>(t.bytes[i] | (t.bytes[i + 1] << 8));
}

}  // namespace sim
#endif
