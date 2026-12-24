// Optional RadioLib adapter for SX1262 and similar. Arduino only; the core never includes it.
// Written against RadioLib 7.8. Supports one radio per program (the interrupt handler is shared).
//
// You still set the radio up yourself (begin(), frequency, bandwidth, power, pins...).
#ifndef LDP_RADIOLIB_RADIO_H
#define LDP_RADIOLIB_RADIO_H

#include <Arduino.h>
#include <RadioLib.h>

#include "../ldp/radio.h"

#ifndef IRAM_ATTR
#define IRAM_ATTR
#endif

namespace ldp {
namespace radiolib_detail {

static volatile bool g_irq = false;
static volatile uint32_t g_irqUs = 0;

static void IRAM_ATTR onIrq() {
  g_irqUs = micros();   // lets the ground station time the cycle even if the loop polls late
  g_irq = true;
}

}  // namespace radiolib_detail

// The value RadioLib's setBandwidth()/begin() wants, in kHz. It takes the rounded labels: the
// SX127x classes reject the exact 10.416667.
inline float radioLibBandwidthKhz(double bwHz) {
  const float labels[] = {7.8f, 10.4f, 15.6f, 20.8f, 31.25f, 41.7f, 62.5f, 125.0f, 250.0f, 500.0f};
  for (float khz : labels)
    if (bwHz < khz * 1000.0 * 1.01) return khz;
  return 500.0f;
}

template <class Chip>
class RadioLibRadio : public Radio {
 public:
  explicit RadioLibRadio(Chip& chip) : chip_(chip), mode_(kIdle) {}

  // Call once, after the radio's begin().
  void attach() {
    chip_.setPacketReceivedAction(radiolib_detail::onIrq);
    chip_.setPacketSentAction(radiolib_detail::onIrq);
  }

  bool setSpreadingFactor(uint8_t sf) override {
    mode_ = kIdle;
    if (chip_.standby() != RADIOLIB_ERR_NONE) return false;
    return chip_.setSpreadingFactor(sf) == RADIOLIB_ERR_NONE;
  }

  bool startReceive() override {
    radiolib_detail::g_irq = false;
    mode_ = kRx;
    return chip_.startReceive() == RADIOLIB_ERR_NONE;
  }

  bool startSend(const uint8_t* data, size_t len) override {
    if (chip_.standby() != RADIOLIB_ERR_NONE) return false;
    radiolib_detail::g_irq = false;
    mode_ = kTx;
    return chip_.startTransmit(data, len) == RADIOLIB_ERR_NONE;
  }

  bool sendDone() override {
    if (mode_ != kTx) return true;
    if (!radiolib_detail::g_irq) return false;
    radiolib_detail::g_irq = false;
    mode_ = kIdle;
    chip_.finishTransmit();
    return true;
  }

  int receive(uint8_t* buf, size_t cap, PacketInfo& info) override {
    if (mode_ != kRx || !radiolib_detail::g_irq) return 0;
    radiolib_detail::g_irq = false;
    const uint32_t at = radiolib_detail::g_irqUs;
    const size_t len = chip_.getPacketLength();
    if (len == 0 || len > cap) return chip_.startReceive() == RADIOLIB_ERR_NONE ? 0 : -1;
    const int16_t state = chip_.readData(buf, len);   // stays in continuous receive
    if (state == RADIOLIB_ERR_CRC_MISMATCH) return 0;
    if (state != RADIOLIB_ERR_NONE) return -1;
    info.rssiDbm = chip_.getRSSI();
    info.snrDb = chip_.getSNR();
    info.ageUs = micros() - at;
    return static_cast<int>(len);
  }

 private:
  enum Mode { kIdle, kRx, kTx };
  Chip& chip_;
  Mode mode_;
};

}  // namespace ldp
#endif
