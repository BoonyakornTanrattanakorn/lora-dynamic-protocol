// Ground station side: follows the rocket, asks for faster or slower, hands you the telemetry.
#include <LoraDynamicProtocol.h>
#include <adapters/RadioLibRadio.h>

// ---- CHANGE THESE FOR YOUR BOARD ------------------------------------------------------------
#define PIN_NSS 5
#define PIN_DIO1 26
#define PIN_RST 14
#define PIN_BUSY 27
// SPI uses the board's default SCK, MISO and MOSI pins.
#define TCXO_VOLTS 1.6f   // many modules have a TCXO on DIO3; use 0 for a plain crystal
// ---- LEGAL LIMITS ----------------------------------------------------------------------------
// Check the frequency, power, bandwidth and duty cycle allowed in YOUR country before transmitting.
// The defaults (500 kHz, sending for most of every second) are NOT legal everywhere.
#define FREQ_MHZ 915.0f
#define TX_DBM 10
// ----------------------------------------------------------------------------------------------
#define LINK_ID 42        // the same on both ends, different from other teams nearby

SX1262 radio = new Module(PIN_NSS, PIN_DIO1, PIN_RST, PIN_BUSY);
ldp::RadioLibRadio<SX1262> adapter(radio);
ldp::Config config;       // must be identical on both ends
// Rule 9 is off by default: a REPORT lost during a switch leaves the two apart until both fall back
// to HOME. Setting config.rule9 = true (on both ends, before begin()) makes the ground station scan
// instead: it can lose a packet and changes SF within the cycle.
ldp::GroundNode node(adapter, config, LINK_ID);

static void fail(const char* what, int code) {
  for (;;) { Serial.printf("%s failed (%d)\n", what, code); delay(2000); }
}

static void setupRadio() {
  // Implicit header and forced low data rate optimisation are not set here: leave those two at
  // their defaults in config, or add the matching RadioLib calls.
  ConfigLoRa_t lora;
  lora.frequency = FREQ_MHZ;
  lora.bandwidth = ldp::radioLibBandwidthKhz(config.bwHz);
  lora.spreadingFactor = config.ladder[0];
  lora.codingRate = config.cr + 4;          // RadioLib wants the denominator, 4/5..4/8
  lora.preambleLength = config.preamble;
  lora.power = TX_DBM;

  radio.tcxoVoltage = TCXO_VOLTS;
  radio.standbyXOSC = true;                 // keeps the oscillator running: transmit starts sooner
  int state = radio.begin(lora);
  if (state != RADIOLIB_ERR_NONE) fail("radio.begin", state);
  state = radio.setCRC(config.crc ? 2 : 0);
  if (state != RADIOLIB_ERR_NONE) fail("radio.setCRC", state);
  adapter.attach();
}

static uint32_t lastUptimeMs = 0;

// Called for every packet. Keep it short: copy the data and print elsewhere.
static void onData(void*, const uint8_t* data, size_t len, const ldp::PacketInfo&) {
  if (len >= sizeof lastUptimeMs) memcpy(&lastUptimeMs, data, sizeof lastUptimeMs);
}

void setup() {
  Serial.begin(115200);
  setupRadio();
  node.onData(onData, nullptr);
  if (!node.begin()) fail("config", ldp::checkConfig(config));
}

void loop() {
  // Nothing in this loop may block for more than about 2 ms.
  node.update(micros());

  static uint32_t shownMs = 0;
  if (millis() - shownMs >= 1000) {
    shownMs = millis();
    Serial.printf("%s SF%u rx %lu t=%lu %.0f dBm\n", node.synced() ? "sync" : "seek", node.listeningSf(),
                  static_cast<unsigned long>(node.stats().packets),
                  static_cast<unsigned long>(lastUptimeMs), node.lastSignalDbm());
  }
}
