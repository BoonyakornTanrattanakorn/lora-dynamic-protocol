// charts.js: whole-flight charts on one shared time axis. Drawing is rebuilt only when the run or the
// size changes; each frame just moves the playhead. Colours are CSS variables, so themes need no redraw.
import { sensitivity } from './protocol.js';

const NS = 'http://www.w3.org/2000/svg';
const L = 38, R = 8;                             // shared plot gutters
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

  let view = null, built = {}, W = 0, PW = 0, n = 0, overlays = [];
  let hover = null, kbTip = false, press = null, shown = '', tipFor = '';

  const x = pos => L + pos / n * PW;             // pos in cycles: cycle i covers [i, i+1)
  const xt = t => x(t / view.run.c.cycleS + 0.5); // row i is sampled at t = i * cycleS, drawn mid-cycle

  const has = test => view.run.rows.some(test);
  function panel(title, height, { legend = [], shade = true, cls = '' } = {}) {
    const box = make('div', { class: `ch-panel ${cls}` }, plots);
    if (title) {
      const head = make('div', { class: 'ch-head' }, box);
      make('span', { class: 'ch-title' }, head, title);
      for (const item of legend) {
        const span = make('span', { class: 'ch-key' }, head);
        if (item.key) make('span', { class: `ch-swatch ch-swatch-${item.key}`, style: item.color ? `--c:${item.color}` : '' }, span);
        make('span', {}, span, item.text);
      }
    }
    const svg = make('svg', { width: W, height, viewBox: `0 0 ${W} ${height}`, 'aria-hidden': 'true' }, box);
    if (shade) for (const p of runs(view.run.rows, r => r.phase)) {
      if (p.k === 'pad' || p.k === 'landed') make('rect', { class: 'ch-ground', x: x(p.from), y: 0, width: x(p.to) - x(p.from), height }, svg);
      if (p.from) make('line', { class: 'ch-phase', x1: x(p.from), x2: x(p.from), y1: 0, y2: height }, svg);
    }
    return svg;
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
  const note = (text) => make('div', { class: 'ch-note' }, plots, text);
  const bar = (svg, from, to, y, h, attrs, min = 1) =>
    make('rect', { x: x(from), y, height: h, width: Math.max(min, x(to) - x(from)), ...attrs }, svg);

  function phaseHeader() {
    const svg = panel(null, 18, { shade: false, cls: 'ch-phases' });
    const items = runs(view.run.rows, r => r.phase).map(p => {
      const text = make('text', { class: 'ch-phasename', y: 12 }, svg, PHASE_NAMES[p.k] ?? p.k);
      const w = text.getComputedTextLength(), mid = (x(p.from) + x(p.to)) / 2;
      return { text, w, mid, left: mid - w / 2 };
    });
    // Short phases (pad, ascent) would overlap: push right, then back in from the right edge.
    let edge = 0;
    for (const it of items) { it.left = Math.max(it.left, edge); edge = it.left + it.w + 8; }
    edge = W;
    for (let i = items.length - 1; i >= 0; i--) { const it = items[i]; it.left = Math.min(it.left, edge - it.w); edge = it.left - 8; }
    for (const it of items) it.text.setAttribute('x', it.left);
  }

  function marginPanel() {
    const { rows, c } = view.run, adaptive = c.mode === 'adaptive';
    const sens = c.ladder.map(sf => sensitivity(sf, c));
    const upAt = p => p < c.ladder.length - 1 ? c.upDb + sens[p + 1] - sens[p] : null;
    let min = 0, max = adaptive ? c.upDb : 10;
    for (const r of rows) {
      min = Math.min(min, r.margin); max = Math.max(max, r.margin);
      if (adaptive && upAt(r.p) !== null) max = Math.max(max, upAt(r.p));
    }
    const lo = Math.max(CLAMP_LO, Math.floor((min - 2) / 10) * 10), hi = Math.min(CLAMP_HI, Math.ceil((max + 2) / 10) * 10);
    const H = W > 700 ? 230 : 190, y = v => 6 + (hi - Math.max(lo, Math.min(hi, v))) / (hi - lo) * (H - 12);

    const legend = [...new Set(rows.map(r => r.p))].sort((a, b) => a - b)
      .map(p => ({ key: 'line', color: sfVar(c.ladder[p]), text: `SF${c.ladder[p]}` }));
    if (adaptive) legend.push({ key: 'down', text: `Slow down below ${num(c.downDb)} dB` }, { key: 'up', text: 'Speed up above' });
    else legend.push({ text: 'Fixed SF, so no switching' });
    const over = min < lo || max > hi || rows.some(r => r.margin > hi || r.margin < lo);
    if (over) legend.push({ key: 'clip', text: `Beyond ${num(lo)} to ${num(hi)} dB, drawn at the edge` });
    const svg = panel('Link margin, dB', H, { legend, cls: 'ch-margin' });

    const step = niceStep(hi - lo, 5), ticks = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
    make('rect', { class: 'ch-lost', x: L, y: y(0), width: PW, height: y(lo) - y(0) }, svg);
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
    make('text', { class: 'ch-label', x: L + 4, y: Math.min(H - 3, y(0) + 12) }, svg, 'Link lost below 0 dB');
    overlay(svg);
  }

  function sfPanel() {
    const { rows, c } = view.run, k = c.ladder.length, lane = 15, top = 15, H = top + k * lane + 2;
    const laneY = i => top + (k - 1 - i) * lane;
    const apart = runs(rows, r => !r.inSync).filter(s => s.k);
    const svg = panel('SF in use', H, {
      cls: 'ch-sf',
      legend: [{ key: 'solid', text: 'Rocket sends on' }, { key: 'pale', text: 'Ground listens on' },
               ...(apart.length ? [{ key: 'apart', text: 'Out of step' }] : [])],
    });
    c.ladder.forEach((sf, i) => {
      make('text', { class: 'ch-tick', x: L - 5, y: laneY(i) + lane / 2 + 3.5, 'text-anchor': 'end' }, svg, `SF${sf}`);
      make('line', { class: 'ch-grid', x1: L, x2: L + PW, y1: laneY(i) + lane / 2, y2: laneY(i) + lane / 2 }, svg);
      for (const s of runs(rows, r => r.listen.includes(i))) if (s.k)
        bar(svg, s.from, s.to, laneY(i) + 1, lane - 2, { class: 'ch-listen', style: `fill:${sfVar(sf)}` });
    });
    for (const s of apart) bar(svg, s.from, s.to, top, k * lane, { class: 'ch-apart' }, 2);
    for (const s of runs(rows, r => r.p))
      bar(svg, s.from, s.to, laneY(s.k) + lane / 2 - 3, 6, { style: `fill:${sfVar(c.ladder[s.k])}` });
    let free = 0;                                // label as many stretches as fit without touching
    for (const s of apart) {
      bar(svg, s.from, s.to, top - 3, 3, { class: 'ch-bad' }, 3);
      const px = Math.min(x(s.from), L + PW - 62);
      if (px >= free) { make('text', { class: 'ch-badtext', x: px, y: top - 5 }, svg, 'Out of step'); free = px + 90; }
    }
    overlay(svg);
  }

  function packetPanel() {
    const { rows } = view.run, H = 56, base = 40, y = v => base - v * 34;
    const few = n <= 40;
    const lostReports = few && rows.some(r => r.report === 'lost');
    const svg = panel('DATA received', H, {
      cls: 'ch-packets',
      legend: [{ key: 'got', text: 'Share of packets sent' },
               ...(has(r => r.received === 0) ? [{ key: 'apart', text: 'Blackout: none received' }] : []),
               ...(lostReports ? [{ text: '✕ REPORT lost' }] : [])],
    });
    yAxis(svg, [0, 0.5, 1], y, v => `${v * 100}%`);
    const bin = Math.max(1, Math.ceil(n / PW));
    for (let i = 0; i < n; i += bin) {
      const part = rows.slice(i, i + bin), sent = part.reduce((a, r) => a + r.packets.length, 0);
      const share = sent ? part.reduce((a, r) => a + r.received, 0) / sent : 0;
      const w = x(i + part.length) - x(i), gap = w > 4 ? 1 : 0;
      if (share) make('rect', { class: 'ch-got', x: x(i) + gap, y: y(share), width: Math.max(0.6, w - 2 * gap), height: base - y(share) }, svg);
    }
    for (const s of runs(rows, r => r.received === 0)) if (s.k)
      bar(svg, s.from, s.to, base + 3, 8, { class: 'ch-bad' }, 1.5);
    if (lostReports) rows.forEach((r, i) => {
      if (r.report === 'lost') make('text', { class: 'ch-label', x: x(i + 0.5), y: H - 1, 'text-anchor': 'middle' }, svg, '✕');
    });
    overlay(svg);
  }

  function trackPanel(title, values, scale, peak, label) {
    const { rows, c, track } = view.run, H = 86, base = H - 6, end = rows[n - 1].t;
    const max = peak.v / scale || 1, step = niceStep(max * 1.25, 3), top = Math.ceil(max * 1.22 / step) * step;
    const y = v => base - v / scale / top * (base - 8);
    const svg = panel(title, H, { cls: 'ch-track' });
    const ticks = [];
    for (let i = 0; i * step <= top + step / 2; i++) ticks.push(i * step);
    yAxis(svg, ticks, v => base - v / top * (base - 8), v => String(+v.toFixed(2)));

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
    overlay(svg);
  }

  function axisPanel() {
    const { rows, c } = view.run, svg = panel(null, 32, { shade: false, cls: 'ch-axis' });
    make('line', { class: 'ch-base', x1: L, x2: L + PW, y1: 9, y2: 9 }, svg);
    const first = -c.padS, last = (n - 1) * c.cycleS - c.padS, step = timeStep(n * c.cycleS, Math.max(3, PW / 55));
    for (let t = Math.ceil(first / step) * step; t <= last + 1e-9; t += step) {
      const px = xt(t + c.padS);
      make('line', { class: 'ch-base', x1: px, x2: px, y1: 9, y2: 13 }, svg);
      make('text', { class: 'ch-tick', x: px, y: 24, 'text-anchor': px > W - 16 ? 'end' : px < L + 12 ? 'start' : 'middle' }, svg, minus(+t.toFixed(2)));
    }
    for (const key of Object.keys(view.faults ?? {})) {
      const i = +key;
      if (!(i >= 0 && i < rows.length)) continue;
      const px = x(i + 0.5);
      make('path', { class: 'ch-fault', d: `M${px} 1L${px + 4} 9H${px - 4}Z` }, svg);
    }
    overlay(svg, 9);                             // leave the time labels undimmed
    const foot = make('div', { class: 'ch-foot' }, plots);
    make('span', {}, foot, 'Seconds from liftoff (T+)');
    if (Object.keys(view.faults ?? {}).length) make('span', {}, foot, '▲ Losses and faults you added');
    make('span', {}, foot, 'Faded: what happens if nothing changes');
  }

  function build() {
    const { rows, c, track } = view.run;
    n = rows.length; PW = Math.max(10, W - L - R); overlays = [];
    plots.textContent = '';
    phaseHeader();
    const more = !!view.moreCharts, flies = rows[n - 1].t > c.padS;
    if (!flies) note(`${more ? 'Height and speed' : 'Height'}: the rocket stays on the pad for all of these cycles.`);
    else {
      const km = track.apogeeM >= 2000;
      trackPanel(`Height, ${km ? 'km' : 'm'}`, track.H, km ? 1000 : 1,
        { t: c.padS + track.apogeeT, v: track.apogeeM }, `Apogee ${dist(track.apogeeM)}`);
    }
    sfPanel();
    packetPanel();
    if (more) {
      if (view.script) note('Link margin is not shown. This script replaces the radio channel with a perfect one, so only the scripted losses drop anything.');
      else marginPanel();
    }
    if (more && flies) {
      let k = 0;
      for (let i = 0; i < track.T.length && track.T[i] <= track.apogeeT; i++) if (track.V[i] > track.V[k]) k = i;
      trackPanel('Speed, m/s', track.V, 1, { t: c.padS + track.T[k], v: track.maxSpeed },
        `Top ${num(track.maxSpeed)} m/s, Mach ${num(track.maxMach, 1)}`);
    }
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
    tip.style.left = `${Math.max(0, Math.min(W - w, left))}px`;
    tip.style.top = `${Math.max(0, Math.min(plots.offsetHeight - h, py - h / 2))}px`;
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
    const width = root.clientWidth;
    if (!v?.run?.rows.length || !width) return;
    const faults = Object.keys(v.faults ?? {}).join();
    const more = !!v.moreCharts;
    if (built.run !== v.run || built.width !== width || built.faults !== faults || built.script !== v.script || built.more !== more) {
      W = width;
      build();
      built = { run: v.run, width, faults, script: v.script, more };
      if (hover && hover.i >= n) hover = null;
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

  new ResizeObserver(() => { if (view && root.clientWidth && root.clientWidth !== built.width) render(view); }).observe(root);
  return { render };
}
