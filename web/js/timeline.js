// timeline.js: the main view. A canvas strip of recent cycles, and the selected cycle enlarged.
import { cycleLayout } from './sim/sim.js';
import { sensitivity } from './sim/protocol.js';
import { explain } from './explain.js';

// Canvas rows, CSS px from the top.
const H = 246, HEAD = 13, ROCKET = 31, SENT = 46, BASE = 90, FULL = 36, GAP = 112,
  GROUND = 137, CHIPS = 144, RBASE = 191, RFULL = 24, STATUS = 204;
const SLIDE = 0.15;                              // share of a cycle spent scrolling to the next
const RESULT = {
  ok: 'arrived', lost: 'lost', scan: 'missed while the ground station was scanning several SFs',
  'wrong-sf': 'not heard, the ground station was not listening on this SF',
  cut: 'lost on command',
};
// What became of each packet as drawn: 'cut' marks the ones a loss command killed.
const dataResult = (row, i) => row.dropped?.[i] ? 'cut' : row.packets[i];
const reportResult = row => row.reportDropped ? 'cut' : row.report;
const percent = f => f === true || f === 1 ? '' : `${Math.round(f * 100)}% `;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const tPlus = (row, c) => {
  const s = +(row.t - c.padS).toFixed(1);
  return s < 0 ? `T−${-s} s` : `T+${s} s`;
};
const h = (tag, cls, parent, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  parent?.append(e);
  return e;
};

export function createTimeline(el, { onSelect } = {}) {
  el.classList.add('tl');
  const strip = h('div', 'tl-strip', el);
  strip.tabIndex = 0;
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', 'Timeline of cycles. Left and right arrows select a cycle.');
  const canvas = h('canvas', 'tl-canvas', strip);
  canvas.setAttribute('aria-hidden', 'true');
  const live = h('p', 'tl-sr', el);
  live.setAttribute('aria-live', 'polite');
  const legend = h('div', 'tl-legend', el);
  const ctx = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  let view = null, colors = null, width = 0, drawn = '', labelled = '', legendRun = null;
  let geom = { first: 0, last: -1, cw: 1, offset: 0 };

  function readColors() {
    const css = getComputedStyle(el), get = n => css.getPropertyValue(n).trim();
    colors = { font: get('--font') || 'system-ui, sans-serif' };
    for (const n of ['ink', 'ink-2', 'line', 'line-strong', 'surface', 'sunken', 'critical', 'critical-ink',
      'good-ink', 'sf7', 'sf8', 'sf9', 'sf10', 'sf11', 'sf12']) colors[n] = get(`--${n}`);
  }
  const redraw = () => { colors = null; drawn = ''; if (view) render(view); };
  new ResizeObserver(() => { if (strip.clientWidth !== width) redraw(); }).observe(strip);
  new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw);

  const font = (size, bold) => { ctx.font = `${bold ? '600 ' : ''}${size}px ${colors.font}`; };
  function text(s, x, y, { color = 'ink', size = 12, bold = false, align = 'left', max } = {}) {
    font(size, bold);
    ctx.fillStyle = colors[color];
    ctx.textAlign = align;
    ctx.fillText(s, x, y, max);
  }
  function line(x1, y1, x2, y2, color, w = 1, dash = []) {
    ctx.strokeStyle = colors[color] ?? color;
    ctx.lineWidth = w;
    ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.setLineDash([]);
  }
  const cross = (x, y, r, color, w) => { line(x - r, y - r, x + r, y + r, color, w); line(x - r, y + r, x + r, y - r, color, w); };

  // Shape carries the result, so it still reads at 3 px wide and without colour.
  function packet(result, x, w, base, full, color, mark = true, min = 2.5) {
    const dpr = devicePixelRatio || 1, snap = v => Math.round(v * dpr) / dpr;
    const x0 = snap(x);
    w = Math.max(min, snap(x + w) - x0 - 1 / dpr);
    ctx.fillStyle = ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    if (result === 'ok') ctx.fillRect(x0, base - full, w, full);
    else if (result === 'lost') {
      ctx.strokeRect(x0 + 0.5, base - 9.5, w - 1, 9);
      if (mark && w >= 9) cross(x0 + w / 2, base - 17, 3.5, 'critical', 1.5);
    } else if (result === 'scan') {
      const height = Math.round(full / 2);
      if (w < 8) { ctx.fillRect(x0, base - height, w, height); return; }
      ctx.save();
      ctx.beginPath(); ctx.rect(x0, base - height, w, height); ctx.clip();
      for (let d = -height; d < w; d += 5) line(x0 + d, base, x0 + d + height, base - height, color, 1.5);
      ctx.restore();
      ctx.strokeStyle = color; ctx.lineWidth = 1;
      ctx.strokeRect(x0 + 0.5, base - height + 0.5, w - 1, height - 1);
    } else if (result === 'cut') {               // killed on command: a red dashed ghost, crossed out
      const height = Math.min(full, 24);
      if (w < 9) { ctx.fillStyle = colors.critical; ctx.fillRect(x0, base - 9, w, 9); return; }
      ctx.strokeStyle = colors.critical; ctx.setLineDash([3, 2]);
      ctx.strokeRect(x0 + 0.5, base - height + 0.5, w - 1, height - 1);
      ctx.setLineDash([]);
      const r = Math.min(5, w / 2 - 1.5);
      cross(x0 + w / 2, base - height / 2, r, 'critical', 2);
    } else {                                     // wrong-sf: hangs below the baseline, struck through
      ctx.strokeRect(x0 + 0.5, base + 2.5, w - 1, 9);
      line(x0 - 1, base + 7, x0 + w + 1, base + 7, color, 1);
    }
  }

  function chips(row, c, x, cw, named) {
    const many = row.listen.length > 1;
    let cx = x + 6;
    // One SF needs no words except in the first column; scanning several is always spelled out.
    if (many ? row.listen.length < 3 || cw > 200 : named) {
      const label = many ? 'Scans' : 'Listens';
      text(label, cx, CHIPS + 13, { color: many ? 'ink' : 'ink-2', bold: many });
      font(12, many);
      cx += ctx.measureText(label).width + 7;
    }
    const start = cx;
    for (const i of row.listen) {
      const sf = c.ladder[i];
      font(12, true);
      const w = ctx.measureText(`SF${sf}`).width + 19;
      ctx.fillStyle = colors.surface;
      ctx.strokeStyle = colors[i === row.p ? 'ink' : 'line-strong'];
      ctx.lineWidth = i === row.p ? 2 : 1;
      ctx.beginPath(); ctx.roundRect(cx, CHIPS, w, 18, 3); ctx.fill(); ctx.stroke();
      ctx.fillStyle = colors[`sf${sf}`];
      ctx.fillRect(cx + 4, CHIPS + 5, 8, 8);
      text(`SF${sf}`, cx + 15, CHIPS + 13, { bold: true });
      cx += w + 4;
    }
    if (many) line(start, CHIPS + 22.5, cx - 4, CHIPS + 22.5, 'ink', 2);
  }

  function column(k, x, cw, shown) {
    const { run, faults } = view, c = run.c, row = run.rows[k], L = cycleLayout(row.sf, c);
    const scale = cw / c.cycleS, color = colors[`sf${row.sf}`];
    const done = shown >= L.reportAt + L.reportS, reportOn = shown >= L.reportAt;

    if (!row.header.confirmed) { ctx.fillStyle = colors.sunken; ctx.fillRect(x, 0, cw, H); }
    if (!row.inSync) {
      ctx.save();
      ctx.globalAlpha = 0.14; ctx.fillStyle = colors.critical; ctx.fillRect(x, 0, cw, H);
      ctx.globalAlpha = 1; ctx.fillRect(x, 0, cw, 4);
      ctx.restore();
    }
    line(x + 0.5, 0, x + 0.5, H, 'line');
    text(`Cycle ${row.cycle}`, x + 6, HEAD + 1, { color: 'ink-2' });
    // The trial tag shares the line with the cycle number, at the column's right edge.
    const tag = { align: 'right', bold: true };
    if (done && row.events.includes('confirmed')) text('✓ Confirmed', x + cw - 5, HEAD + 1, { ...tag, color: 'good-ink' });
    else if (!row.header.confirmed) text('Trial', x + cw - 5, HEAD + 1, tag);

    ctx.fillStyle = color;
    ctx.fillRect(x + 6, SENT - 9, 9, 9);
    const got = done ? `, ${row.received} of ${row.packets.length} arrived` : ' sending';
    // A normal result is quiet; one with losses stands out.
    const quiet = done && row.received === row.packets.length;
    text(`SF${row.sf}${got}`, x + 19, SENT, { max: cw - 24, color: quiet ? 'ink-2' : 'ink', bold: done && !quiet });

    line(x, BASE + 0.5, x + cw, BASE + 0.5, 'line-strong');
    row.packets.forEach((_, i) => {
      const at = L.starts[i];
      if (shown <= at) return;
      const whole = shown >= at + L.dataS;
      // A packet still on air has no result yet.
      packet(whole ? dataResult(row, i) : 'ok', x + at * scale, Math.min(L.dataS, shown - at) * scale, BASE, FULL, color, true,
        Math.min(2.5, (L.dataS + c.gapS) * scale));      // never overlap a neighbour when packets are dense
    });

    chips(row, c, x, cw, k === geom.first);
    line(x, RBASE + 0.5, x + cw, RBASE + 0.5, 'line-strong');

    const rx = x + L.reportAt * scale, rw = L.reportS * scale;
    const ax = Math.round(Math.min(rx + rw / 2, x + cw - 8));
    const label = (s, o) => text(s, ax - 10, GAP + 4, { align: 'right', max: cw - 24, ...o });
    if (reportOn && row.report === 'none') {
      const w = Math.max(16, rw), sx = Math.min(rx, x + cw - w - 3);
      ctx.strokeStyle = colors['line-strong']; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
      ctx.strokeRect(sx + 0.5, RBASE - RFULL + 0.5, w, RFULL - 1);
      ctx.setLineDash([]);
      if (c.mode === 'adaptive') label('no REPORT sent', { color: 'ink-2' });
    } else if (reportOn) {
      const sent = done ? reportResult(row) : 'ok';
      packet(sent, rx, Math.max(3, Math.min(L.reportS, shown - L.reportAt) * scale), RBASE, RFULL, color, false);
      if (!done) return;
      const asks = `SF${c.ladder[row.request]}`, change = row.request !== row.p;
      const bottom = RBASE - (sent === 'ok' ? RFULL + 3 : 19);
      if (sent === 'ok') {
        line(ax, bottom, ax, BASE + 8, 'ink', change ? 2 : 1);
        ctx.fillStyle = colors.ink;
        ctx.beginPath(); ctx.moveTo(ax, BASE + 3); ctx.lineTo(ax - 4.5, BASE + 12); ctx.lineTo(ax + 4.5, BASE + 12); ctx.fill();
        const keep = k === geom.first ? `REPORT: keep ${asks}` : `keep ${asks}`;
        label(change ? `REPORT: go ${asks}` : keep, { color: change ? 'ink' : 'ink-2', bold: change });
      } else {
        line(ax, bottom, ax, GAP + 6, 'critical', 2, [4, 3]);
        cross(ax, GAP, 5.5, 'critical', 3);
        label(change ? `${asks} request lost` : 'REPORT lost', { color: 'critical-ink', bold: true });
      }
    }
  }

  function status(k, x, cw, shown) {
    const { run, faults } = view, c = run.c, row = run.rows[k], L = cycleLayout(row.sf, c);
    if (shown < L.reportAt + L.reportS) return;
    const has = e => row.events.includes(e), forced = faults?.[k]?.force;
    const items = [];
    if (!row.inSync) items.push(['Not hearing each other', { color: 'critical-ink', bold: true }]);
    if (row.dropped?.some(Boolean)) items.push([`${percent(row.inject.dropData)}DATA lost on command`, { bold: true }]);
    if (row.reportDropped) items.push(['REPORT lost on command', { bold: true }]);
    if (forced !== undefined && forced !== null) items.push([`Fault: asks SF${c.ladder[forced]}`, { bold: true }]);
    if (has('rocket-home') && has('ground-home')) items.push(['Both back to HOME', { bold: true }]);
    else if (has('rocket-home')) items.push(['Rocket back to HOME', { bold: true }]);
    else if (has('ground-home')) items.push(['Ground back to HOME', { bold: true }]);
    if (has('trial-failed')) items.push(['Trial failed', { color: 'critical-ink' }]);
    if (has('trial-rejected')) items.push(['Trial rejected', {}]);
    items.slice(0, 4).forEach(([s, o], i) => text(s, x + 6, STATUS + i * 12.5, { max: cw - 10, ...o }));
  }

  // While there is still room on the right (the start of a run), say what both sides do next.
  function upcoming(row, c, x) {
    ctx.save();
    ctx.globalAlpha = 0.65;
    text('Next cycle', x + 6, HEAD + 1, { bold: true });
    ctx.fillStyle = colors[`sf${c.ladder[row.next]}`];
    ctx.fillRect(x + 6, SENT - 9, 9, 9);
    text(`SF${c.ladder[row.next]}`, x + 19, SENT);
    chips({ listen: row.nextListen, p: row.next }, c, x, geom.cw, false);
    ctx.restore();
  }

  function draw() {
    const { run, cycle, frac, selected, playing, detailed } = view;
    const c = run.c, total = run.rows.length;
    if (!colors) readColors();
    width = strip.clientWidth;
    if (!width) return;
    const dpr = devicePixelRatio || 1;
    const pw = Math.round(width * dpr), ph = Math.round(H * dpr);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, H);

    const fit = clamp(Math.floor(width / (width < 600 ? 150 : 175)), 1, 7), cw = Math.floor(width / fit);
    const partial = playing && frac < 1;
    const head = clamp(partial && !detailed ? cycle - 1 : cycle, -1, total - 1);
    let first = Math.max(0, head - fit + 1), last = head;
    // While paused, scroll back far enough to show an older selected cycle.
    if (!playing && selected < first) { first = Math.max(0, selected); last = Math.min(head, first + fit - 1); }
    let offset = 0;
    if (partial && detailed && !still.matches && frac < SLIDE && head >= fit) offset = cw * (1 - frac / SLIDE) ** 2;
    geom = { first, last, cw, offset };

    for (let k = Math.max(0, first - (offset ? 1 : 0)); k <= last; k++) {
      const x = (k - first) * cw + offset;
      const shown = k === cycle && partial ? frac * c.cycleS : Infinity;
      column(k, x, cw, shown);
      status(k, x, cw, shown);
    }
    if (!partial && !offset && last === head && head >= 0 && head < total - 1 && last - first + 1 < fit)
      upcoming(run.rows[head], c, (last - first + 1) * cw);
    // Lane names stay put while the cycles scroll under them.
    ctx.lineJoin = 'round';
    for (const [name, y] of [['Rocket', ROCKET], ['Ground station', GROUND]]) {
      line(0, y - 12.5, width, y - 12.5, 'line-strong');
      font(13, true);
      ctx.textAlign = 'left';
      ctx.strokeStyle = colors.surface; ctx.lineWidth = 5;
      ctx.strokeText(name, 6, y + 1);
      text(name, 6, y + 1, { size: 13, bold: true });
    }
    if (selected >= first && selected <= last) {
      ctx.strokeStyle = colors.ink; ctx.lineWidth = 2;
      ctx.strokeRect((selected - first) * cw + offset + 1.5, 1.5, cw - 2, H - 3);
    }
  }

  function drawLegend() {
    const glyph = body => `<svg viewBox="0 0 12 22" width="13" height="24" aria-hidden="true">${body}</svg>`;
    const line = 'stroke="currentColor" fill="none"';
    const base = `<path d="M0 16.5H12" ${line} opacity=".5"/>`;
    // Only the shapes this run actually draws, from the whole run so nothing moves during playback.
    const seen = new Set(['ok']);
    for (const row of view.run.rows) {
      row.packets.forEach((_, i) => seen.add(dataResult(row, i)));
      if (row.report !== 'none') seen.add(reportResult(row));
    }
    const items = [
      ['ok', 'arrived', `<rect x="2" y="0" width="8" height="16" fill="currentColor"/>`],
      ['lost', 'lost', `<rect x="2.5" y="10.5" width="7" height="6" ${line}/>`],
      ['cut', 'lost on command', `<g style="color:var(--critical)"><rect x="1" y="1.5" width="10" height="15" ${line} stroke-dasharray="3 2"/><path d="M3 6l6 6m0-6l-6 6" ${line} stroke-width="1.8"/></g>`],
      ['scan', 'missed while scanning', `<rect x="2.5" y="8.5" width="7" height="8" ${line}/><path d="M2.5 14l7-5M4 16.5l5.5-4" ${line}/>`],
      ['wrong-sf', 'wrong SF', `<rect x="2.5" y="17.5" width="7" height="4" ${line}/><path d="M0 19.5h12" ${line}/>`],
    ].filter(([result]) => seen.has(result)).map(([, name, body]) => `<li>${glyph(base + body)}${name}</li>`);
    const sfs = view.run.c.ladder.map((sf, i) =>
      `<li><i class="tl-swatch" style="background:var(--sf${sf})"></i>SF${sf}${i ? '' : ' (HOME)'}</li>`);
    legend.innerHTML = `<ul aria-label="Packet results">${items.join('')}</ul><ul aria-label="SF colours">${sfs.join('')}</ul>`;
  }

  const summary = k => {
    const row = view.run.rows[k];
    return `Cycle ${k}, ${tPlus(row, view.run.c)}, SF${row.sf}. ${explain(row, view.run.c)}`;
  };

  function render(next) {
    view = next;
    const { run, cycle, frac, selected, playing, detailed } = view;
    if (legendRun !== run) { legendRun = run; drawLegend(); drawn = labelled = ''; }
    const sig = [cycle, playing ? frac : 1, selected, playing, detailed, strip.clientWidth, devicePixelRatio].join();
    if (sig !== drawn) { draw(); drawn = width ? sig : ''; }
    if (!playing && run.rows[selected] && labelled !== String(selected)) {
      labelled = String(selected);
      strip.setAttribute('aria-label', `Timeline. Selected: ${summary(selected)} Left and right arrows select another cycle.`);
    }
  }

  function choose(k) {
    if (!view) return;
    k = clamp(k, 0, Math.min(view.cycle, view.run.rows.length - 1));
    onSelect?.(k);
    live.textContent = summary(k);
  }
  canvas.addEventListener('click', e => {
    const k = geom.first + Math.floor((e.clientX - canvas.getBoundingClientRect().left - geom.offset) / geom.cw);
    if (k >= 0 && k <= geom.last) choose(k);
  });
  strip.addEventListener('keydown', e => {
    if (!view || e.altKey || e.ctrlKey || e.metaKey) return;
    const to = { ArrowLeft: view.selected - 1, ArrowRight: view.selected + 1, Home: 0, End: view.cycle }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    choose(to);
  });
  return { render };
}

/* The selected cycle, enlarged. */

const db = v => Math.round(v * 10) / 10;
const num = (v, sign) => (v < 0 ? '−' : sign && v > 0 ? '+' : '') + Math.abs(v).toFixed(1);

// Rounding the running total keeps the printed rows adding up exactly to the printed result.
function budget(terms) {
  let sum = 0, at = 0;
  return terms.map(([label, value, unit, keep, total]) => {
    if (total) return `<tr class="tl-total"><th scope="row">${label}</th><td>${num(at)} ${unit}</td></tr>`;
    sum += value;
    const shown = db(db(sum) - at);
    at = db(sum);
    if (!shown && !keep) return '';
    return `<tr><th scope="row">${label}</th><td>${num(shown, unit === 'dB')} ${unit}</td></tr>`;
  }).join('');
}

function tables(row, c) {
  const l = row.link, sf = `SF${row.sf}`, sens = sensitivity(row.sf, c);
  const data = [
    ['TX power', c.txDbm, 'dBm', true],
    ['Rocket antenna', l.antRocket, 'dB'],
    ['Ground antenna', l.antGround, 'dB'],
    ['Extra antenna gain', c.antennaGainDb, 'dB'],
    ['Free-space loss', -l.fspl, 'dB', true],
    ['Ground and curvature loss', -l.ground, 'dB'],
    ['Landed loss', -l.landed, 'dB'],
    ['Slow fading', row.ch.slow, 'dB'],
    ['Spin dropout', -row.ch.nullLoss, 'dB'],
    ['Received power', 0, 'dBm', true, true],
    ['Noise rise', -row.ch.noiseDown, 'dB'],
    [`Subtract sensitivity of ${sf} <small>${num(sens)} dBm</small>`, -sens, 'dB', true],
    ['DATA margin', 0, 'dB', true, true],
  ];
  const up = [
    ['Received power', row.rssi, 'dBm', true],
    ['Rocket receiver offset', c.uplinkOffsetDb, 'dB'],
    ['Noise rise at the rocket', -row.ch.noiseUp, 'dB'],
    [`Subtract sensitivity of ${sf} <small>${num(sens)} dBm</small>`, -sens, 'dB', true],
    ['REPORT margin', 0, 'dB', true, true],
  ];
  return `<table class="tl-budget"><caption>Link budget for DATA</caption><tbody>${budget(data)}</tbody></table>
    <table class="tl-budget"><caption>Margin for the REPORT</caption><tbody>${budget(up)}</tbody></table>`;
}

function facts(row, c) {
  const sf = i => `SF${c.ladder[i]}`, chip = i => `<span class="tl-chip"><i class="tl-swatch" style="background:var(--sf${c.ladder[i]})"></i>${sf(i)}</span>`;
  const list = (title, pairs) => `<div><h4>${title}</h4><dl>${pairs.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></div>`;
  const adaptive = c.mode === 'adaptive';
  const report = { ok: 'arrived', lost: 'lost', none: 'not sent' }[row.report];
  return list('DATA header from the rocket', [
    ['Profile', chip(row.header.p)],
    ['Previous SF', chip(row.header.prev)],
    ['Confirmed', row.header.confirmed ? 'yes' : 'no, this is a trial'],
    ['Missed REPORTs before this', `${row.header.miss} (limit ${c.missLimit})`],
  ]) + list('Ground station', [
    ['Listens on', row.listen.map(chip).join(' ')],
    ['DATA heard', `${row.received} of ${row.packets.length}`],
    ['DATA margin', `${num(db(row.margin))} dB`],
    ['Asks for', row.request === null ? 'nothing' : chip(row.request)],
    ['REPORT', adaptive ? report : 'not used'],
  ]) + list('Next cycle', [
    ['Rocket sends on', chip(row.next)],
    ['Ground listens on', row.nextListen.map(chip).join(' ')],
  ]);
}

export function createDetail(el, { onStep } = {}) {
  el.classList.add('tl-detail');
  // The host may add its own buttons to .tl-actions.
  el.innerHTML = `<h3 class="tl-head"></h3><p class="tl-explain"></p>
    <div class="tl-actions"><button type="button" class="tl-open" aria-haspopup="dialog">Look inside this cycle</button></div>
    <dialog class="tl-inside" id="inside" aria-labelledby="inside-title">
    <div class="dlg-head"><h3 class="tl-title" id="inside-title"></h3><button type="button" class="tl-prev">−1 cycle</button>
    <button type="button" class="tl-next">+1 cycle</button><button type="button" class="dlg-close">Close</button></div>
    <p class="tl-why"></p><div class="tl-plot" tabindex="0" role="group" aria-label="Packets in this cycle. Left and right arrows step through them."></div>
    <p class="tl-readout" aria-live="polite"></p><p class="tl-note"></p><div class="tl-cols"><div class="tl-facts"></div><div class="tl-tables"></div></div></dialog>`;
  const $ = s => el.querySelector(s);
  const head = $('.tl-head'), why = $('.tl-explain'), plot = $('.tl-plot'), readout = $('.tl-readout'), note = $('.tl-note');
  const HINT = 'Point at or tap a packet to see what happened to it.';
  const inside = $('.tl-inside'), title = $('.tl-title'), again = $('.tl-why'), prev = $('.tl-prev'), next = $('.tl-next');
  let view = null, key = '', lastRun = null, items = [], cursor = -1, built = 0;
  let headKey = '', headRun = null, headAt = 0;

  $('.tl-open').onclick = () => { inside.showModal(); key = ''; lastRun = null; if (view) render(view); };
  $('.dlg-close').onclick = () => inside.close();
  prev.onclick = () => onStep?.(-1);
  next.onclick = () => onStep?.(1);
  // A click on the backdrop lands on the dialog itself, outside its box.
  const outside = e => {
    const r = inside.getBoundingClientRect();
    return e.target === inside && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
  };
  let pressed = false;
  inside.addEventListener('pointerdown', e => { pressed = outside(e); });
  inside.addEventListener('click', e => { if (pressed && outside(e)) inside.close(); });

  function svg(row, c, width) {
    const L = cycleLayout(row.sf, c), W = Math.max(240, width), sx = t => t / c.cycleS * (W - 2) + 1;
    const color = `var(--sf${row.sf})`, out = [], hits = [];
    const rect = (x, y, w, ht, attrs) => `<rect x="${x.toFixed(2)}" y="${y}" width="${w.toFixed(2)}" height="${ht}" ${attrs}/>`;
    const shape = (result, x, w, base, full, mark) => {
      const edge = `fill="none" stroke="${color}" stroke-width="1.2"`;
      if (result === 'ok') return rect(x, base - full, w, full, `fill="${color}"`);
      if (result === 'lost') return rect(x + 0.5, base - 12, w - 1, 11.5, edge)
        + (mark && w >= 9 ? `<path class="tl-x" d="M${x + w / 2 - 4} ${base - 24}l8 8m0-8l-8 8"/>` : '');
      if (result === 'cut') {
        if (w < 9) return rect(x, base - 12, w, 12, 'fill="var(--critical)"');
        const r = Math.min(6, w / 2 - 1.5), cy = base - full / 2;
        return rect(x + 0.5, base - full, w - 1, full - 0.5, 'class="tl-cut"')
          + `<path class="tl-x tl-big" d="M${x + w / 2 - r} ${cy - r}l${2 * r} ${2 * r}m0 ${-2 * r}l${-2 * r} ${2 * r}"/>`;
      }
      if (result === 'scan') return rect(x, base - full / 2, w, full / 2, `fill="url(#tl-hatch-${row.sf})" stroke="${color}"`);
      return rect(x + 0.5, base + 3, w - 1, 11, edge) + `<path d="M${x - 1} ${base + 8.5}h${w + 2}" stroke="${color}"/>`;
    };
    const add = (result, at, dur, base, full, label, minW) => {
      const x = sx(at), w = Math.max(minW, dur / c.cycleS * (W - 2) - 1);
      out.push(shape(result, x, w, base, full, base === 70));
      hits.push({ x, w, base, full, label });
    };
    row.packets.forEach((_, i) => {
      const at = L.starts[i], result = dataResult(row, i), words = RESULT[result];
      add(result, at, L.dataS, 70, 48,
        `DATA ${i + 1} of ${row.packets.length}, SF${row.sf}, ${Math.round(at * 1000)}–${Math.round((at + L.dataS) * 1000)} ms: ${words}.`, 2);
    });
    const when = `${Math.round(L.reportAt * 1000)}–${Math.round((L.reportAt + L.reportS) * 1000)} ms`;
    const asks = row.request === null ? '' : `SF${c.ladder[row.request]}`;
    const rx = sx(L.reportAt), rw = Math.max(4, L.reportS / c.cycleS * (W - 2));
    const ax = Math.min(rx + rw / 2, W - 9);
    if (row.report === 'none') {
      const w = Math.max(rw, 18), x = Math.min(rx, W - w - 1);
      out.push(rect(x, 110, w, 34, 'class="tl-empty"'));
      hits.push({ x, w, base: 144, full: 34, label: `REPORT slot, ${when}: nothing was sent.` });
      if (c.mode === 'adaptive') out.push(`<text class="tl-dim" x="${W - 4}" y="96" text-anchor="end">no REPORT sent</text>`);
    } else {
      const ok = row.report === 'ok';
      add(reportResult(row), L.reportAt, L.reportS, 144, 34,
        `REPORT, SF${row.sf}, ${when}, asks for ${asks}: ${RESULT[reportResult(row)]}.`, 4);
      out.push(ok
        ? `<path class="tl-arrow" d="M${ax} 107V84"/><path class="tl-tip" d="M${ax} 76l-5 9h10z"/>`
        : `<path class="tl-arrow tl-gone" d="M${ax} 128V100"/><path class="tl-x tl-big" d="M${ax - 6} 85l12 12m0-12l-12 12"/>`);
      out.push(`<text class="${ok ? '' : 'tl-bad'}" x="${ax - 11}" y="96" text-anchor="end">${ok ? `REPORT: ${row.request === row.p ? 'keep' : 'go'} ${asks}` : `REPORT asking ${asks} lost`}</text>`);
    }
    const ms = c.cycleS * 1000, want = ms / clamp(Math.floor(W / 80), 2, 10);
    const mag = 10 ** Math.floor(Math.log10(want)), step = [1, 2, 2.5, 5, 10].find(m => m * mag >= want) * mag;
    for (let t = 0; t <= ms + 1e-6; t += step) {
      const x = sx(t / 1000), end = t + step > ms + 1e-6;
      out.push(`<path class="tl-axis" d="M${x} 162v5"/><text class="tl-dim" x="${x}" y="180" text-anchor="${!t ? 'start' : end && x > W - 40 ? 'end' : 'middle'}">${ms < 10000 ? Math.round(t) : +(t / 1000).toFixed(1)}${end ? ms < 10000 ? ' ms' : ' s' : ''}</text>`);
    }
    items = hits;
    const zones = hits.map((b, i) => {
      // Hit areas cover the gap to the next packet so thin SF7 packets can still be tapped.
      const nx = hits[i + 1]?.base === b.base ? hits[i + 1].x - b.x : Math.max(b.w, 14);
      return `<rect class="tl-hit" data-i="${i}" x="${b.x}" y="${b.base - b.full}" width="${Math.min(Math.max(nx, b.w), W - b.x)}" height="${b.full + 14}"><title>${b.label}</title></rect>`;
    });
    return `<svg width="${W}" height="186" viewBox="0 0 ${W} 186">
      <defs><pattern id="tl-hatch-${row.sf}" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2" height="5" fill="${color}"/></pattern></defs>
      <text class="tl-lane" x="0" y="13">Rocket, SF${row.sf}</text>
      <path class="tl-axis" d="M0 70.5H${W}M0 144.5H${W}M0 162H${W}"/>
      <text class="tl-lane" x="0" y="${row.report === 'none' ? 122 : 126}">Ground station</text>
      <text class="tl-dim" x="0" y="${row.report === 'none' ? 138 : 142}">listens on ${row.listen.map(i => `SF${c.ladder[i]}`).join(', ')}</text>
      ${out.join('')}<rect class="tl-mark" width="0" height="0"/>${zones.join('')}</svg>`;
  }

  function show(i) {
    const b = items[i], mark = plot.querySelector('.tl-mark');
    if (!b || !mark) return;
    cursor = i;
    Object.entries({ x: b.x - 2, y: b.base - b.full - 2, width: b.w + 4, height: b.full + 4 })
      .forEach(([k, v]) => mark.setAttribute(k, v));
    readout.textContent = b.label;
  }
  const point = e => { const i = e.target.dataset?.i; if (i !== undefined) show(+i); };
  plot.addEventListener('pointerover', point);
  plot.addEventListener('click', point);
  plot.addEventListener('keydown', e => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    show(clamp(cursor + step, 0, items.length - 1));
  });

  function render(latest) {
    view = latest;
    const { run, selected, playing, detailed } = view, row = run.rows[selected];
    if (!row) return;
    const c = run.c;
    // At high speed the cycle changes every frame; rebuilding that often helps nobody.
    const hurried = since => playing && !detailed && performance.now() - since < 250;
    if ((run !== headRun || headKey !== String(selected)) && !(run === headRun && hurried(headAt))) {
      headRun = run; headKey = String(selected); headAt = performance.now();
      const phase = { pad: 'on the pad', ascent: 'climbing', descent: 'descending', landed: 'landed' }[row.phase];
      head.textContent = title.textContent = `Cycle ${row.cycle}, ${tPlus(row, c)}, ${phase}`;
      why.textContent = again.textContent = explain(row, c);
    }
    prev.disabled = selected <= 0;
    next.disabled = selected >= run.rows.length - 1;
    if (!inside.open) return;                        // nothing to draw, and no width to draw it at
    const width = plot.clientWidth, now = `${selected},${width}`;
    if (run === lastRun && now === key) return;
    if (run === lastRun && hurried(built)) return;
    lastRun = run; key = now; built = performance.now(); cursor = -1;
    plot.innerHTML = svg(row, c, width);
    readout.textContent = HINT;
    note.textContent = row.link.beyondHorizon ? 'The rocket is beyond the horizon, so the Earth itself blocks part of the signal.' : '';
    note.hidden = !row.link.beyondHorizon;
    $('.tl-facts').innerHTML = facts(row, c);
    $('.tl-tables').innerHTML = tables(row, c);
  }
  new ResizeObserver(() => { if (view && !key.endsWith(`,${plot.clientWidth}`)) render(view); }).observe(plot);
  return { render };
}
