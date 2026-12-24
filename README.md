# LoRa adaptive-SF rocket link simulator

A rocket and a ground station agree on their LoRa spreading factor (SF) as the flight goes on: a slow,
far-reaching SF when the signal is weak, a fast one when it is strong. This page simulates a whole flight and
shows each cycle of that exchange, including the awkward moment when a reply is lost while the SF is changing.

You can also lose packets on command (DATA, REPORTs or both) and follow, step by step, how the protocol reacts
and recovers. A short tour on the page shows where everything is.

Live page: https://boonyakorntanrattanakorn.github.io/lora-dynamic-protocol/

It is plain HTML, CSS and JavaScript modules: no framework, no build step, no outside requests.

## Run it locally

Browsers only load JavaScript modules over http, so serve the folder:

    python -m http.server 8000

Then open http://localhost:8000.

## Run the tests

With Node.js 20 or newer:

    node --test

## Deploy

It is a static site. On GitHub: Settings, Pages, "Deploy from a branch", then pick the branch and the root folder.
The empty `.nojekyll` file makes GitHub serve the files as they are. All paths are relative.

## Files

| File | What it holds |
| --- | --- |
| `index.html`, `style.css`, `app.js`, `controls.js` | The page, playback and settings |
| `timeline.js`, `timeline.css`, `charts.js`, `charts.css` | The cycle timeline, the detail view and the charts |
| `explain.js` | One or two plain sentences for each cycle |
| `recovery.js` | The story of a commanded packet loss and the recovery from it |
| `tour.js`, `tour.css` | The guided tour of the page |
| `params.js` | Settings, their limits and checks, and the shareable URL |
| `config.js` | Defaults, flight presets, randomness levels and scripted scenarios |
| `protocol.js` | LoRa airtime and sensitivity, and the two protocol state machines |
| `flight.js` | The rocket flight and the standard atmosphere |
| `channel.js` | Path loss and the random parts of the link |
| `sim.js` | Runs the flight cycle by cycle |
| `random.js` | Seeded random numbers |
| `tokens.css` | Colours and type |
| `*.test.mjs` | Tests |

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
9. The ground station listens on every SF the rocket could be on.

Rule 9 is what keeps the two ends together when a REPORT is lost. Turn it off on the page to see what happens without it.

## The model and its limits

This is a teaching model. It does not predict the range of a real link, and it has not been checked against flight data.

- **Flight:** a point mass with thrust, drag, gravity, wind and two parachutes, in the International Standard
  Atmosphere. The motor is sized to reach the chosen height. The drag curve is assumed.
- **Path loss:** free-space loss, then the larger of a flat-ground reflection loss and the smooth round-Earth
  diffraction loss of ITU-R Recommendation P.526 (first term only, typical land). No terrain, buildings or trees.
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
