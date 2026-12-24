// A rocket flies away and comes back: the signal falls, rises again, and for a few cycles every
// REPORT is lost. Runs the real RocketNode and GroundNode against simulated radios and time.
// Run with the argument "rule9" to let the ground station scan (off by default) and compare.
#include <stdio.h>
#include <string.h>

#include <map>

#include "sim_radio.h"

int main(int argc, char** argv) {
  ldp::Config config;
  config.rule9 = argc > 1 && strcmp(argv[1], "rule9") == 0;
  sim::World w(config);
  printf("rule 9 is %s\n\n", config.rule9 ? "on: the ground scans" : "off (the default)");
  const int kCycles = 60;
  const int kLostFrom = 45, kLostTo = 49;          // cycles whose REPORT never arrives

  // -90 dBm, fading to -126 dBm (near the SF11 limit) halfway, and back.
  auto signalAt = [](int cycle) { return cycle < 25 ? -90 - 36.0 * cycle / 25 : cycle < 35 ? -126.0
                                         : -126 + 36.0 * (cycle - 35) / 15 < -90 ? -126 + 36.0 * (cycle - 35) / 15 : -90.0; };
  w.signalDbm = [&](uint64_t t) { return signalAt(static_cast<int>(t / 1000000)); };
  w.drop = [&](const sim::Transmission& t) {
    return !t.fromRocket && sim::packetCycle(t) >= kLostFrom && sim::packetCycle(t) <= kLostTo;
  };

  struct Row { int sf = 0, sent = 0, got = 0, ask = 0; bool reportOk = false, reportSent = false; };
  std::map<int, Row> rows;
  w.onAir = [&](const sim::Transmission& t) {
    Row& r = rows[sim::packetCycle(t)];
    if (t.fromRocket) { r.sf = t.sf; r.sent++; r.got += t.received; }
    else { r.reportSent = true; r.reportOk = t.received; r.ask = w.c.ladder[t.bytes[2]]; }
  };

  w.startGround();       // the ground station is on before the rocket
  w.run(200000);
  w.startRocket();
  w.signalDbm = [&](uint64_t t) { return signalAt(static_cast<int>((t - 200000) / 1000000)); };
  w.run(static_cast<uint64_t>(kCycles) * 1000000);

  printf("cycle  signal  SF  packets  REPORT\n");
  printf("       (dBm)       got/sent\n");
  for (int i = 0; i < kCycles; i++) {
    const Row& r = rows[i];
    char report[32];
    if (!r.reportSent) snprintf(report, sizeof report, "none (heard nothing)");
    else snprintf(report, sizeof report, "asks SF%-2d %s", r.ask, r.reportOk ? "" : "LOST");
    printf("%5d  %6.1f  %2d   %3d/%-3d  %s\n", i, signalAt(i), r.sf, r.got, r.sent, report);
  }
  const ldp::RocketStats& s = w.rocket->stats();
  printf("\nrocket: %u packets, %u skipped, %u reports. ground: %u packets, %u late reports.\n",
         unsigned(s.packetsSent), unsigned(s.packetsSkipped), unsigned(s.reports),
         unsigned(w.ground->stats().packets), unsigned(w.ground->stats().reportsLate));
  return 0;
}
