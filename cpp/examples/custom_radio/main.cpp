// Skeleton for plugging in any LoRa library: fill in the five methods and micros32().
// As it stands it compiles but talks to no radio. See src/ldp/radio.h for the exact contract.
#include <stdio.h>

#include <LoraDynamicProtocol.h>

class MyRadio : public ldp::Radio {
 public:
  bool setSpreadingFactor(uint8_t sf) override {
    (void)sf;       // standby, then set the SF (and low data rate optimisation if your library doesn't)
    return false;
  }
  bool startReceive() override {
    return false;   // continuous receive; drop any packet still waiting from before
  }
  bool startSend(const uint8_t* data, size_t len) override {
    (void)data; (void)len;  // copy to the radio and start transmitting, without waiting
    return false;
  }
  bool sendDone() override {
    return true;    // read the TX-done flag or pin
  }
  int receive(uint8_t* buf, size_t cap, ldp::PacketInfo& info) override {
    (void)buf; (void)cap;
    info.rssiDbm = 0;   // packet RSSI
    info.snrDb = 0;
    info.ageUs = 0;     // micros now - micros in the RX-done interrupt, if you record it
    return 0;           // length of a new packet with a good CRC, 0 if none, -1 on failure
  }
};

static uint32_t micros32() {
  return 0;             // your free-running microsecond counter
}

int main() {
  ldp::Config config;                 // set your radio up to match this
  // config.rule9 is false by default. true (both ends): the ground scans several SFs per cycle, so
  // setSpreadingFactor() must be quick; see README.md.
  MyRadio radio;
  ldp::RocketNode node(radio, config, 1);   // or ldp::GroundNode, with onData() for the telemetry
  if (!node.begin()) return 1;
  for (int i = 0; i < 1000; i++) node.update(micros32());   // for (;;) on real hardware
  printf("skeleton: fill in MyRadio to talk to a real radio\n");
  return 0;
}
