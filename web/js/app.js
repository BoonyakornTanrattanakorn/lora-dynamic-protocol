// State, playback, status, URL and comparison. The simulation itself lives in sim.js.
import { DEFAULTS, RANDOMNESS, FLIGHTS, SCRIPTS } from './sim/config.js';
import { runFlight, compareModes } from './sim/sim.js';
import { validate, encodeHash, decodeHash } from './params.js';
import { createTimeline, createDetail } from './timeline.js';
import { createCharts } from './charts.js';
import { createSettings, createFaults, createTabs, fixButton, distance, h } from './controls.js';
import { lossGroups, recovery } from './recovery.js';
import { createTour, STEPS } from './tour.js';

const $ = id => document.getElementById(id);
const SPEEDS = [0.25, 0.5, 1, 2, 5, 10, 20];
// Everything a scripted scenario depends on; rule 9 is left as the visitor has it.
const RADIO_PROTOCOL = ['ladder', 'bwHz', 'cr', 'preamble', 'payload', 'reportBytes', 'crc', 'implicitHeader', 'ldro', 'txDbm',
  'freqMHz', 'noiseFigureDb', 'antennaSwingDb', 'antennaGainDb', 'uplinkOffsetDb', 'cycleS', 'guardS', 'gapS', 'upDb', 'downDb', 'upCycles', 'missLimit', 'mode'];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fit = matchMedia('(min-width: 1100px) and (min-height: 580px)');     // the one-screen layout, as in style.css
const clone = o => ({ ...o, ladder: Array.isArray(o.ladder) ? [...o.ladder] : o.ladder });

let params = clone(DEFAULTS);
const view = { run: null, cycle: 0, frac: 0, selected: 0, playing: false, speed: 1, detailed: true, faults: {}, script: null, moreCharts: false };
let pinned = null, check = { errors: [], warnings: [] }, stale = false, totals = null;

function fatal(message) {
  $('fatal').hidden = false;
  $('fatal').textContent = `Something went wrong: ${message}. Reload the page, or use “Reset settings”.`;
}
addEventListener('error', e => fatal(e.message));

const timeline = createTimeline($('timeline'), { onSelect: i => { pinned = i === view.cycle ? null : i; draw(); } });
const detail = createDetail($('detail'), { onStep: d => seek(view.selected + d) });
const follow = h('button', { type: 'button', id: 'follow', hidden: true, onclick: () => { pinned = null; draw(); } }, 'Follow playback again');
$('detail').querySelector('.tl-actions').append(follow);
const charts = createCharts($('charts'), { onSeek: i => seek(i, view.playing) });
const settings = createSettings($('groups'), {
  onChange: changes => setParams(changes), onReset: resetSettings, onShow: () => tabs.select('settings'),
  tools: { randomness: $('random-tools') },
});
const scriptButtons = Object.entries(SCRIPTS).map(([key, s]) =>
  h('button', { type: 'button', onclick: () => chooseScript(key) }, s.label));
const faultPanel = createFaults($('break'), $('experiments'), {
  scripts: scriptButtons, onLose: () => losePackets(), onSwitchLose: loseReport,
  onForce: force => {
    const at = addFault({ force }, 1);
    if (at) faultPanel.say(`Added to cycle ${at.from}.${view.playing ? '' : ' Press play or step forward to see it.'}`);
  },
  onClear: () => setFaults({}),
  onSeek: cycle => { seek(cycle); showTimeline(); },
  onRule9: on => setParams({ rule9: on }),
  onRemove: (from, to) => {
    faultPanel.say('');
    setFaults(Object.fromEntries(Object.entries(view.faults).filter(([k]) => +k < from || +k > to)));
  },
});

// On a small screen the panel is a sheet at the bottom: pressing the open tab folds it away.
const tabs = createTabs($('panel-tabs'), {
  label: 'Controls',
  tabs: [['settings', 'Settings', $('settings')], ['lose', 'Lose packets', $('break')], ['experiments', 'Experiments', $('experiments')]],
  onSelect: (id, again) => $('panel').classList.toggle('closed', again && !$('panel').classList.contains('closed')),
});
function showTab(id) {
  if (id) tabs.select(id);
  $('panel').classList.toggle('closed', !id);
}

// ---- running ----
function safeCheck(c) {
  try { return validate(c); }
  catch (e) { return { errors: [{ key: '', message: `These settings could not be checked (${e.message}).` }], warnings: [] }; }
}
// Faults can come from a hand-edited link, so keep only what the simulation understands.
function cleanFaults(faults, c) {
  const out = {};
  for (const [k, f] of Object.entries(faults ?? {})) {
    if (!(Number.isInteger(+k) && +k >= 0) || !f) continue;
    const g = {};
    for (const key of ['dropReport', 'dropData']) {
      const v = f[key];                             // true (all), or the chance that each packet is lost
      if (v === true || (typeof v === 'number' && v > 0 && v < 1)) g[key] = v;
    }
    if (Number.isInteger(f.force) && f.force >= 0 && f.force < c.ladder.length) g.force = f.force;
    if (Object.keys(g).length) out[+k] = g;
  }
  return out;
}
function setRun(c, faults, script) {
  const run = runFlight(c, faults, script);
  const packets = [], blackout = [];
  let sum = 0, silent = 0, longest = 0;
  for (const r of run.rows) {
    sum += r.received; silent = r.received ? 0 : silent + 1; longest = Math.max(longest, silent);
    packets.push(sum); blackout.push(longest * run.c.cycleS);
  }
  view.run = run;
  totals = { packets, blackout };
  $('pos').max = run.rows.length - 1;
}
// Returns false when the settings are invalid; the last valid run then stays, marked out of date.
function rerun() {
  check = safeCheck(params);
  stale = check.errors.length > 0;
  if (!stale) {
    try {
      view.faults = cleanFaults(view.faults, params);
      setRun(params, view.faults, view.script);
      $('fatal').hidden = true;
      scheduleCompare();
    } catch (e) { stale = true; fatal(e.message); }
  }
  if (!view.run) setRun(DEFAULTS, {}, null);          // a broken link on first load: show the default flight
  if (stale) { view.playing = false; view.frac = 1; }
  if (stale && !compared) $('compare-sum').textContent = 'Fix the settings to run the comparison.';
  view.cycle = Math.min(view.cycle, view.run.rows.length - 1);
  settings.update(params, check);
  settings.facts(view.run);
  problems();
  return !stale;
}
function problems() {
  const box = $('problems'), track = view.run.track;
  box.hidden = !stale && track.ok !== false;
  box.replaceChildren(
    ...(stale ? [h('p', {}, h('strong', {}, 'The results below are out of date. '), 'Fix these settings to run again:'),
      ...check.errors.map((e, i) => h('p', {}, e.message,
        // Several messages can share one fix; show its button once.
        fixButton(check.errors.findIndex(o => o.fix?.label === e.fix?.label) === i ? e.fix : null, setParams)))] : []),
    ...(!stale && track.ok === false ? [h('p', {}, 'No reasonable motor reaches this apogee, so the flight shown falls short.')] : []));
}

function fromStart() {
  pinned = null;
  view.cycle = 0;
  view.frac = view.playing ? 0 : 1;
}
function setParams(changes) {
  const onlyRule9 = Object.keys(changes).every(k => k === 'rule9');
  Object.assign(params, changes);
  if (Object.keys(changes).some(k => k in RANDOMNESS.off)) params.randomness = 'custom';
  if (!onlyRule9) {
    // Rule 9 is a comparison switch, so it keeps the faults and the place; anything else starts over.
    view.faults = {};
    view.script = null;
    faultPanel.say('');
    fromStart();
  }
  rerun();
  saveHash();
  draw();
}
function setFaults(faults) {
  view.faults = faults;
  if (!Object.keys(faults).length) faultPanel.say('');
  rerun();
  saveHash();
  draw();
}
const nextCycle = () => Math.min(view.cycle + 1, view.run.rows.length - 1);
// Returns the cycles that got the fault, or nothing if it could not be added.
function addFault(inject, count) {
  if (stale) return;
  const faults = { ...view.faults }, from = nextCycle(), to = Math.min(from + count, view.run.rows.length) - 1;
  for (let i = from; i <= to; i++) faults[i] = { ...faults[i], ...inject };
  setFaults(faults);
  return { from, to };
}
function losePackets() {
  if (stale) return;
  if (view.cycle >= view.run.rows.length - 1) return faultPanel.say('This is the last cycle. Go back to an earlier one, then try again.');
  const { inject, n } = faultPanel.choice();
  const { from, to } = addFault(inject, n);
  showTimeline();
  if (!view.playing && !reducedMotion) togglePlay();
  faultPanel.say(`Losing packets in ${from === to ? `cycle ${from}` : `cycles ${from} to ${to}`}.${view.playing ? '' : ' Press “+1 cycle” to watch.'}`);
}
// On the slowest SF a loss has little to show, so the tour first moves to a faster SF in the air, if there is one.
function loseInFlight() {
  if (stale) return;
  const { rows } = view.run, flying = r => r.phase === 'ascent' || r.phase === 'descent';
  const steady = i => [0, 1, 2].every(k => rows[i + k]?.p > 0 && rows[i + k].report === 'ok' && flying(rows[i + k]));
  if (!view.script && !steady(view.cycle)) {
    const at = rows.findIndex((r, i) => steady(i));
    if (at >= 0) seek(at);
  }
  losePackets();
}
// Only the small layout scrolls; there the open sheet covers the lower part of the page.
function showTimeline() {
  if (!fit.matches && !tour.active) $('playback').scrollIntoView({ block: 'start', behavior: reducedMotion ? 'auto' : 'smooth' });
}
function loseReport() {
  if (stale) return;
  const at = nextCycle(), row = view.run.rows[at], { p, prev, confirmed } = row.header, ladder = view.run.c.ladder;
  // What the ground will ask for when told to use profile f (the same choice Ground.endCycle makes).
  const asks = f => confirmed ? f : f >= p ? p : Math.min(p, prev);
  const force = [p + 1, p - 1, ...ladder.keys()].find(f => f >= 0 && f < ladder.length && asks(f) !== p);
  if (!row.received) return faultPanel.say(`In cycle ${at} the ground station hears nothing, so it sends no REPORT to lose. Step forward and try again.`);
  if (force === undefined) return faultPanel.say(ladder.length < 2 ? 'There is only one SF, so there is nothing to switch to.'
    : `Cycle ${at} is a trial on the slower SF, so no switch can be asked for. Step forward and try again.`);
  setFaults({ ...view.faults, [at]: { ...view.faults[at], force, dropReport: true } });
  faultPanel.say(`Cycle ${at}: the ground station asks for SF${ladder[asks(force)]} and that REPORT is lost; the rocket stays on SF${ladder[p]}. ${view.playing ? '' : 'Step forward to watch.'}`);
}

// ---- playback ----
function seek(i, playing = false) {
  if (stale) return;
  pinned = null;
  view.cycle = Math.max(0, Math.min(view.run.rows.length - 1, Math.round(i)));
  view.playing = playing;
  view.frac = playing ? 0 : 1;
  wake();
  draw();
}
function togglePlay() {
  if (stale) return;
  if (view.playing) { view.playing = false; view.frac = 1; }
  else {
    const last = view.run.rows.length - 1;
    if (view.frac >= 1) view.cycle = view.cycle < last ? view.cycle + 1 : 0;
    view.frac = 0;
    view.playing = true;
    wake();
  }
  draw();
}
let raf = 0, before = null;
function wake() { if (view.playing && !raf) { before = null; raf = requestAnimationFrame(tick); } }
function tick(now) {
  raf = 0;
  if (!view.playing) return;
  // A hidden tab stops frames; capping the step keeps the flight from leaping ahead on return.
  const dt = before === null ? 0 : Math.min(0.25, Math.max(0, now - before) / 1000);
  before = now;
  view.frac += dt * view.speed / view.run.c.cycleS;
  const last = view.run.rows.length - 1;
  while (view.frac >= 1 && view.cycle < last) { view.cycle++; view.frac--; }
  if (view.frac >= 1) { view.frac = 1; view.playing = false; }
  draw();
  if (view.playing) raf = requestAnimationFrame(tick);
}

// ---- drawing ----
const STATUS = [['sf', 'Rocket SF'], ['listen', 'Ground station listens on'], ['sync', 'Link state'], ['margin', 'Margin'],
  ['miss', 'Missed REPORTs in a row'], ['packets', 'Packets received'], ['phase', 'Flight phase'], ['height', 'Height'],
  ['speed', 'Speed'], ['slant', 'Slant distance'], ['time', 'Time since start'], ['blackout', 'Longest blackout']];
const TILES = ['sf', 'listen', 'sync', 'packets'];    // always shown; the rest are under “More numbers”
const cells = {};
for (const [key, label] of STATUS) {
  cells[key] = h('dd', { id: `s-${key}`, className: key === 'listen' ? 'listen' : '' });
  document.querySelector(TILES.includes(key) ? '#status' : '#more-status .status').append(h('div', {}, h('dt', {}, label), cells[key]));
}
const shownText = {};
function put(key, text, build) {
  if (shownText[key] === text) return;               // avoid rebuilding nodes on every frame
  shownText[key] = text;
  cells[key].replaceChildren(...(build ? build() : [text]));
}
const sfMark = sf => h('span', {}, h('span', { className: 'sw', style: `--sw: var(--sf${sf})` }), `SF${sf}`);
const round = (x, d = 0) => x.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });

function status() {
  const { rows, c } = view.run, row = rows[view.cycle], done = view.frac >= 1;
  const counted = done ? view.cycle : view.cycle - 1;
  put('sf', `${row.sf}`, () => [sfMark(row.sf)]);
  const listen = row.listen.map(i => c.ladder[i]);
  put('listen', listen.join(), () => listen.map(sfMark));
  put('sync', String(row.inSync), () => [h('span', { className: row.inSync ? 'state-ok' : 'state-bad' },
    row.inSync ? '✓ In agreement' : '✕ Out of agreement')]);
  put('margin', `${row.margin >= 0 ? '+' : '−'}${round(Math.abs(row.margin), 1)} dB`);
  const miss = !done || c.mode !== 'adaptive' ? row.header.miss : row.report === 'ok' ? 0 : row.header.miss + 1;
  put('miss', c.mode === 'adaptive' ? `${miss} (limit ${c.missLimit})` : 'not used');
  put('packets', round(counted < 0 ? 0 : totals.packets[counted]));
  put('phase', { pad: 'On the pad', ascent: 'Climbing', descent: 'Descending', landed: 'Landed' }[row.phase] ?? row.phase);
  put('height', `${round(row.h)} m`);
  put('speed', `${round(row.v)} m/s`);
  put('slant', distance(row.link.slant));
  put('time', `${round(row.t, c.cycleS % 1 ? 1 : 0)} s`);
  put('blackout', `${round(counted < 0 ? 0 : totals.blackout[counted], c.cycleS % 1 ? 1 : 0)} s`);
}

// The story of one run of losses, told line by line as playback gets there.
let told = { run: null }, watched = -1;
function story() {
  const { run, cycle, frac } = view;
  if (told.run !== run) {
    // Read from the rows, so the losses of a scripted example count too.
    const lost = run.rows.flatMap((r, i) => r.inject.dropData || r.inject.dropReport ? [[i, r.inject]] : []);
    told = { run, groups: lossGroups(Object.fromEntries(lost)), stories: new Map() };
    watched = -1;
  }
  watched = Math.max(watched, frac >= 1 ? cycle : cycle - 1);
  const group = told.groups.findLast(g => g.from <= cycle) ?? told.groups[0];
  if (!group) return faultPanel.story('No losses yet. Press “Lose packets” to see how the link reacts and recovers.', [], cycle);
  if (cycle < group.from) return faultPanel.story(`Losses start in cycle ${group.from}.`, [], cycle);
  if (!told.stories.has(group.from)) told.stories.set(group.from, recovery(run.rows, run.c, group).steps);
  const steps = told.stories.get(group.from).filter(s => s.cycle <= watched);
  const where = group.from === group.to ? `cycle ${group.from}` : `cycles ${group.from} to ${group.to}`;
  faultPanel.story(steps.length ? `Losses in ${where}. Select a line to go there.` : 'Lines appear here as each cycle finishes.', steps, cycle);
}

function draw() {
  view.detailed = view.speed <= 5;
  view.selected = pinned === null ? view.cycle : Math.min(pinned, view.run.rows.length - 1);
  try {
    status();
    const last = view.run.rows.length - 1;
    $('play').textContent = view.playing ? 'Pause' : 'Play';
    for (const id of ['play', 'back', 'fwd', 'restart', 'pos']) $(id).disabled = stale;
    $('pos').value = view.cycle;
    $('where').textContent = `Cycle ${view.cycle} of ${last}${view.cycle === last && !view.playing ? ' (end)' : ''}`;
    follow.hidden = pinned === null;
    moreChartsText();
    $('live').classList.toggle('stale', stale);
    faultPanel.update({ faults: view.faults, cycle: view.cycle, c: view.run.c, disabled: stale });
    story();
    timeline.render(view);
    detail.render(view);
    charts.render(view);
    scenario();
  } catch (e) {
    view.playing = false;
    fatal(e.message);
    console.error(e);
  }
}

// ---- flights, scripts and playback controls ----
const flightButtons = Object.keys(FLIGHTS).map(key => h('button', { type: 'button', onclick: () => {
  settings.cancel();
  setParams({ ...FLIGHTS[key] });
} }, key.replace('km', ' km')));
$('flights').append(...flightButtons);
$('level').append(...['off', 'calm', 'typical', 'harsh', 'custom'].map(v => h('option', { value: v }, v[0].toUpperCase() + v.slice(1))));
$('speed').append(...SPEEDS.map(v => h('option', { value: v }, `${v}×`)));
$('speed').value = '1';

function scenario() {
  Object.values(FLIGHTS).forEach((f, i) => flightButtons[i].setAttribute('aria-pressed',
    !view.script && Object.entries(f).every(([k, v]) => params[k] === v)));
  Object.keys(SCRIPTS).forEach((k, i) => scriptButtons[i].setAttribute('aria-pressed', view.script === k));
  $('unscript').hidden = $('script-note').hidden = !view.script;
  $('script-note').textContent = view.script ? `Scripted example: ${SCRIPTS[view.script].label}` : '';
  $('level').value = params.randomness;
}
function chooseScript(key) {
  settings.cancel();
  for (const k of RADIO_PROTOCOL) params[k] = clone(DEFAULTS)[k];
  view.script = key;
  view.faults = {};
  view.playing = false;
  pinned = null;
  view.cycle = SCRIPTS[key].pauseAt;
  view.frac = 1;
  faultPanel.say('');
  rerun();
  saveHash();
  draw();
  showTimeline();
}
function leaveScript() { view.script = null; view.faults = {}; faultPanel.say(''); fromStart(); rerun(); saveHash(); draw(); }
$('unscript').onclick = leaveScript;
$('level').onchange = () => {
  const level = $('level').value;
  if (level === 'custom') return setParams({ randomness: 'custom' });
  settings.cancel();
  // Set the level last: the individual fields it brings must not turn it into "custom".
  Object.assign(params, RANDOMNESS[level]);
  setParams({ randomness: level });
};
$('reseed').onclick = () => setParams({ seed: 1 + Math.floor(Math.random() * 999999) });
function resetSettings() { settings.cancel(); params = clone(DEFAULTS); setParams({}); leaveScript(); }
$('play').onclick = togglePlay;
$('restart').onclick = () => seek(0, view.playing);
$('back').onclick = () => seek(view.cycle - 1);
$('fwd').onclick = () => seek(view.cycle + 1);
$('pos').oninput = () => seek(+$('pos').value, view.playing);
$('speed').onchange = () => { view.speed = +$('speed').value; draw(); };
$('more-charts').onclick = () => { view.moreCharts = !view.moreCharts; draw(); };
// With one screen to fill, the other charts take the place of the main ones; otherwise they are added below.
function moreChartsText() {
  const text = !view.moreCharts ? 'Show link margin and speed' : fit.matches ? 'Show height, SF and DATA' : 'Hide link margin and speed';
  if ($('more-charts').textContent !== text) $('more-charts').textContent = text;
}

// ---- pop-ups ----
const menu = $('menu');
document.addEventListener('click', e => {
  const open = e.target.closest?.('[data-dialog]');
  if (open) $(open.dataset.dialog).showModal();
  if (e.target.closest?.('.dlg-close')) e.target.closest('dialog').close();
  if (e.target.matches?.('dialog')) {                // the backdrop belongs to the dialog, so look at where the press was
    const r = e.target.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.target.close();
  }
  if (menu.open && (open || !menu.contains(e.target))) menu.open = false;
});
addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !menu.open) return;
  menu.open = false;
  menu.firstElementChild.focus();
});

// ---- tour ----
function seenTour() {
  $('invite').hidden = true;
  try { localStorage.setItem('tour', '1'); } catch { /* private mode: the strip returns next visit */ }
}
const tour = createTour({
  steps: STEPS({
    pause: () => { if (view.playing) togglePlay(); },
    losePackets: loseInFlight,
    tab: showTab,
  }),
  onEnd: seenTour,
});
const startTour = () => { seenTour(); tour.start(); };
$('tour-open').onclick = $('invite-start').onclick = startTour;
$('invite-no').onclick = seenTour;
function invite() {
  let seen = null;
  try { seen = localStorage.getItem('tour'); } catch { /* storage blocked: offer it */ }
  $('invite').hidden = !!seen || location.hash.length > 1;
}
addEventListener('keydown', e => {
  if (e.code !== 'Space' || e.ctrlKey || e.metaKey || e.altKey || tour.active || document.querySelector('dialog[open]')) return;
  if (e.target.closest?.('button, input, select, textarea, a, summary, [tabindex], [role=button], [role=slider]')) return;
  e.preventDefault();
  if (!e.repeat) togglePlay();
});
addEventListener('resize', () => draw());

// ---- theme and link ----
$('theme').value = document.documentElement.dataset.theme ?? 'auto';
$('theme').onchange = () => {
  const t = $('theme').value;
  if (t === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  try { localStorage.setItem('theme', t); } catch { /* private mode: the choice lasts for this visit */ }
  draw();
};
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => draw());

let hashTimer = 0, writtenHash = location.hash.slice(1);
function writeHash() {
  clearTimeout(hashTimer);
  hashTimer = 0;
  try {
    writtenHash = encodeHash({ params, faults: view.faults, script: view.script });
    history.replaceState(null, '', writtenHash ? `#${writtenHash}` : location.pathname + location.search);
  } catch (e) { console.warn('Could not update the link', e); }
}
function saveHash() { clearTimeout(hashTimer); hashTimer = setTimeout(writeHash, 250); }
$('copy').onclick = async () => {
  settings.flush();
  writeHash();
  try {
    await navigator.clipboard.writeText(location.href);
    $('copied').textContent = 'Copied';
  } catch { $('copied').textContent = 'Copy it from the address bar'; }
  setTimeout(() => $('copied').textContent = '', 3000);
};

function load() {
  settings.cancel();
  let state = { params: clone(DEFAULTS), faults: {}, script: null };
  try { state = decodeHash(location.hash.slice(1)); }
  catch (e) { console.warn('Could not read the link', e); }
  params = state.params;
  view.script = state.script && SCRIPTS[state.script] ? state.script : null;
  view.faults = state.faults ?? {};
  view.playing = !view.script && !reducedMotion;
  pinned = null;
  view.cycle = 0;
  view.frac = view.playing ? 0 : 1;
  faultPanel.say('');
  if (rerun() && view.script) view.cycle = Math.min(SCRIPTS[view.script].pauseAt, view.run.rows.length - 1);
  wake();
  draw();
}
addEventListener('hashchange', () => { if (location.hash.slice(1) !== writtenHash) { writtenHash = location.hash.slice(1); load(); } });

// ---- comparison ----
let compareTimer = 0, compared = '';
function scheduleCompare() {
  const key = JSON.stringify({ ...params, mode: null });
  if (key === compared) return;
  clearTimeout(compareTimer);
  $('compare').style.opacity = $('compare-sum').style.opacity = 0.45;
  compareTimer = setTimeout(() => {
    try { compare(params); compared = key; } catch (e) { $('compare-sum').textContent = `The comparison failed: ${e.message}`; }
    $('compare').style.opacity = $('compare-sum').style.opacity = '';
  }, 500);
}
function compare(c) {
  const list = compareModes(c), name = m => m === 'adaptive' ? 'Adaptive' : `Fixed SF${c.ladder[m]}`;
  const secs = s => `${round(s, c.cycleS % 1 ? 1 : 0)} s`;
  $('compare').tBodies[0].replaceChildren(...list.map(r => h('tr', {},
    h('td', {}, r.mode === 'adaptive' ? name(r.mode) : h('span', {},
      h('span', { className: 'sw', style: `--sw: var(--sf${c.ladder[r.mode]})` }), name(r.mode))),
    h('td', {}, round(r.packets)), h('td', {}, secs(r.longestBlackoutS)), h('td', {}, round(r.switches)))));
  const [a, ...fixed] = list;
  const most = fixed.reduce((x, y) => y.packets > x.packets ? y : x);
  const steady = fixed.reduce((x, y) => y.longestBlackoutS < x.longestBlackoutS ? y : x);
  const versus = (x, y) => {
    const off = y ? Math.round(Math.abs(x / y - 1) * 100) : x ? 100 : 0;
    if (x === y) return 'the same number of packets as';
    return y ? `${round(off)}% ${x > y ? 'more' : 'fewer'} packets than` : 'more packets than';
  };
  const lead = !most.packets ? 'No fixed SF received anything.' : Math.abs(a.packets / most.packets - 1) < 0.005
    ? `Here adaptive received about as many packets (${round(a.packets)}) as ${name(most.mode).replace('F', 'f')}, the best fixed SF for packets (${round(most.packets)}).`
    : `Here adaptive received ${versus(a.packets, most.packets)} ${name(most.mode).replace('F', 'f')}, the best fixed SF for packets.`;
  let text = `${lead} `
    + `Its longest blackout was ${secs(a.longestBlackoutS)}, against ${secs(most.longestBlackoutS)} for ${name(most.mode).replace('F', 'f')}`;
  text += steady.mode === most.mode ? '.'
    : ` and ${secs(steady.longestBlackoutS)} for ${name(steady.mode).replace('F', 'f')} (${round(steady.packets)} packets).`;
  $('compare-sum').textContent = text + (c.randomness === 'off' ? '' : ' One random seed is one example, not an average.');
  $('compare-note').textContent = 'Same settings and random seed for every row, over the full flight. Faults you added are ignored.'
    + (view.script ? ' The scripted scenario on screen is not used here.' : '');
}

window.__app = { get view() { return view; }, get params() { return params; } };
$('boot').remove();
invite();
load();
