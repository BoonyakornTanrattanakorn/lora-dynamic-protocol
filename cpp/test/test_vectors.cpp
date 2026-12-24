// Numbers and state traces must match the reference model (see make_vectors.mjs).
#include <math.h>

#include <fstream>
#include <sstream>
#include <string>

#include <LoraDynamicProtocol.h>

#include "check.h"

static bool near(double a, double b) { return fabs(a - b) <= 1e-9 * (1 + fabs(b)); }

int main(int argc, char** argv) {
  std::ifstream in(argc > 1 ? argv[1] : "vectors.txt");
  CHECK(in.good(), "cannot open vectors.txt");
  ldp::Config c;
  ldp::Rocket rocket(c);
  ldp::Ground ground(c);
  int phys = 0, steps = 0, traces = 0, line = 0;
  std::string text;
  while (std::getline(in, text)) {
    line++;
    if (text.empty()) continue;
    std::istringstream s(text);
    if (text[0] == 'P') {
      char tag;
      int sf, cr, preamble, payload, report, crc, implicit, ldro, n;
      ldp::Config p;
      double air, airReport, sens, shortest;
      s >> tag >> sf >> p.bwHz >> cr >> preamble >> payload >> report >> crc >> implicit >> ldro >>
          p.noiseFigureDb >> p.cycleS >> p.guardS >> p.gapS >> air >> airReport >> sens >> n >> shortest;
      p.cr = cr; p.preamble = preamble; p.payload = payload; p.reportBytes = report;
      p.crc = crc; p.implicitHeader = implicit; p.ldro = static_cast<ldp::Ldro>(ldro);
      CHECK(near(ldp::airtime(sf, payload, p), air), "line %d", line);
      CHECK(near(ldp::airtime(sf, report, p), airReport), "line %d", line);
      CHECK(near(ldp::sensitivity(sf, p), sens), "line %d", line);
      CHECK(ldp::packetsPerCycle(sf, p) == n, "line %d", line);
      CHECK(near(ldp::minCycle(sf, p), shortest), "line %d", line);
      phys++;
    } else if (text[0] == 'T') {
      char tag;
      int miss, up, rule9, count;
      c = ldp::Config();
      s >> tag >> miss >> up >> c.upDb >> c.downDb >> rule9 >> count;
      c.missLimit = miss; c.upCycles = up; c.rule9 = rule9; c.profiles = count;
      CHECK(count >= 1 && count <= ldp::kMaxProfiles, "line %d", line);
      for (int i = 0; i < count && i < ldp::kMaxProfiles; i++) { int sf; s >> sf; c.ladder[i] = sf; }
      rocket = ldp::Rocket(c);
      ground = ldp::Ground(c);
      traces++;
    } else {
      int heard, signal8, got, force, request, p, prev, confirmed, miss, mask;
      s >> heard >> signal8 >> got >> force >> request >> p >> prev >> confirmed >> miss >> mask;
      const ldp::Header h = rocket.header();
      const int asked = ground.endCycle(heard ? &h : nullptr, signal8 / 8.0, force);
      rocket.endCycle(got ? asked : ldp::kNone);
      uint8_t set[ldp::kMaxProfiles];
      const int n = ground.listenSet(set);
      int m = 0;
      for (int i = 0; i < n; i++) {
        m |= 1 << set[i];
        CHECK(i == 0 || set[i] < set[i - 1], "listen set not fastest first, line %d", line);
      }
      CHECK(asked == request, "line %d: request %d, expected %d", line, asked, request);
      CHECK(rocket.p == p && rocket.prev == prev && rocket.confirmed == (confirmed != 0) && rocket.miss == miss,
            "line %d: rocket %d %d %d %d", line, rocket.p, rocket.prev, rocket.confirmed, rocket.miss);
      CHECK(m == mask, "line %d: listen mask %d, expected %d", line, m, mask);
      steps++;
      if (g_failures > 20) break;
    }
  }
  CHECK(phys >= 500 && traces >= 8 && steps >= 5000, "vectors file is incomplete");
  printf("%d number cases, %d traces, %d cycles\n", phys, traces, steps);
  return report();
}
