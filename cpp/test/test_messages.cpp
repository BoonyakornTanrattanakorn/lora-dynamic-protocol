// Packet round trips, rejection of garbage, and Config checks.
#include <string.h>

#include <LoraDynamicProtocol.h>

#include "../examples/desktop_sim/sim_radio.h"
#include "check.h"

int main() {
  const ldp::Config c;
  uint8_t buf[255], user[40];
  for (int i = 0; i < 40; i++) user[i] = static_cast<uint8_t>(i + 1);

  for (int p = 0; p < 4; p++)
    for (int prev = 0; prev < 4; prev++)
      for (int confirmed = 0; confirmed < 2; confirmed++) {
        ldp::DataPacket in = {{uint8_t(p), uint8_t(prev), confirmed != 0, 255}, uint8_t(p), 0xBEEF}, out;
        CHECK(ldp::encodeData(in, 9, user, sizeof user, c, buf, sizeof buf) == c.payload);
        CHECK(ldp::decodeData(buf, c.payload, 9, c, out));
        CHECK(out.header.p == p && out.header.prev == prev && out.header.confirmed == (confirmed != 0));
        CHECK(out.header.miss == 255 && out.k == p && out.cycle == 0xBEEF);
        CHECK(memcmp(buf + 7, user, c.payload - 7) == 0);
      }
  // The byte layout is part of the format.
  const ldp::DataPacket d = {{2, 1, true, 4}, 3, 0x1234};
  ldp::encodeData(d, 9, user, 2, c, buf, sizeof buf);
  const uint8_t expectData[] = {0xD1, 9, 2 | (1 << 3) | 0x40, 4, 3, 0x34, 0x12, 1, 2, 0};
  CHECK(memcmp(buf, expectData, sizeof expectData) == 0);

  ldp::DataPacket dout;
  CHECK(!ldp::decodeData(buf, c.payload - 1, 9, c, dout), "short");
  CHECK(!ldp::decodeData(buf, c.payload + 1, 9, c, dout), "long");
  CHECK(!ldp::decodeData(buf, c.payload, 8, c, dout), "other link");
  const struct { int at; uint8_t value; } bad[] = {
      {0, 0xE1}, {0, 0xD2}, {0, 0}, {2, 4}, {2, 4 << 3}, {2, 0x80}, {4, 200}};
  for (const auto& b : bad) {
    const uint8_t keep = buf[b.at];
    buf[b.at] = b.value;
    CHECK(!ldp::decodeData(buf, c.payload, 9, c, dout), "byte %d = %d", b.at, b.value);
    buf[b.at] = keep;
  }
  CHECK(ldp::encodeData(d, 9, user, 2, c, buf, c.payload - 1) == 0);

  const ldp::Report r = {3, 0xFFFF};
  ldp::Report rout;
  CHECK(ldp::encodeReport(r, 9, c, buf, sizeof buf) == c.reportBytes);
  CHECK(ldp::decodeReport(buf, c.reportBytes, 9, c, rout) && rout.request == 3 && rout.cycle == 0xFFFF);
  CHECK(!ldp::decodeReport(buf, c.reportBytes - 1, 9, c, rout));
  CHECK(!ldp::decodeReport(buf, c.reportBytes, 8, c, rout));
  CHECK(!ldp::decodeData(buf, c.reportBytes, 9, c, dout), "a REPORT is not DATA");
  buf[2] = 4;
  CHECK(!ldp::decodeReport(buf, c.reportBytes, 9, c, rout), "profile out of range");

  // Random bytes of the right length with the right first bytes: whatever is accepted is in range.
  sim::Rng rng(5);
  for (int i = 0; i < 100000; i++) {
    for (int j = 0; j < c.payload; j++) buf[j] = static_cast<uint8_t>(rng.next());
    buf[0] = 0xD1;
    buf[1] = 9;
    if (ldp::decodeData(buf, c.payload, 9, c, dout))
      CHECK(dout.header.p < 4 && dout.header.prev < 4 && dout.k < ldp::packetsPerCycle(c.ladder[dout.header.p], c));
  }

  CHECK(ldp::checkConfig(c) == ldp::kConfigOk);
  ldp::Config x = c; x.ladder[1] = 11;            CHECK(ldp::checkConfig(x) == ldp::kBadLadder);
  x = c; x.ladder[3] = 6;                         CHECK(ldp::checkConfig(x) == ldp::kBadLadder);
  x = c; x.profiles = 7;                          CHECK(ldp::checkConfig(x) == ldp::kBadLadder);
  x = c; x.profiles = 0;                          CHECK(ldp::checkConfig(x) == ldp::kBadLadder);
  x = c; x.missLimit = 0;                         CHECK(ldp::checkConfig(x) == ldp::kBadRange);
  x = c; x.payload = 6;                           CHECK(ldp::checkConfig(x) == ldp::kBadRange);
  x = c; x.reportBytes = 4;                       CHECK(ldp::checkConfig(x) == ldp::kBadRange);
  x = c; x.cycleS = 0.3;                          CHECK(ldp::checkConfig(x) == ldp::kNoFit);
  x = c; x.cycleS = 0.4;                          CHECK(ldp::checkConfig(x) == ldp::kConfigOk);
  x.rule9 = true;                                 CHECK(ldp::checkConfig(x) == ldp::kCannotScan);
  CHECK(!c.rule9, "rule 9 is off by default");

  // Narrow bandwidths: every exact value is accepted, the rounded labels are not, the default
  // 1 s cycle is too short, and minCycle() says what would do.
  const double narrow[] = {ldp::kBw7k8, ldp::kBw10k4, ldp::kBw15k6, ldp::kBw20k8,
                           ldp::kBw31k25, ldp::kBw41k7, ldp::kBw62k5};
  for (double bw : narrow) {
    x = c; x.bwHz = bw;
    CHECK(ldp::checkConfig(x) == ldp::kNoFit, "%f", bw);
    for (int i = 0; i < x.profiles; i++) {
      const double need = ldp::minCycle(x.ladder[i], x);
      if (need + 1e-3 > x.cycleS) x.cycleS = need + 1e-3;
    }
    CHECK(ldp::valid(x), "%f", bw);
    CHECK(ldp::packetsPerCycle(x.ladder[0], x) == 2, "%f", bw);
    printf("%.0f Hz: default ladder needs a %.1f s cycle\n", bw, x.cycleS);
    x.rule9 = true;
    CHECK(ldp::valid(x), "rule9 at %f", bw);
  }
  x = c; x.cycleS = 600; x.bwHz = 10400; CHECK(ldp::checkConfig(x) == ldp::kBadRange);
  x.bwHz = 7800;                         CHECK(ldp::checkConfig(x) == ldp::kBadRange);
  x.bwHz = 10416.67;                     CHECK(ldp::checkConfig(x) == ldp::kBadRange || ldp::packetsPerCycle(7, x) > 255);
  x.ladder[0] = 12; x.profiles = 1;      CHECK(ldp::checkConfig(x) == ldp::kConfigOk);
  x.cycleS = 601;                        CHECK(ldp::checkConfig(x) == ldp::kBadRange);
  // The longest packet there is, to the microsecond: 275.25 symbols of 524.288 ms.
  x = c; x.bwHz = ldp::kBw7k8;
  CHECK(ldp::toUs(ldp::airtime(12, 255, x)) == 144310272UL);

  // A six-SF ladder with the default 1 s cycle: fine without a scan, too tight with one.
  x = c; x.profiles = 6;
  const uint8_t all[] = {12, 11, 10, 9, 8, 7};
  memcpy(x.ladder, all, sizeof all);
  for (int rule9 = 0; rule9 < 2; rule9++) {
    x.rule9 = rule9 != 0;
    for (double cycle = 1; cycle <= 4; cycle += 0.25) {
      x.cycleS = cycle;
      if (ldp::valid(x)) { printf("SF12..SF7, rule9 %d: valid from a %.2f s cycle\n", rule9, cycle); break; }
    }
  }
  return report();
}
