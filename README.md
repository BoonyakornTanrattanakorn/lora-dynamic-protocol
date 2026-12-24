# LoRa dynamic protocol

A protocol that lets a rocket and a ground station change their LoRa spreading factor (SF) together during a flight:
a slow, far-reaching SF when the signal is weak, a fast one when it is strong. The hard part is staying together when a
message is lost while the SF is changing.

This repository holds a [C++ library](cpp/README.md) of the protocol, and a simulator that runs in the browser:
**https://boonyakorntanrattanakorn.github.io/lora-dynamic-protocol/**

It plays a whole flight cycle by cycle. You can lose packets on command (DATA, REPORTs or both) and follow, step by step,
how the protocol reacts and recovers. A short tour on the page shows where everything is.

## Layout

| Folder | What it holds |
| --- | --- |
| `web/` | The simulator |
| `web/index.html`, `web/css/` | The page and its styles |
| `web/js/` | The page's code: playback (`app.js`), the controls (`controls.js`), the timeline, charts and tour, settings and links (`params.js`), and the sentences that explain a cycle or a loss (`explain.js`, `recovery.js`) |
| `web/js/sim/` | The simulation, with no page code in it: the protocol (`protocol.js`), the flight (`flight.js`), the radio path (`channel.js`), the run itself (`sim.js`), random numbers and defaults |
| `web/test/` | Tests |
| `cpp/` | The C++ library, its examples and tests |
| `.github/workflows/` | Runs the tests and publishes `web/` |

## Run the simulator

It is plain HTML, CSS and JavaScript modules: no framework, no build step, no outside requests. Browsers only load
modules over http, so serve the folder:

    cd web
    python -m http.server 8000

Then open http://localhost:8000. For the tests, with Node.js 22 or newer:

    cd web
    node --test

Every push to `main` that touches `web/` is tested and then published to GitHub Pages. In a fork, choose "GitHub Actions"
under Settings, Pages first.

## The C++ library

`cpp/` holds the same protocol as plain C++11, for a microcontroller or a PC. It works with any LoRa library: write a small
class with five methods (set the SF, start receiving, start sending, sending done, get a packet), or use the ready-made
adapter for RadioLib. There are examples for a rocket and a ground station on an ESP32, for your own radio, and a
simulated link that runs on a PC. See [cpp/README.md](cpp/README.md).

It is tested against the simulator's protocol code, but **not yet on real radios**.

## The protocol

Time is split into cycles (1 s by default). The rocket sends DATA packets, then listens. The ground station
answers with one REPORT that names the SF for the next cycle. HOME is the slowest SF in the list.

1. Both start in HOME.
2. Speed up only after the requested SF itself has had enough spare signal for several cycles in a row.
3. Slow down at once when the spare signal gets too small.
4. Every change of SF is a trial until a REPORT arrives on the new SF.
5. A failed trial ends on the slower of the two SFs.
6. One change at a time.
7. The ground station stays silent if it heard nothing.
8. After too many cycles without a REPORT the rocket goes HOME. After too many silent cycles the ground station does too.
9. Optional, off by default: the ground station listens on every SF the rocket could be on. Without it, it listens only
   on the SF it last asked for.

Without rule 9, a REPORT lost during a change of SF can leave the two ends apart until both fall back to HOME. Rule 9
prevents that, but the radio then has to scan several SFs, which can cost a packet. Turn it on under Experiments to compare.

## The model and its limits

This is a teaching model. It does not predict the range of a real link, and it has not been checked against flight data.

- **Flight:** a point mass with thrust, drag, gravity, wind and two parachutes, in the International Standard
  Atmosphere. The motor is sized to reach the chosen height. The drag curve is assumed.
- **Path loss:** free-space loss, then the larger of a flat-ground reflection loss and the smooth round-Earth
  diffraction loss of ITU-R Recommendation P.526 (first term only, typical land). No terrain, buildings or trees.
  The ground antenna is 2 m high by default, which costs a lot of signal once the rocket is on the ground: the default
  10 km flight loses contact after landing.
- **Antennas:** a monopole at each end, with the quarter-wave pattern. Together they give +6 dB when side-on to each
  other and −6 dB when both point end-on, for example while the rocket climbs overhead. The rocket's antenna points
  along its path on the way up and hangs upright under the parachute. The two limits are chosen, and real nulls can be
  deeper. Polarisation is ignored. How a landed rocket lies is unknown, so its own antenna counts as 0 dB and the extra loss
  after landing stands for the rest.
- **Random parts:** slow fading, per-packet Rician fading, antenna nulls, noise, interference bursts and
  measurement error. Their sizes are chosen, not measured.
- **Radio:** sensitivity is the thermal noise floor plus a noise figure and the required signal-to-noise ratio of
  each SF. With randomness on, the chance that a packet arrives rises smoothly around that point. Coding rate, preamble, header mode
  and low data rate optimisation only change airtime. With CRC off a real radio would pass damaged packets on
  unnoticed; here they are still counted as lost.
- **Listening on several SFs:** the model simply charges one lost DATA packet for the scan. Whether real hardware
  can do this depends on the radio and the settings.
- **Randomness off** removes all of these, so every run is the same: a packet arrives exactly when its margin is
  zero or more. A link that sits just below that point is then lost completely, instead of now and then.
- **Bandwidth:** 7.8 to 500 kHz. Narrow bandwidths reach further but make packets last seconds, so they need a longer
  cycle. Below 62.5 kHz real radios also need very accurate clocks, and the Doppler shift of a fast rocket matters.
  Neither is modelled.
- Legal limits on power, frequency and airtime are not checked.

## Credits and related work

- [LoRaWAN ADR survey](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7571005/): the standard way LoRaWAN adapts
  data rate. It was designed for nodes that do not move.
- [Wijesuriya 2025](https://arxiv.org/abs/2507.19938): tried a dynamic SF protocol on single-channel radios, then
  chose a fixed SF because of switching delay and overhead.
- [Kim et al. 2020, ASFS](https://pmc.ncbi.nlm.nih.gov/articles/PMC7070984): the receiver finds the SF by scanning
  the preamble. Rule 9 depends on this kind of scan.
- TBS Crossfire: a radio control link that switches between 150 Hz and 50 Hz modes by link quality.
- ITU-R Recommendation P.526, "Propagation by diffraction".

## License

MIT. See [LICENSE](LICENSE).
