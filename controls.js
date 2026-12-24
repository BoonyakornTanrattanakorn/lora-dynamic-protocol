// Settings form and the "Lose packets" panel. Both only report intentions; app.js owns the state.
import { GROUPS, derived } from './params.js';
import { horizon } from './channel.js';

const SFS = [7, 8, 9, 10, 11, 12];
// A slider only where dragging through the range is a sensible way to explore.
const SLIDERS = new Set(['txDbm', 'cycleS', 'upDb', 'downDb', 'upCycles', 'missLimit', 'apogeeM', 'windMs', 'launchDeg', 'padDistM', 'gsHeightM']);

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.filter(x => x !== null && x !== undefined && x !== false));
  return el;
}
const fmt = (x, d = 0) => Number.isFinite(x) ? x.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d }) : '–';
export const distance = m => !Number.isFinite(m) ? '–' : m < 1000 ? `${fmt(m)} m` : `${fmt(m / 1000, 2)} km`;

export const fixButton = (fix, apply) => fix
  ? h('button', { type: 'button', onclick: () => apply(fix.changes) }, fix.label) : null;

// ---- settings ----
export function createSettings(root, { onChange, tools = {} }) {
  const fields = new Map(), groups = [];
  let timer = 0, pending = {};
  const flush = () => { clearTimeout(timer); const p = pending; pending = {}; if (Object.keys(p).length) onChange(p); };
  const change = (key, value, now) => {
    pending[key] = value;
    clearTimeout(timer);
    if (now) flush(); else timer = setTimeout(flush, 150);
  };

  function ladderField(f) {
    const boxes = SFS.map(sf => h('input', { type: 'checkbox', value: sf, onchange: () =>
      // slowest first, so index 0 is always HOME
      change(f.key, boxes.filter(b => b.checked).map(b => +b.value).reverse().sort((a, b) => b - a), true) }));
    const body = h('tbody'), msg = h('div', { className: 'msg', id: `msg-${f.key}` });
    const el = h('div', { className: 'ladder field' },
      h('div', {},
        h('fieldset', {}, h('legend', {}, f.label), ...boxes.map((b, i) => h('label', {}, b, `SF${SFS[i]}`))),
        h('p', { className: 'note' }, f.help ?? ''), msg),
      h('div', { className: 'scroll' }, h('table', {},
        h('thead', {}, h('tr', {}, ...['SF', 'Airtime per DATA packet', 'DATA packets per cycle', 'Sensitivity']
          .map(t => h('th', { scope: 'col' }, t)))), body)));
    return { el, msg, set(c) {
      const list = Array.isArray(c.ladder) ? c.ladder : [];
      boxes.forEach(b => b.checked = list.includes(+b.value));
      let rows = [];
      try { rows = derived(c); } catch { /* invalid settings: leave the table empty */ }
      body.replaceChildren(...rows.map((r, i) => h('tr', {},
        h('td', {}, h('span', { className: 'sw', style: `--sw: var(--sf${r.sf})` }), `SF${r.sf}${i ? '' : ' (HOME)'}`),
        h('td', {}, `${fmt(r.airtimeMs, 1)} ms`), h('td', {}, fmt(r.packets)), h('td', {}, `${fmt(r.sensitivityDbm, 1)} dBm`))));
    } };
  }

  function field(f) {
    if (f.type === 'ladder') return ladderField(f);
    const id = `f-${f.key}`, msg = h('div', { className: 'msg', id: `msg-${f.key}` });
    let input, range = null, set;
    const aria = { id, 'aria-describedby': `msg-${f.key}` };
    if (f.type === 'bool') {
      input = h('input', { ...aria, type: 'checkbox', onchange: () => change(f.key, input.checked, true) });
      set = v => input.checked = !!v;
    } else if (f.type === 'select') {
      input = h('select', { ...aria, onchange: () => change(f.key, f.options.find(o => String(o.value) === input.value).value, true) },
        ...f.options.map(o => h('option', { value: String(o.value) }, o.label)));
      set = v => input.value = String(v);
    } else {
      const attrs = { min: f.min ?? '', max: f.max ?? '', step: f.step ?? 'any' };
      input = h('input', { ...aria, ...attrs, type: 'number', inputMode: 'decimal',
        oninput: () => {
          const v = input.value.trim() === '' ? NaN : Number(input.value);
          if (range && Number.isFinite(v)) range.value = v;
          change(f.key, v);
        } });
      if (SLIDERS.has(f.key) && Number.isFinite(f.min) && Number.isFinite(f.max)) {
        range = h('input', { ...attrs, type: 'range', 'aria-label': f.label,
          oninput: () => { input.value = range.value; change(f.key, +range.value); } });
      }
      set = v => {
        if (document.activeElement !== input) input.value = Number.isFinite(v) ? +v.toPrecision(10) : '';
        if (range && document.activeElement !== range) range.value = v;
      };
    }
    const el = h('div', { className: 'field' },
      h('label', { htmlFor: id }, f.label),
      h('div', { className: 'control' }, input, f.unit ? h('span', { className: 'note' }, f.unit) : null, range),
      h('span', { className: 'note' }, f.help ?? ''), msg);
    return { el, msg, set: c => set(c[f.key]) };
  }

  for (const g of GROUPS) {
    const main = [], extra = [];
    for (const f of g.fields) {
      if (f.key === 'randomness') continue;           // the level control is passed in as a tool
      const made = field(f);
      fields.set(f.key, made);
      (f.advanced ? extra : main).push(made);
    }
    const count = h('span', { className: 'note' }), facts = h('dl', { className: 'facts' });
    const more = extra.length ? h('details', { className: 'more' }, h('summary', {}, 'More'),
      h('div', { className: 'fields' }, ...extra.map(x => x.el))) : null;
    const el = h('details', {}, h('summary', {}, g.title, count),
      h('div', { className: 'body' }, tools[g.id], h('div', { className: 'fields' }, ...main.map(x => x.el)), more,
        g.id === 'flight' || g.id === 'ground' ? facts : null));
    root.append(el);
    groups.push({ id: g.id, el, more, extra, members: [...main, ...extra], count, facts });
  }

  const shown = new Set();
  return {
    flush,
    cancel() { clearTimeout(timer); pending = {}; },
    update(c, check) {
      for (const f of fields.values()) {
        f.set(c);
        f.msg.replaceChildren();
        f.el.classList.remove('invalid');
      }
      for (const [list, cls] of [[check.errors, 'error'], [check.warnings, 'warning']]) {
        for (const e of list) {
          const f = fields.get(e.key);
          if (!f) continue;
          f.msg.append(h('p', { className: cls }, `${cls === 'error' ? 'Error: ' : 'Warning: '}${e.message}`,
            fixButton(e.fix, onChange)));
          if (cls === 'error') f.el.classList.add('invalid');
        }
      }
      const bad = new Set(check.errors.map(e => e.key));
      for (const g of groups) {
        const count = list => list.filter(e => g.members.includes(fields.get(e.key))).length;
        const ne = count(check.errors), nw = count(check.warnings);
        g.count.textContent = [ne && `${ne} error${ne > 1 ? 's' : ''}`, nw && `${nw} warning${nw > 1 ? 's' : ''}`].filter(Boolean).join(', ');
        // Open a section once when a new error appears in it, then leave it to the visitor.
        const fresh = [...bad].filter(k => !shown.has(k) && g.members.includes(fields.get(k)));
        if (fresh.length) {
          g.el.open = true;
          const outer = root.closest('details');
          if (outer) outer.open = true;
          if (fresh.some(k => g.extra.includes(fields.get(k)))) g.more.open = true;
        }
      }
      shown.clear();
      bad.forEach(k => shown.add(k));
    },
    // Numbers that follow from the settings, taken from the last valid run.
    facts(run) {
      const { c, track } = run;
      const set = (id, list) => groups.find(g => g.id === id)?.facts.replaceChildren(
        ...list.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))));
      set('flight', [
        ['Top speed', `${fmt(track.maxSpeed)} m/s`], ['Top Mach', fmt(track.maxMach, 2)],
        ['Peak acceleration', `${fmt(track.maxG, 1)} g`], ['Liftoff thrust to weight', fmt(track.liftoffTW, 1)],
        ['Flight time', `${fmt(track.landT)} s`], ['Lands downrange of the pad', distance(track.landX)],
        ['Motor impulse', `${fmt(track.impulse)} N·s`],
      ]);
      set('ground', [['Radio horizon to the landed rocket',
        c.curvature ? distance(horizon(c.gsHeightM, c.landedAntM)) : 'none (flat Earth)'],
      ['Landed rocket from the ground station', distance(Math.abs(c.padDistM + track.landX))]]);
    },
  };
}

// ---- lose packets ----
const LOST = [['data', 'DATA from the rocket'], ['report', 'REPORT from the ground station'], ['both', 'Both']];
const share = v => `${Math.round(v * 100)}%`;

export function createFaults(root, { scripts, onLose, onSwitchLose, onForce, onRemove, onClear, onRule9, onSeek }) {
  const radios = LOST.map(([value]) => h('input', { type: 'radio', name: 'lose-what', value, checked: value === 'both' }));
  const how = h('select', { id: 'lose-how' }, ...[0.25, 0.5, 0.75, 1].map(v => h('option', { value: v }, v < 1 ? share(v) : 'All')));
  how.value = '1';
  const count = h('input', { type: 'number', min: 1, max: 20, step: 1, value: 5, id: 'lose-n' });
  const btn = (text, fn, id, className = '') => h('button', { type: 'button', id, className, onclick: fn }, text);
  const lose = btn('Lose packets', () => onLose(), 'lose-packets', 'primary');
  const message = h('p', { className: 'note', role: 'status', id: 'fault-msg' });

  const storyHead = h('p', { className: 'note' });
  const lines = h('ol', { className: 'story', role: 'log', 'aria-label': 'What happened' });
  const chips = h('ul', { className: 'chips', 'aria-label': 'Your faults' });
  const clear = btn('Clear all', onClear, 'clear-faults');

  const switchLose = btn('Lose the REPORT during a switch', onSwitchLose, 'lose');
  const forceSel = h('select', { id: 'force-sf' });
  const force = btn('Force a switch', () => onForce(+forceSel.value), 'force');
  const rule9 = h('input', { type: 'checkbox', id: 'rule9', onchange: () => onRule9(rule9.checked) });

  root.append(
    h('h2', { id: 'h-break' }, 'Lose packets'),
    h('p', { className: 'note' }, 'Make packets disappear on purpose, then watch the two sides find each other again.'),
    h('div', { className: 'lose' },
      h('fieldset', {}, h('legend', {}, 'What gets lost'),
        ...radios.map((r, i) => h('label', {}, r, LOST[i][1]))),
      h('label', { className: 'inline', title: 'Below All, each packet is lost with this chance.' }, 'How many', how),
      h('span', { className: 'inline' }, h('label', { htmlFor: 'lose-n' }, 'For'), count, 'cycles'),
      lose),
    message,
    h('div', { id: 'recovery' }, h('h3', {}, 'What happened'), storyHead, lines),
    chips,
    h('details', { id: 'more-faults' }, h('summary', {}, 'More experiments'),
      h('div', { className: 'body' },
        h('div', { className: 'faults' }, switchLose,
          h('span', { className: 'inline' }, force, h('label', { htmlFor: 'force-sf' }, 'to'), forceSel)),
        h('p', { className: 'note' }, 'Losing the REPORT during a switch means the ground station asks for another SF and only one side knows about it. A forced switch can be refused: the ground station must hear the rocket to answer.'),
        h('label', { className: 'check' }, rule9,
          h('span', {}, h('strong', {}, 'Rule 9: '), 'the ground station listens on every SF the rocket could be on. ',
            h('span', { className: 'note' }, 'Turn it off and it listens only on the SF it last asked for. Lose a REPORT during a switch and the two stop hearing each other until both fall back to HOME, the slowest SF.'))),
        h('h3', { id: 'lbl-script' }, 'Scripted examples'),
        h('p', { className: 'note' }, 'Forced switches on a perfect channel, 12 cycles.'),
        h('div', { className: 'seg', id: 'scripts', role: 'group', 'aria-labelledby': 'lbl-script' }, ...scripts))));

  let ladderKey = '', storyKey = '', current = null;
  return {
    say: text => message.textContent = text,
    // What the panel is set to lose: the inject for one cycle and the number of cycles.
    choice() {
      const what = radios.find(r => r.checked).value, value = how.value === '1' ? true : +how.value;
      const n = Math.min(20, Math.max(1, Math.round(+count.value) || 1));
      count.value = n;
      return { inject: { ...(what !== 'report' && { dropData: value }), ...(what !== 'data' && { dropReport: value }) }, n };
    },
    // Lines are only appended while they stay the same, so buttons keep focus and stay clickable.
    story(head, steps, cycle) {
      if (storyHead.textContent !== head) storyHead.textContent = head;
      const keys = steps.map(s => `${s.cycle} ${s.kind} ${s.text}`), key = keys.join('\n');
      if (key !== storyKey) {
        if (!storyKey || !key.startsWith(`${storyKey}\n`)) lines.replaceChildren();
        lines.append(...steps.slice(lines.children.length).map(s => h('li', { className: s.kind },
          h('button', { type: 'button', onclick: () => onSeek(s.cycle) },
            h('span', { className: 'at' }, `Cycle ${s.cycle}`), h('span', {}, s.text)))));
        storyKey = key;
        current = null;
      }
      if (current !== cycle) {
        current = cycle;
        steps.forEach((s, i) => lines.children[i].firstChild.toggleAttribute('aria-current', s.cycle === cycle));
      }
    },
    update({ faults, cycle, c, disabled }) {
      const key = c.ladder.join();
      if (key !== ladderKey) {
        ladderKey = key;
        forceSel.replaceChildren(...c.ladder.map((sf, i) => h('option', { value: i }, `SF${sf}`)));
        forceSel.value = String(c.ladder.length - 1);
      }
      for (const el of [lose, switchLose, force, rule9]) el.disabled = disabled;
      rule9.checked = c.rule9 !== false;
      this.chips(faults, cycle, c);
    },
    chips(faults, cycle, c) {
      // Neighbouring cycles with the same fault share one chip.
      const groups = [];
      for (const at of Object.keys(faults).map(Number).sort((a, b) => a - b)) {
        const last = groups.at(-1), same = JSON.stringify(faults[at]);
        if (last && last.to === at - 1 && last.same === same) last.to = at;
        else groups.push({ from: at, to: at, same, inject: faults[at] });
      }
      const sig = JSON.stringify([groups, groups.map(g => g.to <= cycle), c.ladder, c.cycleS]);
      if (sig === chips.dataset.sig) return;
      chips.dataset.sig = sig;
      const lost = (v, name) => v === true ? `${name} lost` : `${share(v)} of ${name}${name === 'REPORT' ? 's' : ''} lost`;
      const what = ({ dropData: d, dropReport: r, force: f }) => [
        d && r === d ? d === true ? 'all packets lost' : `${share(d)} of DATA and REPORTs lost`
          : [d && lost(d, 'DATA'), r && lost(r, 'REPORT')].filter(Boolean).join(', '),
        f !== undefined && `SF${c.ladder[f]} forced`,
      ].filter(Boolean).join(', ');
      const t = at => fmt(at * c.cycleS, c.cycleS % 1 ? 1 : 0);
      chips.hidden = !groups.length;
      chips.replaceChildren(...groups.map(g => {
        const where = g.from === g.to ? `Cycle ${g.from} (${t(g.from)} s)` : `Cycles ${g.from}–${g.to} (${t(g.from)}–${t(g.to)} s)`;
        const text = `${where}: ${what(g.inject)}`;
        return h('li', { className: g.to <= cycle ? 'used' : '' }, text,
          h('button', { type: 'button', 'aria-label': `Remove ${text}`, onclick: () => onRemove(g.from, g.to) }, '×'));
      }), h('li', { className: 'bare' }, clear));
    },
  };
}
