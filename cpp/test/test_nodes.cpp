// RocketNode against GroundNode through the simulated radios, plus the scripted scenarios.
#include <string.h>

#include <map>
#include <set>

#include <LoraDynamicProtocol.h>

#include "../examples/desktop_sim/sim_radio.h"
#include "check.h"

using sim::Transmission;
using sim::World;

static const uint64_t kS = 1000000;

// The node tests run once per mode; the scripted scenarios and the on-air agreement name theirs.
static bool g_rule9 = false;
static ldp::Config config() {
  ldp::Config c;
  c.rule9 = g_rule9;
  return c;
}
static ldp::Config rule9On() {
  ldp::Config c;
  c.rule9 = true;
  return c;
}

// ---- scripted scenarios -------------------------------------------------------------------------

struct Script {
  const char* name;
  int dropReportFrom, dropReportTo, dropDataFrom, dropDataTo;
  int n;
  int expect[9];
};
static const Script kScripts[] = {
    {"lost-request", 0, 0, -1, -1, 4, {11, 11, 7, 7}},
    {"lost-confirmation", 1, 1, -1, -1, 4, {11, 7, 11, 7}},
    {"uplink-dies", 2, 5, -1, -1, 8, {11, 7, 7, 7, 7, 11, 11, 7}},
    {"blackout", -1, -1, 2, 5, 9, {11, 7, 7, 7, 7, 11, 11, 7, 7}},
};

static void scriptStateMachines(const Script& s) {
  const ldp::Config c = rule9On();
  ldp::Rocket rocket(c);
  ldp::Ground ground(c);
  for (int i = 0; i < 12; i++) {
    if (i < s.n) CHECK(c.ladder[rocket.p] == s.expect[i], "%s cycle %d: SF%d", s.name, i, c.ladder[rocket.p]);
    uint8_t set[ldp::kMaxProfiles];
    const int n = ground.listenSet(set);
    bool inSync = false;
    for (int j = 0; j < n; j++) inSync |= set[j] == rocket.p;
    CHECK(inSync, "%s cycle %d apart", s.name, i);
    const ldp::Header h = rocket.header();
    const bool heard = !(i >= s.dropDataFrom && i <= s.dropDataTo);
    const int request = ground.endCycle(heard ? &h : nullptr, -80, 3);
    const bool lost = i >= s.dropReportFrom && i <= s.dropReportTo;
    rocket.endCycle(lost ? ldp::kNone : request);
  }
}

static void scriptNodes(const Script& s) {
  World w(rule9On());
  std::map<int, int> sf, heard;
  w.drop = [&](const Transmission& t) {
    const int i = sim::packetCycle(t);
    return t.fromRocket ? i >= s.dropDataFrom && i <= s.dropDataTo : i >= s.dropReportFrom && i <= s.dropReportTo;
  };
  w.onAir = [&](const Transmission& t) {
    if (!t.fromRocket) return;
    sf[sim::packetCycle(t)] = t.sf;
    heard[sim::packetCycle(t)] += t.received;
  };
  w.startGround();
  w.ground->forceProfile(3);
  w.run(123456);
  w.startRocket();
  w.run(12 * kS);
  for (int i = 0; i < s.n; i++) CHECK(sf[i] == s.expect[i], "%s cycle %d: SF%d", s.name, i, sf[i]);
  for (int i = 0; i < 12; i++)
    CHECK(heard[i] > 0 || (i >= s.dropDataFrom && i <= s.dropDataTo), "%s: ground heard nothing in cycle %d", s.name, i);
}

// ---- contact ------------------------------------------------------------------------------------

// Runs until the rocket gets another REPORT; returns the cycles that took (limit + 1: never).
static int cyclesToContact(World& w, int limit) {
  const uint32_t before = w.rocket->stats().reports;
  for (int i = 1; i <= limit; i++) {
    w.run(kS);
    if (w.rocket->stats().reports > before) return i;
  }
  return limit + 1;
}

// With nothing lost, every cycle from here on must bring a REPORT.
static void steady(World& w, int cycles, const char* what) {
  const ldp::RocketStats a = w.rocket->stats();
  w.run(cycles * kS);
  const ldp::RocketStats b = w.rocket->stats();
  const int missing = static_cast<int>(b.cycles - a.cycles) - static_cast<int>(b.reports - a.reports);
  CHECK(missing <= 1 && missing >= -1, "%s: %d cycles without a REPORT of %u", what, missing,
        unsigned(b.cycles - a.cycles));
  CHECK(b.packetsSkipped == a.packetsSkipped && b.radioErrors == a.radioErrors, "%s", what);
}

static void cleanLink() {
  World w(config());
  unsigned payloads = 0;
  w.startGround();
  w.ground->onData([](void* n, const uint8_t* d, size_t len, const ldp::PacketInfo&) {
    if (len == 25 && memcmp(d, "hello", 5) == 0) ++*static_cast<unsigned*>(n);
  }, &payloads);
  w.run(300000);
  w.startRocket();
  w.rocket->setPayload("hello", 5);
  w.run(10 * kS);
  steady(w, 100, "clean link");
  CHECK(w.rocket->sf() == 7 && w.rocket->confirmed() && w.ground->synced());
  CHECK(w.ground->stats().reportsLate == 0 && w.ground->stats().syncs == 1);
  CHECK(payloads == w.ground->stats().packets && payloads > 4000, "%u", payloads);
  CHECK(w.ground->stats().packets + 20 >= w.rocket->stats().packetsSent, "%u of %u",
        unsigned(w.ground->stats().packets), unsigned(w.rocket->stats().packetsSent));
}

// Slow loops, a slow-starting transmitter and a radio that cannot timestamp reception.
static void timingTolerance() {
  const struct { uint32_t pollMax, txDelay; bool age; } cases[] = {
      {200, 0, true}, {2000, 500, true}, {2000, 1500, true}, {2000, 1500, false}, {1000, 3000, true}};
  for (const auto& t : cases) {
    World w(config());
    w.pollMaxUs = t.pollMax;
    w.rocketRadio.txDelayUs = w.groundRadio.txDelayUs = t.txDelay;
    w.groundRadio.reportsAge = w.rocketRadio.reportsAge = t.age;
    w.startGround();
    w.run(100000);
    w.startRocket();
    w.run(10 * kS);
    const ldp::RocketStats a = w.rocket->stats();
    w.run(100 * kS);
    const ldp::RocketStats b = w.rocket->stats();
    const unsigned skipped = b.packetsSkipped - a.packetsSkipped, sent = b.packetsSent - a.packetsSent;
    CHECK(b.reports - a.reports + 1 >= b.cycles - a.cycles && w.ground->stats().reportsLate == 0,
          "tx %u: %u REPORTs in %u cycles", unsigned(t.txDelay), unsigned(b.reports - a.reports),
          unsigned(b.cycles - a.cycles));
    // A transmitter that takes as long to start as the gap (3 ms) falls behind packet by packet,
    // and the rocket skips one now and then to catch up. Contact must not suffer.
    if (t.txDelay < 3000) CHECK(skipped == 0, "tx %u: skipped %u", unsigned(t.txDelay), skipped);
    else CHECK(skipped > 0 && skipped < sent / 10, "skipped %u of %u", skipped, sent);
    printf("loop<=%u us, tx start %u us, timestamps %d: skipped %u of %u\n", unsigned(t.pollMax),
           unsigned(t.txDelay), t.age, skipped, sent + skipped);
  }
}

static void clockWrap() {
  World w(config());
  w.rocketClock.offset = 0xFFFFFFFFu - 3 * kS;
  w.groundClock.offset = 0xFFFFFFFFu - 5 * kS - 500000;
  w.startGround();
  w.run(50000);
  w.startRocket();
  w.run(2 * kS);
  steady(w, 20, "across the clock wrap");
}

static void drift() {
  const double ppm[][2] = {{50, -50}, {-50, 50}};
  for (const auto& p : ppm) {
    World w(config());
    w.rocketClock.ppm = p[0];
    w.groundClock.ppm = p[1];
    w.startGround();
    w.run(100000);
    w.startRocket();
    w.run(5 * kS);
    steady(w, 600, "10 minutes of drift");
  }
  // Three silent cycles of free running with a poor crystal on top.
  World w(config());
  w.groundClock.ppm = 500;
  bool quiet = false;
  w.drop = [&](const Transmission&) { return quiet; };
  w.startGround();
  w.startRocket();
  w.run(10 * kS);
  quiet = true;
  w.run(2 * kS);
  quiet = false;
  CHECK(cyclesToContact(w, 5) <= 3);
}

static int lateStarts() {
  int worst = 0;
  // The ground switches on at any point of the rocket's cycle, early or long after it.
  for (uint64_t at = 0; at < 1 * kS; at += 17000) {
    for (uint64_t late : {uint64_t(0), 10 * kS}) {
      World w(config());
      w.startRocket();
      w.run(late + at);
      w.startGround();
      const int n = cyclesToContact(w, 10);
      if (n > worst) worst = n;
      steady(w, 5, "after a late start");
    }
  }
  CHECK(worst <= 2, "ground started late: %d cycles", worst);
  return worst;
}

static int reboots(bool rocketReboots) {
  int worst = 0;
  for (uint64_t at = 0; at < 1 * kS; at += 17000) {
    World w(config());
    w.startGround();
    w.startRocket();
    w.run(8 * kS + at);
    CHECK(w.rocket->sf() == 7);
    if (rocketReboots) w.startRocket(); else w.startGround();
    const int n = cyclesToContact(w, 12);
    if (n > worst) worst = n;
    w.run(8 * kS);
    steady(w, 5, "after a reboot");
  }
  CHECK(worst <= 6, "%s reboot: %d cycles", rocketReboots ? "rocket" : "ground", worst);
  return worst;
}

// REPORTs are lost at random but DATA never is. Returns the longest run of cycles in which the
// ground heard nothing: that is the time apart which the protocol itself causes.
static int longestApart(const ldp::Config& c, uint32_t seed, int cycles) {
  World w(c, seed);
  sim::Rng rng(seed + 100);
  std::map<int, int> heard;
  std::set<int> sfs;
  double lossReport = 0;
  w.drop = [&](const Transmission& t) { return !t.fromRocket && rng.uniform() < lossReport; };
  w.onAir = [&](const Transmission& t) {
    if (t.fromRocket) { heard[sim::packetCycle(t)] += t.received; sfs.insert(t.sf); }
  };
  w.startGround();
  w.startRocket();
  const uint64_t cycle = ldp::toUs(c.cycleS);
  const double levels[] = {0.0, 0.3, 0.7, 0.98};
  for (int i = 0; i < cycles; i++) {
    if (i % 25 == 0) lossReport = levels[rng.next() % 4];
    if (i % 3 == 0) w.ground->forceProfile(rng.uniform() < 0.7 ? int(rng.next() % c.profiles) : ldp::kNone);
    w.run(cycle);
  }
  int worst = 0, run = 0;
  for (int i = 0; i < cycles - 1; i++) {
    run = heard[i] > 0 ? 0 : run + 1;
    if (run > worst) worst = run;
  }
  CHECK(sfs.size() == c.profiles, "only %u SFs used", unsigned(sfs.size()));
  return worst;
}

// Without rule 9 a lost request leaves the two ends apart for three cycles, as in the model.
static void lostRequestWithoutRule9() {
  ldp::Config c;
  c.rule9 = false;
  World w(c);
  std::map<int, int> heard;
  w.drop = [](const Transmission& t) { return !t.fromRocket && sim::packetCycle(t) == 0; };
  w.onAir = [&](const Transmission& t) { if (t.fromRocket) heard[sim::packetCycle(t)] += t.received; };
  w.startGround();
  w.ground->forceProfile(3);
  w.run(123456);
  w.startRocket();
  w.run(12 * kS);
  int apart = 0;
  for (int i = 0; i < 11; i++) apart += heard[i] == 0;
  CHECK(apart == 3, "%d cycles apart", apart);
}

// Anything can be lost, the signal wanders, and every so often the losses stop.
static int randomLoss(uint32_t seed, int rounds, const ldp::Config& c) {
  World w(c, seed);
  sim::Rng rng(seed);
  double lossData = 0, lossReport = 0, level = -80;
  w.drop = [&](const Transmission& t) { return rng.uniform() < (t.fromRocket ? lossData : lossReport); };
  w.signalDbm = [&](uint64_t) { return level; };
  w.rocketClock.ppm = 40;
  w.groundClock.ppm = -40;
  w.pollMaxUs = 2000;
  w.startGround();
  w.startRocket();
  const double levels[] = {0, 0.1, 0.5, 0.9, 1};
  const uint64_t cycle = ldp::toUs(c.cycleS);
  int worst = 0;
  for (int r = 0; r < rounds; r++) {
    lossData = levels[rng.next() % 5];
    lossReport = levels[rng.next() % 5];
    for (int i = 1 + rng.next() % 15; i > 0; i--) {
      level = -130 + 50 * rng.uniform();
      w.run(cycle);
    }
    lossData = lossReport = 0;
    level = -80;
    const uint32_t before = w.rocket->stats().reports;
    int n = 1;
    for (; n <= 20; n++) {
      w.run(cycle);
      if (w.rocket->stats().reports > before) break;
    }
    if (n > worst) worst = n;
  }
  CHECK(worst <= c.missLimit + 2, "seed %u: contact only after %d cycles", seed, worst);
  return worst;
}

static void brokenRadios() {
  for (int which = 0; which < 4; which++) {
    World w(config());
    w.startGround();
    w.startRocket();
    w.run(8 * kS);
    sim::SimRadio& radio = which % 2 ? w.groundRadio : w.rocketRadio;
    if (which < 2) radio.hangSends = true; else radio.failCalls = true;
    w.run(8 * kS);
    CHECK((which % 2 ? w.ground->stats().radioErrors : w.rocket->stats().radioErrors) > 0, "case %d", which);
    CHECK(w.rocket->stats().cycles >= 15, "case %d: rocket stopped", which);
    radio.hangSends = radio.failCalls = false;
    CHECK(cyclesToContact(w, 8) <= 5, "case %d", which);
    w.run(8 * kS);
    steady(w, 10, "after a broken radio");
  }
}

static void stalledLoop() {
  World w(config());
  w.startGround();
  w.startRocket();
  w.run(8 * kS);
  // update() not called for half a minute on either side, as if the loop hung.
  w.now += 30 * kS;
  CHECK(cyclesToContact(w, 10) <= 6);
}

static void otherTeam() {
  World w(config());
  w.startGround(8);
  w.startRocket(7);
  w.run(10 * kS);
  CHECK(w.ground->stats().packets == 0 && w.ground->stats().reportsSent == 0 && w.rocket->profile() == 0);
}

// ---- narrow bandwidths: long packets, long cycles -----------------------------------------------

static void narrowBand(double bwHz, double cycleS, double guardS, uint8_t slowestSf, double ppm, int cycles) {
  ldp::Config c = config();
  c.bwHz = bwHz;
  c.cycleS = cycleS;
  c.guardS = guardS;
  if (slowestSf == 12) {   // faster SFs would need more than 255 packets to fill 600 s
    c.ladder[0] = 12;
    c.ladder[1] = 11;
    c.profiles = 2;
  }
  CHECK(ldp::valid(c), "%.0f Hz, %g s: config %d", bwHz, cycleS, ldp::checkConfig(c));
  World w(c);
  w.pollMaxUs = 2000;
  // Both clocks start just short of 2^32 and drift apart.
  w.rocketClock.offset = 0xFFFFFFFFUL - 1000000;
  w.groundClock.offset = 0xFFFFFFFFUL - 5000000;
  w.rocketClock.ppm = ppm;
  w.groundClock.ppm = -ppm;
  w.startGround();
  w.run(123456);
  w.startRocket();
  const uint64_t cycle = ldp::toUs(cycleS);
  w.run(8 * cycle);
  const ldp::RocketStats a = w.rocket->stats();
  w.run(cycles * cycle);
  const ldp::RocketStats b = w.rocket->stats();
  CHECK(b.reports - a.reports + 1 >= static_cast<uint32_t>(cycles), "%.0f Hz, %g s: %u REPORTs in %d cycles", bwHz,
        cycleS, unsigned(b.reports - a.reports), cycles);
  CHECK(w.rocket->profile() == c.profiles - 1 && w.ground->stats().reportsLate == 0 && w.ground->stats().syncs == 1);
  CHECK(b.packetsSkipped == 0 && b.radioErrors == 0 && w.ground->stats().radioErrors == 0);
  // A lost stretch brings both back to HOME, and then together again.
  w.drop = [](const Transmission&) { return true; };
  w.run((c.missLimit + 1) * cycle);
  CHECK(w.rocket->profile() == 0 && !w.ground->synced());
  w.drop = [](const Transmission&) { return false; };
  const uint32_t before = w.rocket->stats().reports;
  w.run(3 * cycle);
  CHECK(w.rocket->stats().reports > before, "%.0f Hz, %g s: no recovery", bwHz, cycleS);
  printf("%.0f Hz, %g s cycle: ok\n", bwHz, cycleS);
}

// ---- scanning -----------------------------------------------------------------------------------

// Follows a scan plan with one simulated radio while the other sends one cycle of packets on `p`.
static int received(const ldp::Config& c, const uint8_t* set, int count, uint8_t p, int64_t rocketLate,
                    uint32_t retuneLate) {
  uint64_t now = 0;
  std::vector<Transmission> air;
  sim::SimRadio tx(c, now, air, true), rx(c, now, air, false);
  tx.txDelayUs = 0;
  ldp::ScanStep plan[ldp::kMaxProfiles];
  const int steps = ldp::scanPlan(c, set, count, plan);
  const ldp::CycleLayout l = ldp::cycleLayout(c.ladder[p], c);
  const uint8_t bytes[255] = {0};
  tx.setSpreadingFactor(c.ladder[p]);
  int k = 0, step = 0, got = 0;
  bool tuned = false;
  for (now = 0; now < l.cycleUs; now += 100) {
    for (Transmission& t : air)
      if (!t.delivered && t.endUs <= now) { t.delivered = true; got += rx.deliver(t, -80); }
    if (got) return got;  // the ground stays on this SF from here
    while (step + 1 < steps && now >= plan[step].untilUs + retuneLate) { step++; tuned = false; }
    if (!tuned) { rx.setSpreadingFactor(c.ladder[plan[step].profile]); rx.startReceive(); tuned = true; }
    if (k < l.packets && static_cast<int64_t>(now) >= int64_t(l.startUs(k)) + rocketLate) {
      tx.startSend(bytes, c.payload);
      k++;
    }
  }
  return got;
}

static void everyListenSet() {
  const ldp::Config c;
  int sets = 0;
  for (int mask = 1; mask < (1 << c.profiles); mask++) {
    uint8_t set[ldp::kMaxProfiles];
    int n = 0;
    for (int p = c.profiles - 1; p >= 0; p--)
      if (mask & (1 << p)) set[n++] = p;
    sets++;
    CHECK(ldp::scanCovers(c, set, n), "mask %d", mask);
    for (int i = 0; i < n; i++)
      // The rocket late against the ground's idea of the cycle by -0.5..5 ms, the retune by 0..2 ms.
      for (int64_t late = -500; late <= 5000; late += 500)
        for (uint32_t retune = 0; retune <= 2000; retune += 500)
          CHECK(received(c, set, n, set[i], late, retune) > 0, "mask %d SF%d late %d retune %u", mask,
                c.ladder[set[i]], int(late), unsigned(retune));
  }
  CHECK(sets == 15);
}

int main() {
  for (const Script& s : kScripts) { scriptStateMachines(s); scriptNodes(s); }
  everyListenSet();
  lostRequestWithoutRule9();

  for (int mode = 0; mode < 2; mode++) {
    g_rule9 = mode == 1;
    printf("\n---- rule9 %s ----\n", g_rule9 ? "on" : "off (default)");
    cleanLink();
    timingTolerance();
    clockWrap();
    drift();
    printf("ground started late: contact within %d cycles\n", lateStarts());
    printf("rocket reboot on SF7: contact within %d cycles\n", reboots(true));
    printf("ground reboot while the rocket is on SF7: contact within %d cycles\n", reboots(false));

    for (int miss : {1, 2, 3, 5}) {
      ldp::Config x = config();
      x.missLimit = miss;
      const int apart = longestApart(x, miss, 1500);
      printf("missLimit %d, only REPORTs lost: ground deaf for at most %d cycles in a row\n", miss, apart);
      CHECK(g_rule9 ? apart == 0 : apart > 0 && apart <= miss, "missLimit %d: %d", miss, apart);
    }
    for (int miss : {1, 3, 5}) {
      int worst = 0;
      for (uint32_t seed = 1; seed <= 4; seed++) {
        ldp::Config x = config();
        x.missLimit = miss;
        const int n = randomLoss(seed * 10 + miss, 250, x);
        if (n > worst) worst = n;
      }
      printf("missLimit %d, random losses: contact within %d cycles of them stopping\n", miss, worst);
    }

    ldp::Config wide = config();
    wide.profiles = 6;
    const uint8_t all[] = {12, 11, 10, 9, 8, 7};
    memcpy(wide.ladder, all, sizeof all);
    wide.cycleS = 4;
    CHECK(ldp::valid(wide));
    printf("SF12..SF7, 4 s cycle, random losses: contact within %d cycles\n", randomLoss(9, 100, wide));

    narrowBand(ldp::kBw62k5, 6, 0.01, 11, 20, 40);
    narrowBand(ldp::kBw7k8, 40, 0.01, 11, 20, 20);
    narrowBand(ldp::kBw7k8, 600, 0.05, 12, 5, 4);   // the longest cycle allowed
    brokenRadios();
    stalledLoop();
    otherTeam();
  }
  return report();
}
