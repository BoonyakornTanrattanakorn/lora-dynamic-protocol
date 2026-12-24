// The only thing the library needs from a radio. Implement these five calls for yours.
//
// Set frequency, bandwidth, coding rate, preamble, CRC, header mode, sync word and power in your
// own setup code. All but frequency, sync word and power must match Config, or the timing is wrong.
// Nothing here may block for more than a fraction of a millisecond.
#ifndef LDP_RADIO_H
#define LDP_RADIO_H

#include <stddef.h>
#include <stdint.h>

namespace ldp {

struct PacketInfo {
  float rssiDbm;    // RSSI of this packet, not the instantaneous channel RSSI
  float snrDb;
  uint32_t ageUs;   // how long ago the packet finished arriving; 0 if you cannot tell
};

class Radio {
 public:
  // Cancels any send or receive in progress and leaves the radio idle.
  virtual bool setSpreadingFactor(uint8_t sf) = 0;
  // Receive until told otherwise, also after a packet. Forgets anything received earlier.
  virtual bool startReceive() = 0;
  // Starts sending and returns. The bytes must be copied before returning.
  virtual bool startSend(const uint8_t* data, size_t len) = 0;
  // True once the send has finished.
  virtual bool sendDone() = 0;
  // Polled. Returns the length of a new packet with a good CRC, 0 if none, negative if the radio failed.
  virtual int receive(uint8_t* buf, size_t cap, PacketInfo& info) = 0;

 protected:
  ~Radio() {}   // the library never deletes a radio
};

}  // namespace ldp
#endif
