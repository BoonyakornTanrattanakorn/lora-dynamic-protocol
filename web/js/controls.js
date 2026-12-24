// Settings form and the "Lose packets" panel. Both only report intentions; app.js owns the state.
import { GROUPS, derived } from './params.js';
import { horizon } from './sim/channel.js';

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

// A row of tabs over panes that already exist. onSelect also hears a press on the tab that is already open.
export function createTabs(bar, { label, tabs, onSelect = () => {} }) {
  const list = tabs.map(([id, title, pane]) => {
    const badge = h('span', { className: 'badge', hidden: true });
    const tab = h('button', { type: 'button', role: 'tab', id: `tab-${id}`, 'aria-controls': pane.id,
      onclick: () => { const again = current === id; select(id); onSelect(id, again); } }, title, badge);
    pane.setAttribute('role', 'tabpanel');
    pane.setAttribute('aria-labelledby', tab.id);
    return { id, tab, pane, badge };
  });
  let current = null;
  function select(id) {
    current = id;
    for (const t of list) {
      const on = t.id === id;
      t.tab.setAttribute('aria-selected', on);
      t.tab.tabIndex = on ? 0 : -1;
      t.pane.hidden = !on;
    }
  }
  bar.classList.add('tabs');
  bar.setAttribute('role', 'tablist');
  bar.setAttribute('aria-label', label);
  bar.append(...list.map(t => t.tab));
  bar.addEventListener('keydown', e => {
    const at = list.findIndex(t => t.id === current), n = list.length;
    const to = { ArrowRight: (at + 1) % n, ArrowLeft: (at + n - 1) % n, Home: 0, End: n - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    select(list[to].id);
    onSelect(list[to].id, false);
    list[to].tab.focus();
  });
  select(list[0].id);
  return {
    select,
    get current() { return current; },
    // A small count on a tab, such as the errors behind it.
    badge(id, n, kind) {
      const { badge } = list.find(t => t.id === id);
      badge.hidden = !n;
      badge.className = `badge ${kind}`;
      badge.replaceChildren(...(n ? [String(n), h('span', { className: 'sr' }, ` ${kind}${n > 1 ? 's' : ''}`)] : []));
    },
  };
}

// ---- settings ----
const SHORT = { ground: 'Ground', randomness: 'Random' };      // tab names; the rest use their own title
const HELP = 'Point at a setting to see what it does. A change restarts the flight and clears your losses.';

export function createSettings(root, { onChange, onReset, onShow = () => {}, tools = {} }) {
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
      h('fieldset', { 'aria-describedby': `help-${f.key} msg-${f.key}` }, h('legend', {}, f.label),
        ...boxes.map((b, i) => h('label', {}, b, SFS[i]))),
      h('span', { className: 'sr', id: `help-${f.key}` }, f.help ?? ''), msg,
      h('table', {}, h('thead', {}, h('tr', {}, ...[['SF', 'Spreading factor'], ['Airtime', 'Airtime of one DATA packet'],
        ['Per cycle', 'DATA packets in one cycle'], ['Sensitivity', 'Weakest signal the receiver can still read']]
        .map(([t, title]) => h('th', { scope: 'col', title }, t)))), body));
    return { el, msg, set(c) {
      const list = Array.isArray(c.ladder) ? c.ladder : [];
      boxes.forEach(b => b.checked = list.includes(+b.value));
      let rows = [];
      try { rows = derived(c); } catch { /* invalid settings: leave the table empty */ }
      body.replaceChildren(...rows.map((r, i) => h('tr', {},
        h('td', {}, h('span', { className: 'sw', style: `--sw: var(--sf${r.sf})` }), `SF${r.sf}${i ? '' : ' (HOME)'}`),
        h('td', {}, r.airtimeMs < 1000 ? `${fmt(r.airtimeMs, 1)} ms` : `${fmt(r.airtimeMs / 1000, 2)} s`), h('td', {}, fmt(r.packets)), h('td', {}, `${fmt(r.sensitivityDbm, 1)} dBm`))));
    } };
  }

  function field(f) {
    if (f.type === 'ladder') return ladderField(f);
    const id = `f-${f.key}`, msg = h('div', { className: 'msg', id: `msg-${f.key}` });
    let input, range = null, set;
    const aria = { id, 'aria-describedby': `help-${f.key} msg-${f.key}` };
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
        range = h('input', { ...attrs, max: f.sliderMax ?? f.max, type: 'range', 'aria-label': f.label,
          oninput: () => { input.value = range.value; change(f.key, +range.value); } });
      }
      set = v => {
        if (document.activeElement !== input) input.value = Number.isFinite(v) ? +v.toPrecision(10) : '';
        if (range && document.activeElement !== range) range.value = v;
      };
    }
    const el = h('div', { className: `field ${f.type}` },
      h('label', { htmlFor: id }, f.label),
      h('div', { className: 'control' }, range, input, f.type === 'number' ? h('span', { className: 'unit' }, f.unit) : null),
      h('span', { className: 'sr', id: `help-${f.key}` }, f.help ?? ''), msg);
    return { el, msg, set: c => set(c[f.key]) };
  }

  // Each group is a tab. Its advanced settings replace the basic ones instead of adding to the height.
  const bar = h('div'), panes = h('div', { className: 'panes' });
  const help = h('p', { className: 'note help', 'aria-hidden': 'true' }, HELP);
  const swap = h('button', { type: 'button', id: 'swap', onclick: () => advanced(open(), !open().advanced) });
  const reset = h('button', { type: 'button', id: 'reset', onclick: () => onReset() }, 'Reset settings');
  for (const g of GROUPS) {
    const main = [], extra = [];
    for (const f of g.fields) {
      if (f.key === 'randomness') continue;           // the level control is passed in as a tool
      const made = field(f);
      const explain = () => { help.textContent = f.help ?? HELP; };
      made.el.addEventListener('pointerover', explain);
      made.el.addEventListener('focusin', explain);
      fields.set(f.key, made);
      (f.advanced ? extra : main).push(made);
    }
    const facts = h('dl', { className: 'facts', hidden: g.id !== 'flight' && g.id !== 'ground' });
    const basic = h('div', {}, tools[g.id], ...main.map(x => x.el), facts), more = h('div', { hidden: true }, ...extra.map(x => x.el));
    const el = h('div', { id: `group-${g.id}` }, basic, more);
    panes.append(el);
    groups.push({ id: g.id, title: g.title, el, basic, more, extra, members: [...main, ...extra], facts, advanced: false });
  }
  panes.addEventListener('pointerleave', () => { if (!panes.contains(document.activeElement)) help.textContent = HELP; });
  const tabs = createTabs(bar, { label: 'Setting groups', tabs: groups.map(g => [g.id, SHORT[g.id] ?? g.title, g.el]),
    onSelect: () => { help.textContent = HELP; foot(); } });
  root.append(bar, panes, h('div', { className: 'foot' }, swap, reset), help);
  function open() { return groups.find(g => g.id === tabs.current); }
  function foot() {
    const g = open();
    swap.hidden = !g.extra.length;
    swap.textContent = `${g.advanced ? 'Basic' : 'Advanced'} ${g.title.toLowerCase()} settings`;
  }
  function advanced(g, on) {
    g.advanced = on;
    g.basic.hidden = on;
    g.more.hidden = !on;
    foot();
  }
  foot();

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
        tabs.badge(g.id, ne || nw, ne ? 'error' : 'warning');
        // Go to a new error once, then leave the choice of tab to the visitor.
        const fresh = [...bad].filter(k => !shown.has(k) && g.members.includes(fields.get(k)));
        if (fresh.length) {
          tabs.select(g.id);
          advanced(g, fresh.some(k => g.extra.includes(fields.get(k))));
          onShow();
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
        ['Peak acceleration', `${fmt(track.maxG, 1)} g`], ['Thrust to weight', fmt(track.liftoffTW, 1)],
        ['Flight time', `${fmt(track.landT)} s`], ['Lands from the pad', distance(track.landX)],
        ['Motor impulse', `${fmt(track.impulse)} N·s`],
      ]);
      set('ground', [['Horizon to the landed rocket',
        c.curvature ? distance(horizon(c.gsHeightM, c.landedAntM)) : 'none (flat Earth)'],
      ['Landed rocket is away', distance(Math.abs(c.padDistM + track.landX))]]);
    },
  };
}

// ---- lose packets ----
const LOST = [['data', 'DATA'], ['report', 'REPORT'], ['both', 'Both']];
const share = v => `${Math.round(v * 100)}%`;

export function createFaults(root, experiments, { scripts, onLose, onSwitchLose, onForce, onRemove, onClear, onRule9, onSeek }) {
  const radios = LOST.map(([value]) => h('input', { type: 'radio', name: 'lose-what', value, checked: value === 'both' }));
  const how = h('select', { id: 'lose-how' }, ...[0.25, 0.5, 0.75, 1].map(v => h('option', { value: v }, v < 1 ? share(v) : 'All')));
  how.value = '1';
  const count = h('input', { type: 'number', min: 1, max: 20, step: 1, value: 5, id: 'lose-n' });
  const btn = (text, fn, id, className = '') => h('button', { type: 'button', id, className, onclick: fn }, text);
  const lose = btn('Lose packets', () => onLose(), 'lose-packets', 'primary');
  const message = h('p', { className: 'note say', role: 'status', id: 'fault-msg' });
  const said = h('p', { className: 'note say', role: 'status' });     // the same message, for the Experiments tab

  const storyHead = h('p', { className: 'note' });
  const lines = h('ol', { className: 'story', role: 'log', 'aria-label': 'What happened' });
  const chips = h('ul', { className: 'chips', 'aria-label': 'Your faults' });
  const clear = btn('Clear losses', onClear, 'clear-faults');

  const switchLose = btn('Lose the REPORT during a switch', onSwitchLose, 'lose');
  const forceSel = h('select', { id: 'force-sf' });
  const force = btn('Force a switch', () => onForce(+forceSel.value), 'force');
  const rule9 = h('input', { type: 'checkbox', id: 'rule9', onchange: () => onRule9(rule9.checked) });

  root.append(
    h('p', { className: 'note' }, 'Make packets disappear on purpose, then watch both sides find each other again. The rocket sends DATA; the ground station answers with a REPORT.'),
    h('div', { className: 'lose' },
      h('fieldset', {}, h('legend', {}, 'Lose'), ...radios.map((r, i) => h('label', {}, r, LOST[i][1]))),
      h('div', { className: 'inline' },
        h('label', { className: 'inline', title: 'Below All, each packet is lost with this chance.' }, 'How many', how),
        h('label', { htmlFor: 'lose-n' }, 'for'), count, 'cycles'),
      lose),
    message,
    h('div', { id: 'recovery' }, h('h3', {}, 'What happened'), storyHead, lines),
    chips);
  experiments.append(
    h('h3', {}, 'Break a switch'),
    h('p', { className: 'note' }, 'The ground station asks for another SF, but the REPORT that says so is lost. Only one side knows about the switch.'),
    switchLose,
    h('h3', {}, 'Force a switch'),
    h('p', { className: 'note' }, 'It can be refused: the ground station must hear the rocket to answer.'),
    h('span', { className: 'inline' }, force, h('label', { htmlFor: 'force-sf' }, 'to'), forceSel),
    h('h3', {}, 'Turn rule 9 on'),
    h('label', { className: 'check' }, rule9, h('span', {}, 'The ground station listens on every SF the rocket could be on')),
    h('p', { className: 'note' }, 'Off by default: the ground station listens only on the SF it last asked for. Lose a REPORT during a switch and the two stop hearing each other until both fall back to HOME, the slowest SF. Rule 9 prevents that.'),
    h('h3', { id: 'lbl-script' }, 'Scripted examples'),
    h('p', { className: 'note' }, 'Forced switches on a perfect channel, 12 cycles.'),
    h('div', { className: 'seg', id: 'scripts', role: 'group', 'aria-labelledby': 'lbl-script' }, ...scripts),
    said);

  let ladderKey = '', storyKey = '', current = null;
  return {
    say(text) { message.textContent = said.textContent = text; },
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
        lines.scrollTop = lines.scrollHeight;          // the newest line is the interesting one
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
