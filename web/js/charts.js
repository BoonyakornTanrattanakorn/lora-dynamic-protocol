// charts.js: whole-flight charts on one shared time axis. Drawing is rebuilt only when the run or the
// size changes; each frame just moves the playhead. Colours are CSS variables, so themes need no redraw.
// On a big enough screen ("fit") the charts fill the element given exactly; otherwise they stack.
import { sensitivity } from './sim/protocol.js';

const NS = 'http://www.w3.org/2000/svg';
const R = 8;                                     // shared right gutter
const FIT = '(min-width: 1100px) and (min-height: 580px)';
const PHASES_H = 16, AXIS_H = 24, FOOT_H = 18, GAP = 4, NOTE_H = 18; // fit mode; see charts.css
const CLAMP_LO = -20, CLAMP_HI = 60;
const PHASE_NAMES = { pad: 'Pad', ascent: 'Ascent', descent: 'Descent', landed: 'Landed' };

function make(tag, attrs, parent, text) {
  const e = tag === 'div' || tag === 'span' ? document.createElement(tag) : document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text !== undefined) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}
const minus = s => String(s).replace('-', '−');
const num = (v, d = 0) => minus(v.toFixed(d) === (-0).toFixed(d) ? (0).toFixed(d) : v.toFixed(d));
const sfVar = sf => `var(--sf${sf})`;
const dist = m => m >= 2000 ? `${num(m / 1000, 1)} km` : `${num(m)} m`;

function niceStep(span, count) {
  const raw = span / count, p = 10 ** Math.floor(Math.log10(raw));
  return p * [1, 2, 5, 10].find(m => m * p >= raw);
}
const timeStep = (span, count) =>
  [1, 2, 5, 10, 20, 30, 60, 100, 120, 200, 300, 500, 600, 1000, 1200, 2000].find(s => span / s <= count)
  ?? niceStep(span, count);

// Runs of consecutive cycles with the same key: [from, to) pairs.
function runs(rows, key) {
  const out = [];
  rows.forEach((r, i) => {
    const k = key(r, i), last = out[out.length - 1];
    if (last && last.k === k) last.to = i + 1; else out.push({ k, from: i, to: i + 1 });
  });
  return out;
}

export function createCharts(el, { onSeek } = {}) {
  const root = make('div', { class: 'ch-root' }, el);
  const plots = make('div', { class: 'ch-plots', tabindex: '0', role: 'slider', 'aria-label': 'Flight time, one step per cycle' }, root);
  const tip = make('div', { class: 'ch-tip', 'aria-hidden': 'true' }, root);
  tip.hidden = true;

  const query = matchMedia(FIT);
  let view = null, built = {}, W = 0, PW = 0, n = 0, overlays = [];
  let fit = false, tall = 0, L = 38, keys = [];  // L: left gutter; keys: legend of the fit foot line
  let hover = null, kbTip = false, press = null, shown = '', tipFor = '';

  const x = pos => L + pos / n * PW;             // pos in cycles: cycle i covers [i, i+1)
  const xt = t => x(t / view.run.c.cycleS + 0.5); // row i is sampled at t = i * cycleS, drawn mid-cycle

  const has = test => view.run.rows.some(test);
  function legendItem(parent, item) {
    const span = make('span', { class: 'ch-key' }, parent);
    if (item.key) make('span', { class: `ch-swatch ch-swatch-${item.key}`, style: item.color ? `--c:${item.color}` : '' }, span);
    make('span', {}, span, item.text);
  }
  function panel(title, height, { legend = [], shade = true, cls = '' } = {}) {
    const box = make('div', { class: `ch-panel ${cls}` }, plots);
    if (fit) keys.push(...legend);
    else if (title) {
      const head = make('div', { class: 'ch-head' }, box);
      make('span', { class: 'ch-title' }, head, title);
      for (const item of legend) legendItem(head, item);
    }
    const svg = make('svg', { width: W, height, viewBox: `0 0 ${W} ${height}`, 'aria-hidden': 'true' }, box);
    if (shade) for (const p of runs(view.run.rows, r => r.phase)) {
      if (p.k === 'pad' || p.k === 'landed') make('rect', { class: 'ch-ground', x: x(p.from), y: 0, width: x(p.to) - x(p.from), height }, svg);
      if (p.from) make('line', { class: 'ch-phase', x1: x(p.from), x2: x(p.from), y1: 0, y2: height }, svg);
    }
    return svg;
  }
  // Fit mode: the title sits in the left gutter, on two lines if it would run into a tick label.
  function gutterTitle(svg, title) {
    if (!fit) return;
    let room = L - 4;
    for (const t of svg.querySelectorAll('text.ch-tick'))
      if (+t.getAttribute('y') < 22) room = Math.min(room, +t.getAttribute('x') - t.getComputedTextLength() - 5);
    const text = make('text', { class: 'ch-gtitle', x: 0, y: 10 }, svg, title);
    const cut = title.lastIndexOf(' ');
    if (cut < 0 || text.getComputedTextLength() <= room) return;
    text.textContent = '';
    make('tspan', { x: 0 }, text, title.slice(0, cut));
    make('tspan', { x: 0, dy: 12 }, text, title.slice(cut + 1));
  }
  function overlay(svg, h = +svg.getAttribute('height')) { // call last, so it lies over the data
    overlays.push({
      dim: make('rect', { class: 'ch-dim', y: 0, height: h }, svg),
      cross: make('line', { class: 'ch-cross', y1: 0, y2: h, visibility: 'hidden' }, svg),
      head: make('line', { class: 'ch-playhead', y1: 0, y2: h }, svg),
    });
  }
  function yAxis(svg, ticks, y, fmt) {
    for (const v of ticks) {
      make('line', { class: 'ch-grid', x1: L, x2: L + PW, y1: y(v), y2: y(v) }, svg);
      make('text', { class: 'ch-tick', x: L - 5, y: y(v) + 3.5, 'text-anchor': 'end' }, svg, fmt(v));
    }
  }
  const note = (text) => make('div', { class: 'ch-note', title: text }, plots, text);
  const bar = (svg, from, to, y, h, attrs, min = 1) =>
    make('rect', { x: x(from), y, height: Math.max(0, h), width: Math.max(min, x(to) - x(from)), ...attrs }, svg);

  function phaseHeader() {
    const svg = panel(null, fit ? PHASES_H : 18, { shade: false, cls: 'ch-phases' });
    const items = runs(view.run.rows, r => r.phase).map(p => {
      const text = make('text', { class: 'ch-phasename', y: 12 }, svg, PHASE_NAMES[p.k] ?? p.k);
      const w = text.getComputedTextLength(), mid = (x(p.from) + x(p.to)) / 2;
      return { text, w, mid, left: mid - w / 2 };
    });
    // Short phases (pad, ascent) would overlap: push right, then back in from the right edge.
    let edge = fit ? L : 0;
    for (const it of items) { it.left = Math.max(it.left, edge); edge = it.left + it.w + 8; }
    edge = W;
    for (let i = items.length - 1; i >= 0; i--) { const it = items[i]; it.left = Math.min(it.left, edge - it.w); edge = it.left - 8; }
    for (const it of items) it.text.setAttribute('x', it.left);
  }

  function marginPanel(height) {
    const { rows, c } = view.run, adaptive = c.mode === 'adaptive';
    const sens = c.ladder.map(sf => sensitivity(sf, c));
    const upAt = p => p < c.ladder.length - 1 ? c.upDb + sens[p + 1] - sens[p] : null;
    let min = 0, max = adaptive ? c.upDb : 10;
    for (const r of rows) {
      min = Math.min(min, r.margin); max = Math.max(max, r.margin);
      if (adaptive && upAt(r.p) !== null) max = Math.max(max, upAt(r.p));
    }
    const lo = Math.max(CLAMP_LO, Math.floor((min - 2) / 10) * 10), hi = Math.min(CLAMP_HI, Math.ceil((max + 2) / 10) * 10);
    const H = height ?? (W > 700 ? 230 : 190), y = v => 6 + (hi - Math.max(lo, Math.min(hi, v))) / (hi - lo) * (H - 12);

    const legend = [...new Set(rows.map(r => r.p))].sort((a, b) => a - b)
      .map(p => ({ key: 'line', color: sfVar(c.ladder[p]), text: `SF${c.ladder[p]}` }));
    if (adaptive) legend.push({ key: 'down', text: `Slow down below ${num(c.downDb)} dB` }, { key: 'up', text: 'Speed up above' });
    else legend.push({ text: 'Fixed SF, so no switching' });
    const over = min < lo || max > hi || rows.some(r => r.margin > hi || r.margin < lo);
    if (over) legend.push({ key: 'clip', text: `Beyond ${num(lo)} to ${num(hi)} dB, drawn at the edge` });
    const svg = panel('Link margin, dB', H, { legend, cls: 'ch-chart ch-margin' });

    const step = niceStep(hi - lo, fit ? Math.max(1.5, Math.min(5, (H - 12) / 13)) : 5), ticks = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
    make('rect', { class: 'ch-lost', x: L, y: y(0), width: PW, height: Math.max(0, y(lo) - y(0)) }, svg);
    yAxis(svg, ticks, y, num);

    make('line', { class: 'ch-zero', x1: L, x2: L + PW, y1: y(0), y2: y(0) }, svg);
    if (adaptive) {
      make('line', { class: 'ch-down', x1: L, x2: L + PW, y1: y(c.downDb), y2: y(c.downDb) }, svg);
      let d = '', pen = false;
      for (const s of runs(rows, r => r.p)) {
        const v = upAt(s.k);
        if (v === null) { pen = false; continue; }
        d += `${pen ? 'L' : 'M'}${x(s.from)} ${y(v)}H${x(s.to)}`; pen = true;
      }
      if (d) make('path', { class: 'ch-up', d }, svg);
    }

    // One line per stretch on one SF: margin is relative to the SF, so it must not join across a switch.
    const bin = n / PW > 1.3 ? Math.ceil(n / PW * 2.5) : 1;
    for (const s of runs(rows, r => r.p)) {
      const color = sfVar(c.ladder[s.k]), mid = [], top = [], bottom = [];
      for (let i = s.from; i < s.to; i += bin) {
        const part = rows.slice(i, Math.min(s.to, i + bin)).map(r => r.margin), px = x(i + part.length / 2);
        mid.push(`${px} ${y(part.reduce((a, b) => a + b) / part.length)}`);
        top.push(`${px} ${y(Math.max(...part))}`); bottom.unshift(`${px} ${y(Math.min(...part))}`);
      }
      if (bin > 1) make('path', { class: 'ch-range', d: `M${top.join('L')}L${bottom.join('L')}Z`, style: `fill:${color};stroke:${color}` }, svg);
      if (mid.length > 1) make('path', { class: 'ch-line', d: `M${mid.join('L')}`, style: `stroke:${color}` }, svg);
      if (mid.length === 1 || n <= 60) for (const m of mid) {
        const [cx, cy] = m.split(' ');
        make('circle', { cx, cy, r: n <= 60 ? 4 : 1.2, style: `fill:${color}` }, svg);
      }
    }
    // Small arrows show where values left the scale, spaced out along long stretches.
    for (const [test, at, dir] of [[v => v > hi, 1, 1], [v => v < lo, H - 1, -1]])
      for (const s of runs(rows, r => test(r.margin))) if (s.k)
        for (let m = (x(s.from) + Math.min(x(s.to), x(s.from) + 8)) / 2; m < x(s.to); m += 12)
          make('path', { class: 'ch-clip', d: `M${m - 3.5} ${at + dir * 5}L${m} ${at}L${m + 3.5} ${at + dir * 5}Z` }, svg);
    if (!fit || y(lo) - y(0) >= 13)
      make('text', { class: 'ch-label', x: L + 4, y: Math.min(H - 3, y(0) + 12) }, svg, 'Link lost below 0 dB');
    gutterTitle(svg, 'Link margin, dB');
    overlay(svg);
  }

  function sfPanel(height) {
    const { rows, c } = view.run, k = c.ladder.length, top = fit ? 14 : 15;
    const lane = fit ? (height - top - 2) / k : 15, H = fit ? height : top + k * lane + 2;
    const every = lane < 10 ? 2 : 1, thick = Math.min(6, lane - 3); // very thin lanes: label every other one
    const laneY = i => top + (k - 1 - i) * lane;
    const apart = runs(rows, r => !r.inSync).filter(s => s.k);
    const svg = panel('SF in use', H, {
      cls: 'ch-chart ch-sf',
      legend: [{ key: 'solid', text: 'Rocket sends on' }, { key: 'pale', text: 'Ground listens on' },
               ...(apart.length ? [{ key: 'apart', text: 'Out of step' }] : [])],
    });
    c.ladder.forEach((sf, i) => {
      if (i % every === 0) make('text', { class: 'ch-tick', x: L - 5, y: laneY(i) + lane / 2 + 3.5, 'text-anchor': 'end' }, svg, `SF${sf}`);
      make('line', { class: 'ch-grid', x1: L, x2: L + PW, y1: laneY(i) + lane / 2, y2: laneY(i) + lane / 2 }, svg);
      for (const s of runs(rows, r => r.listen.includes(i))) if (s.k)
        bar(svg, s.from, s.to, laneY(i) + 1, lane - 2, { class: 'ch-listen', style: `fill:${sfVar(sf)}` });
    });
    for (const s of apart) bar(svg, s.from, s.to, top, k * lane, { class: 'ch-apart' }, 2);
    for (const s of runs(rows, r => r.p))
      bar(svg, s.from, s.to, laneY(s.k) + (lane - thick) / 2, thick, { style: `fill:${sfVar(c.ladder[s.k])}` });
    let free = 0;                                // label as many stretches as fit without touching
    for (const s of apart) {
      bar(svg, s.from, s.to, top - 3, 3, { class: 'ch-bad' }, 3);
      const px = Math.min(x(s.from), L + PW - 62);
      if (px >= free) { make('text', { class: 'ch-badtext', x: px, y: top - 5 }, svg, 'Out of step'); free = px + 90; }
    }
    gutterTitle(svg, 'SF in use');
    overlay(svg);
  }

  function packetPanel(height) {
    const { rows } = view.run, H = height ?? 56, base = fit ? H - 7 : 40, ph = fit ? base - 5 : 34;
    const y = v => base - v * ph;
    const few = n <= 40;
    const lostReports = few && rows.some(r => r.report === 'lost');
    const svg = panel('DATA received', H, {
      cls: 'ch-chart ch-packets',
      legend: [{ key: 'got', text: 'Share of packets sent', low: true },
               ...(has(r => r.received === 0) ? [{ key: 'apart', text: 'Blackout: none received' }] : []),
               ...(lostReports ? [{ text: '✕ REPORT lost' }] : [])],
    });
    yAxis(svg, ph >= 26 ? [0, 0.5, 1] : ph >= 11 ? [0, 1] : [1], y, v => `${v * 100}%`);
    const bin = Math.max(1, Math.ceil(n / PW));
    for (let i = 0; i < n; i += bin) {
      const part = rows.slice(i, i + bin), sent = part.reduce((a, r) => a + r.packets.length, 0);
      const share = sent ? part.reduce((a, r) => a + r.received, 0) / sent : 0;
      const w = x(i + part.length) - x(i), gap = w > 4 ? 1 : 0;
      if (share) make('rect', { class: 'ch-got', x: x(i) + gap, y: y(share), width: Math.max(0.6, w - 2 * gap), height: base - y(share) }, svg);
    }
    for (const s of runs(rows, r => r.received === 0)) if (s.k)
      bar(svg, s.from, s.to, base + (fit ? 2 : 3), fit ? 5 : 8, { class: 'ch-bad' }, 1.5);
    if (lostReports) rows.forEach((r, i) => {
      if (r.report === 'lost') make('text', { class: 'ch-label', x: x(i + 0.5), y: fit ? base - 1 : H - 1, 'text-anchor': 'middle' }, svg, '✕');
    });
    gutterTitle(svg, 'DATA received');
    overlay(svg);
  }

  function trackPanel(title, values, scale, peak, label, height) {
    const { rows, c, track } = view.run, H = height ?? 86, base = H - (fit ? 4 : 6), end = rows[n - 1].t;
    const ph = base - (fit ? 6 : 8), max = peak.v / scale || 1;
    // Fit mode keeps the scale tight and only picks tick steps that leave room for their labels.
    const step = niceStep(max * 1.25, fit ? Math.max(1.5, Math.min(4, ph / 13)) : 3);
    const top = fit ? max * 1.2 : Math.ceil(max * 1.22 / step) * step;
    const y = v => base - v / scale / top * ph;
    const svg = panel(title, H, { cls: 'ch-chart ch-track' });
    const ticks = [];
    for (let i = 0; i * step <= top + step / 2; i++) ticks.push(i * step);
    yAxis(svg, ticks.filter(v => v <= top + 1e-9), v => base - v / top * ph, v => String(+v.toFixed(2)));

    // Keep the low and high of every half pixel, so short peaks survive.
    const pts = [[0, 0]];
    let cell = null, a, b;
    const flush = () => { if (cell !== null) pts.push(...(a[2] === b[2] ? [a] : a[2] < b[2] ? [a, b] : [b, a])); };
    for (let i = 0; i < track.T.length; i++) {
      const t = track.T[i] + c.padS;
      if (t > end) break;
      const q = [t, values[i], i], key = Math.floor(xt(t) * 2);
      if (key !== cell) { flush(); cell = key; a = b = q; }
      else { if (q[1] < a[1]) a = q; if (q[1] > b[1]) b = q; }
    }
    flush();
    if (end > c.padS + track.landT) pts.push([c.padS + track.landT, 0], [end, 0]);
    if (end <= c.padS) pts.push([end, 0]);
    else pts.splice(1, 0, [c.padS, 0]);
    make('path', { class: 'ch-curve', d: 'M' + pts.map(p => `${xt(p[0])} ${y(p[1])}`).join('L') }, svg);
    if (n <= 60) rows.forEach((r, i) => make('circle', { class: 'ch-dot', cx: x(i + 0.5), cy: y(title[0] === 'H' ? r.h : r.v), r: 3 }, svg));

    if (peak.t <= end) {
      const px = xt(peak.t), py = y(peak.v);
      make('circle', { class: 'ch-dot', cx: px, cy: py, r: 3.5 }, svg);
      const text = make('text', { class: 'ch-label', y: Math.max(10, py - 4) }, svg, label);
      const w = text.getComputedTextLength();
      text.setAttribute('x', Math.max(L + 2, px + 6 + w > L + PW ? px - 6 - w : px + 6));
    }
    gutterTitle(svg, title);
    overlay(svg);
  }

  function axisPanel() {
    const { rows, c } = view.run, svg = panel(null, fit ? AXIS_H : 32, { shade: false, cls: 'ch-axis' });
    make('line', { class: 'ch-base', x1: L, x2: L + PW, y1: 9, y2: 9 }, svg);
    const first = -c.padS, last = (n - 1) * c.cycleS - c.padS, step = timeStep(n * c.cycleS, Math.max(3, PW / 55));
    for (let t = Math.ceil(first / step) * step; t <= last + 1e-9; t += step) {
      const px = xt(t + c.padS);
      make('line', { class: 'ch-base', x1: px, x2: px, y1: 9, y2: 13 }, svg);
      make('text', { class: 'ch-tick', x: px, y: fit ? 23 : 24, 'text-anchor': px > W - 16 ? 'end' : px < L + 12 ? 'start' : 'middle' }, svg, minus(+t.toFixed(2)));
    }
    for (const key of Object.keys(view.faults ?? {})) {
      const i = +key;
      if (!(i >= 0 && i < rows.length)) continue;
      const px = x(i + 0.5);
      make('path', { class: 'ch-fault', d: `M${px} 1L${px + 4} 9H${px - 4}Z` }, svg);
    }
    overlay(svg, 9);                             // leave the time labels undimmed
    const foot = make('div', { class: 'ch-foot' }, plots);
    const faults = Object.keys(view.faults ?? {}).length ? '▲ Losses and faults you added' : '';
    const faded = 'Faded: what happens if nothing changes';
    if (fit) {                                   // one line, most important first, cut off at the end
      make('text', { class: 'ch-tick', x: 0, y: 23 }, svg, 'T+, s');
      if (faults) keys.push({ text: faults });
      keys.sort((a, b) => !!a.low - !!b.low);
      for (const item of [...keys, { text: faded }]) legendItem(foot, item);
      return;
    }
    make('span', {}, foot, 'Seconds from liftoff (T+)');
    if (faults) make('span', {}, foot, faults);
    make('span', {}, foot, faded);
  }

  // Fit mode: share what the phase names, axis, foot and notes leave among the charts.
  function share(names) {
    const notes = names.filter(name => name.endsWith('Note')).length;
    const charts = names.length - notes;
    const free = tall - PHASES_H - AXIS_H - FOOT_H - notes * (NOTE_H + GAP) - charts * GAP;
    const out = {}, on = name => names.includes(name);
    const split = (a, b, part, total) => {
      if (on(a) && on(b)) { out[a] = Math.round(total * part); out[b] = total - out[a]; }
      else if (on(a) || on(b)) out[on(a) ? a : b] = total;
    };
    if (on('sf')) {
      const lanes = view.run.c.ladder.length * 11 + 14;
      out.sf = !on('height') ? Math.round(free * 0.6)
        : Math.min(Math.round(Math.max(lanes, free * 0.36)), free - 44); // leave the other two usable
      if (!on('height')) out.data = free - out.sf;
      else split('height', 'data', 0.6, free - out.sf);
    } else split('margin', 'speed', 0.65, free);
    return out;
  }

  function build() {
    const { rows, c, track } = view.run;
    n = rows.length; L = fit ? 92 : 38; PW = Math.max(10, W - L - R); overlays = []; keys = [];
    plots.textContent = '';
    phaseHeader();
    const more = !!view.moreCharts, flies = rows[n - 1].t > c.padS;
    const main = !fit || !more, extra = more;    // fit swaps the two sets; stacked mode adds the second
    const names = [];
    if (main) names.push(flies ? 'height' : 'heightNote', 'sf', 'data');
    if (extra) names.push(view.script ? 'marginNote' : 'margin');
    if (extra && flies) names.push('speed');
    if (extra && !flies && !main) names.push('speedNote');
    const size = fit ? share(names) : {};

    if (main && !flies) note(fit || !more ? 'Height: the rocket stays on the pad for all of these cycles.'
      : 'Height and speed: the rocket stays on the pad for all of these cycles.');
    if (main && flies) {
      const km = track.apogeeM >= 2000;
      trackPanel(`Height, ${km ? 'km' : 'm'}`, track.H, km ? 1000 : 1,
        { t: c.padS + track.apogeeT, v: track.apogeeM }, `Apogee ${dist(track.apogeeM)}`, size.height);
    }
    if (main) { sfPanel(size.sf); packetPanel(size.data); }
    if (extra) {
      if (view.script) note(fit ? 'Link margin is not shown: this script uses a perfect radio channel.'
        : 'Link margin is not shown. This script replaces the radio channel with a perfect one, so only the scripted losses drop anything.');
      else marginPanel(size.margin);
    }
    if (extra && flies) {
      let k = 0;
      for (let i = 0; i < track.T.length && track.T[i] <= track.apogeeT; i++) if (track.V[i] > track.V[k]) k = i;
      trackPanel('Speed, m/s', track.V, 1, { t: c.padS + track.T[k], v: track.maxSpeed },
        `Top ${num(track.maxSpeed)} m/s, Mach ${num(track.maxMach, 1)}`, size.speed);
    }
    if (names.includes('speedNote')) note('Speed: the rocket stays on the pad for all of these cycles.');
    axisPanel();
    plots.setAttribute('aria-valuemin', '0');
    plots.setAttribute('aria-valuemax', String(n - 1));
    shown = tipFor = '';
  }

  function facts(i) {
    const { rows, c } = view.run, r = rows[i];
    return {
      time: `T+ ${minus(+(r.t - c.padS).toFixed(2))} s`, phase: PHASE_NAMES[r.phase] ?? r.phase,
      sf: `SF${r.sf}`, listen: r.listen.map(p => `SF${c.ladder[p]}`).join(', '),
      margin: view.script ? 'not used (perfect channel)' : `${num(r.margin, 1)} dB`,
      height: dist(r.h), speed: `${num(r.v)} m/s`, distance: dist(r.link.d),
      packets: `${r.received} of ${r.packets.length}`, inSync: r.inSync,
    };
  }
  function showTip(i, px, py) {
    const id = `${i}`;
    if (tipFor !== id) {
      const f = facts(i);
      tip.textContent = '';
      make('div', { class: 'ch-tiphead' }, tip, `${f.time}, ${f.phase.toLowerCase()}, cycle ${i}`);
      const extra = (name, value) => view.moreCharts ? [[name, value]] : [];
      for (const [name, value] of [...extra('Margin', f.margin), ['Rocket SF', f.sf], ['Ground listens', f.listen],
        ['DATA received', f.packets], ['Height', f.height], ...extra('Speed', f.speed), ...extra('Slant distance', f.distance)]) {
        const row = make('div', { class: 'ch-tiprow' }, tip);
        make('span', {}, row, name); make('span', {}, row, value);
      }
      if (!f.inSync) make('div', { class: 'ch-tipbad' }, tip, '⚠ Out of step');
      tipFor = id;
    }
    tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const left = px + 12 + w <= W ? px + 12 : px - 12 - w;
    let tx = Math.max(0, Math.min(W - w, left));
    let ty = Math.max(0, Math.min(plots.offsetHeight - h, py - h / 2));
    if (fit) {
      // Fixed, so the element's overflow cannot clip it. A tip taller than the box sticks out above.
      const box = root.getBoundingClientRect();
      tx += box.left;
      ty = Math.max(0, box.top + (h > tall ? tall - h : Math.max(0, Math.min(tall - h, py - h / 2))));
    }
    tip.style.left = `${tx}px`;
    tip.style.top = `${ty}px`;
  }

  function hoverDraw() {
    let i = hover?.i, px = hover?.x, py = hover?.y;
    if (i === undefined && kbTip && view) { i = view.cycle; px = x(i + 0.5); py = 0; }
    const on = i !== undefined && i < n;
    for (const o of overlays) {
      o.cross.setAttribute('visibility', on ? 'visible' : 'hidden');
      if (on) { o.cross.setAttribute('x1', x(i + 0.5)); o.cross.setAttribute('x2', x(i + 0.5)); }
    }
    if (on) showTip(i, px, py); else tip.hidden = true;
  }

  function render(v) {
    view = v;
    const fitting = query.matches;
    el.classList.toggle('ch-host', fitting);
    root.classList.toggle('ch-fit', fitting);
    const width = root.clientWidth, height = fitting ? el.clientHeight : 0;
    if (!v?.run?.rows.length || !width || (fitting && !height)) return;
    const faults = Object.keys(v.faults ?? {}).join();
    const more = !!v.moreCharts;
    if (built.run !== v.run || built.width !== width || built.height !== height || built.fit !== fitting
      || built.faults !== faults || built.script !== v.script || built.more !== more) {
      W = width; fit = fitting; tall = height;
      build();
      built = { run: v.run, width, height, fit, faults, script: v.script, more };
      if (hover && hover.i >= n) hover = null;
      hoverDraw();
    }
    const px = x(Math.min(n, v.cycle + (v.frac ?? 1))), key = `${px.toFixed(1)}`;
    if (shown !== key) {
      for (const o of overlays) {
        o.dim.setAttribute('x', px); o.dim.setAttribute('width', Math.max(0, L + PW - px));
        o.head.setAttribute('x1', px); o.head.setAttribute('x2', px);
      }
      shown = key;
    }
    if (built.cycle !== v.cycle || !plots.hasAttribute('aria-valuenow')) {
      const f = facts(Math.min(n - 1, v.cycle));
      plots.setAttribute('aria-valuenow', String(v.cycle));
      plots.setAttribute('aria-valuetext', `${f.time}, ${f.phase}, ${f.sf}, ${v.moreCharts ? `margin ${f.margin}` : `height ${f.height}`}, ${f.packets} packets received${f.inSync ? '' : ', out of step'}`);
      built.cycle = v.cycle;
      if (kbTip) hoverDraw();
    }
  }

  function at(e) {
    const box = plots.getBoundingClientRect(), px = e.clientX - box.left;
    return { i: Math.max(0, Math.min(n - 1, Math.floor((px - L) / PW * n))), x: px, y: e.clientY - box.top };
  }
  const seek = i => { if (n) onSeek?.(Math.max(0, Math.min(n - 1, i))); };

  plots.addEventListener('pointerdown', e => {
    if (!view || e.button !== 0) return;
    kbTip = false;
    press = { x: e.clientX, drag: e.pointerType !== 'touch' };
    hover = at(e); hoverDraw();
    if (press.drag) { plots.setPointerCapture(e.pointerId); seek(hover.i); }
  });
  plots.addEventListener('pointermove', e => {
    if (!view) return;
    kbTip = false;
    // A finger may be scrolling the page: only scrub once it has clearly moved sideways.
    if (press && !press.drag && Math.abs(e.clientX - press.x) > 8) { press.drag = true; plots.setPointerCapture(e.pointerId); }
    hover = at(e); hoverDraw();
    if (press?.drag) seek(hover.i);
  });
  plots.addEventListener('pointerup', e => {
    if (press && !press.drag) seek(at(e).i);
    press = null;
  });
  plots.addEventListener('pointercancel', () => { press = null; hover = null; hoverDraw(); });
  plots.addEventListener('pointerleave', e => {
    if (press?.drag || e.pointerType === 'touch') return;
    hover = null; hoverDraw();
  });
  plots.addEventListener('keydown', e => {
    if (!view || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape') { kbTip = false; hover = null; hoverDraw(); return; }
    const to = {
      ArrowLeft: view.cycle - 1, ArrowDown: view.cycle - 1, ArrowRight: view.cycle + 1, ArrowUp: view.cycle + 1,
      PageDown: view.cycle - 10, PageUp: view.cycle + 10, Home: 0, End: n - 1,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault(); e.stopPropagation();
    kbTip = true; hover = null;
    seek(to);
    hoverDraw();
  });
  plots.addEventListener('blur', () => { kbTip = false; hoverDraw(); });

  // Watch both: in fit mode the element's size leads (the root is out of flow), stacked the root's width.
  const sizes = new ResizeObserver(() => {
    if (view && root.clientWidth && (root.clientWidth !== built.width || (query.matches && el.clientHeight !== built.height))) render(view);
  });
  sizes.observe(root); sizes.observe(el);
  query.addEventListener('change', () => { if (view) render(view); });
  return { render };
}
