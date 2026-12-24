# LoraDynamicProtocol for C++

An adaptive LoRa link for a rocket and its ground station. The rocket sends telemetry in fixed
cycles (1 s by default); the ground answers with a short REPORT asking for the spreading factor (SF)
it wants, so the link runs fast when the signal is strong and falls back when it is weak. This is a
C++11 port of the simulator's model in `../web/js/sim/protocol.js`. No heap, exceptions, RTTI or
STL containers. MIT licence.

**Nothing here has been tried on real radios.** It is tested against the reference model and a
simulated radio only.

## Quick start

```cpp
#include <LoraDynamicProtocol.h>

MyRadio radio;                        // your ldp::Radio, set up to match config
ldp::Config config;                   // identical on both ends
ldp::RocketNode node(radio, config, 42);      // 42: link id, different per team

void setup() {
  // ...set up the radio here...
  node.begin();                       // false: see ldp::checkConfig(config)
}

void loop() {
  node.setPayload(&telemetry, sizeof telemetry);   // up to node.userBytes(), 25 by default
  node.update(micros());              // call at least every 2 ms; never block
}
```

The ground station is the same with `ldp::GroundNode`, plus `node.onData(callback, context)` to get
the telemetry. The callback always gets `userBytes` bytes (zero padded); put your own length in
them if you need it.

## Your own radio

Derive from `ldp::Radio` (`src/ldp/radio.h`); `examples/custom_radio` is a skeleton. You set
frequency, sync word and power. Bandwidth, coding rate, preamble, CRC and header mode must match
`Config`, or the timing is wrong.

| Method | What it must do |
|---|---|
| `bool setSpreadingFactor(uint8_t sf)` | Cancel any send or receive, go idle, set the SF (and low data rate optimisation) |
| `bool startReceive()` | Continuous receive; forget anything received earlier |
| `bool startSend(const uint8_t* data, size_t len)` | Copy the bytes, start transmitting, return |
| `bool sendDone()` | True once the transmission has finished |
| `int receive(uint8_t* buf, size_t cap, ldp::PacketInfo& info)` | Never waits. Length of a new CRC-good packet, 0 if none, negative on failure |

`PacketInfo` is the packet's RSSI and SNR, and `ageUs`: how long ago it finished arriving. Fill
`ageUs` from an interrupt timestamp if you can. Besides these you pass `update()` any free-running
32-bit microsecond clock; it may wrap.

For RadioLib (SX1262 and similar) use `#include <adapters/RadioLibRadio.h>`, one radio per program.
See `examples/RocketRadioLib` and `examples/GroundRadioLib`; change the pins marked there.

## Cycle timing

DATA packet `k` starts at `guard + k × (airtime + gap)`. The REPORT ends one guard before the cycle
does. Guard is 10 ms, gap 3 ms. A DATA packet is `payload` bytes (32: 7 header, 25 yours), a REPORT
`reportBytes` (8). The ground takes the cycle start from the packets it hears.

Limits worth knowing:

- Call `update()` at least every 2 ms. The rocket skips a packet that would start over 5 ms late.
- The radio must get from `startSend()` to transmitting in less than the 3 ms gap. At 3 ms the
  simulation loses about 5 % of packets. A TCXO that restarts on every transmit can exceed this.
- The rocket's send delay, the ground's lateness and twice the transmit start-up must add up to
  less than one guard, or the REPORT is late.
- A cycle may be up to 600 s and hold at most 255 packets at the fastest SF. The two clocks drift
  apart inside a cycle, so keep `guardS` well above 4 × (clock error) × `cycleS`.
- `checkConfig()` rejects a setup in which some SF has no room for one DATA packet and a REPORT.
- After `missLimit` (3) cycles without contact both ends go to HOME, the slowest SF.

The ground judges the link by the mean packet RSSI of a cycle, plus the SNR when that is negative.
It only averages packets it received.

### Rule 9 (`Config::rule9`, off by default)

- **Off:** the ground listens on the SF it last asked for. If the REPORT asking for a switch is
  lost, the two are apart until both fall back to HOME: up to `missLimit` cycles.
- **On:** the ground listens for every SF the rocket could be on, one after another within the
  cycle. This can lose a packet per cycle and needs the radio to change SF quickly, but in the
  simulation a lost REPORT never costs a whole cycle. Some long ladders then need a longer cycle
  (SF12..SF7 at 500 kHz: 1.75 s).

Set it the same on both ends.

## Bandwidth

Use the constants `ldp::kBw7k8` … `ldp::kBw500k`. The narrow ones are exact values in Hz (7812.5,
10416.667, 15625, 20833.333, 31250, 41666.667, 62500) behind rounded names; `checkConfig()` rejects
the rounded numbers such as 10400.

The default 1 s cycle fits the default ladder only at 500 and 250 kHz, and at 250 kHz SF11 gets just one
DATA packet per cycle, so losing it loses the cycle. `ldp::minCycle(sf, config)` gives the shortest cycle for two packets; with the default ladder that is about 5 s at 62.5 kHz and
40 s at 7.8 kHz.

On real radios:

- The frequency offset between the two radios should stay under about 25 % of the bandwidth. At
  7.8 kHz and 915 MHz that is roughly 2 ppm, so both need a TCXO.
- A fast rocket adds Doppler: about 900 Hz at 300 m/s and 915 MHz. The simulation ignores both.
- Not every chip has these bandwidths. SX126x and SX127x (SX1276/8) do; SX1272 does not.
- RadioLib takes kHz, and the SX127x classes want the rounded labels: pass
  `ldp::radioLibBandwidthKhz(config.bwHz)`, as the examples do.

## Law

Check the frequency, power, bandwidth and duty cycle allowed where you fly. The rocket transmits
for most of every cycle, and the 500 kHz default is not legal everywhere.

## Build and test

```sh
cmake -S cpp -B build && cmake --build build && ctest --test-dir build
build/desktop_sim            # per-cycle table with a burst of lost REPORTs
build/desktop_sim rule9      # the same with rule 9 on
node cpp/test/make_vectors.mjs   # only after the reference model changes
```

For the ESP32 examples run `pio run` inside the example's folder. In PlatformIO, add this folder to
`lib_deps` (for example `symlink://path/to/cpp`).

## Not tested

- Any real radio, including the RadioLib adapter at run time.
- The adapter with chips other than the SX1262.
- Building with the Arduino IDE.
- Running on an STM32 (the core is only compiled for Arm, not linked or run).
