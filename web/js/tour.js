// tour.js: a short guided tour. It dims the page around one panel at a time and explains it in a small box.
// It finds its targets by selector on every frame, so the page can re-render underneath it.

const GAP = 12, EDGE = 8, PAD = 6;

export function STEPS(api) {
  const clear = () => api.tab(null);
  const still = () => { api.pause(); api.tab(null); };
  return [
    { target: '#status', title: 'The two radios', before: still,
      text: 'SF, the spreading factor, is a radio setting: a higher number reaches further but sends less data. The rocket and the ground station must use the same SF, or they cannot hear each other.' },
    { target: '#scenario, #playback', title: 'Play a flight', before: clear,
      text: 'Pick how high the rocket flies, then press Play. You can also move one cycle at a time or drag the slider.' },
    { target: '#timeline', title: 'One column is one cycle', before: still,
      text: 'On top the rocket sends DATA (its measurements); below, the ground station answers with a REPORT that names the next SF. Click a column to select that cycle.' },
    { target: '#detail', title: 'The selected cycle, in words', before: still,
      text: 'This says in plain English what happened and why. Press “Look inside this cycle” for every packet and the signal numbers.' },
    { target: '#flight-charts', title: 'The whole flight', before: clear,
      text: 'Height, the SF in use and how much DATA got through, from start to end. Click a chart to jump to that moment.' },
    { target: '#panel', title: 'Lose some packets', opens: true, before: () => api.tab('lose'),
      text: 'Press “Lose packets now” to throw packets away for a few cycles during the flight. “What happened” then tells, line by line, how the two radios find each other again.',
      action: { label: 'Lose packets now', run: () => api.losePackets() } },
    { target: '#panel', title: 'Settings', opens: true, before: () => api.tab('settings'),
      text: 'Pick a group, change a value, and the flight starts again. Point at a setting to read what it does.' },
    { target: '.top-tools', title: 'When you want more', before: clear,
      text: 'Compare shows whether adapting beats a fixed SF. More has how the protocol works, what is left out and related work.' },
  ];
}

// The box around every visible element the selector matches, in viewport pixels; null if there is none.
function box(selector) {
  let out = null;
  for (const e of document.querySelectorAll(selector)) {
    if (!e.getClientRects().length) continue;
    const r = e.getBoundingClientRect();
    out = out
      ? { left: Math.min(out.left, r.left), top: Math.min(out.top, r.top), right: Math.max(out.right, r.right), bottom: Math.max(out.bottom, r.bottom) }
      : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  }
  return out;
}

// Whether the element, or something around it, stays put when the page scrolls.
function fixed(e) {
  for (; e; e = e.parentElement) if (getComputedStyle(e).position === 'fixed') return true;
  return false;
}

function make(tag, cls, parent, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  if (tag === 'button') e.type = 'button';
  parent?.append(e);
  return e;
}

export function createTour({ steps, onEnd }) {
  let ui = null, index = -1, side = '', opener = null, startY = 0, raf = 0;

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const view = () => ({ vw: document.documentElement.clientWidth, vh: innerHeight });
  const phone = () => view().vw <= 600;
  // A step that opens its own target (the bottom sheet) counts even while the target is out of sight.
  const present = s => !!box(s.target) || !!(s.opens && document.querySelector(s.target));
  // The settings panel as a bottom sheet: the box must keep off it.
  const inSheet = () => {
    const e = document.querySelector(steps[index].target)?.closest('#panel');
    return !!e && fixed(e);
  };

  function build() {
    const root = make('div', 'tour', document.body);
    const shades = [0, 1, 2, 3].map(() => make('div', 'tour-shade', root));
    // A click on the dimmed page does nothing, and leaves the focus where it was.
    for (const s of shades) s.addEventListener('mousedown', e => e.preventDefault());
    const ring = make('div', 'tour-ring', root);
    const pop = make('div', 'tour-pop', root);
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-labelledby', 'tour-title');
    pop.setAttribute('aria-describedby', 'tour-text');
    pop.tabIndex = -1;
    const words = make('div', '', pop);
    words.setAttribute('aria-live', 'polite');
    const title = make('h2', 'tour-title', words);
    title.id = 'tour-title';
    const text = make('p', 'tour-text', words);
    text.id = 'tour-text';
    const action = make('button', 'primary tour-action', pop);
    const foot = make('div', 'tour-foot', pop);
    const count = make('span', 'tour-count', foot);
    const skip = make('button', 'tour-skip', foot, 'Skip');
    const prev = make('button', '', foot, 'Back');
    const next = make('button', 'primary', foot, 'Next');
    // Room to scroll the last panels of the page up, clear of the box.
    const room = make('div', 'tour-room', document.body);
    skip.onclick = () => end(false);
    prev.onclick = () => move(-1);
    next.onclick = () => move(1);
    action.onclick = () => {
      steps[index].action.run();
      reveal();
    };
    return { root, shades, ring, pop, title, text, action, count, skip, prev, next, room };
  }

  function seek(from, dir) {
    for (let i = from; i >= 0 && i < steps.length; i += dir) if (present(steps[i])) return i;
    return -1;
  }
  function move(dir) {
    const to = seek(index + dir, dir);
    if (to >= 0) show(to);
    else if (dir > 0) end(true);
  }

  function show(i) {
    index = i;
    side = '';
    const step = steps[i];
    step.before?.();
    const shown = steps.filter(present);
    ui.title.textContent = step.title;
    ui.text.textContent = step.text;
    ui.action.hidden = !step.action;
    ui.action.textContent = step.action?.label ?? '';
    ui.count.textContent = `${shown.indexOf(step) + 1} of ${shown.length}`;
    const first = seek(i - 1, -1) < 0, last = seek(i + 1, 1) < 0;
    ui.prev.disabled = first;
    ui.next.textContent = last ? 'Done' : 'Next';
    ui.skip.hidden = last;
    // Keep the focus on the button just used, unless it can no longer be used.
    const at = document.activeElement;
    if (!ui.pop.contains(at) || at === ui.pop || at.disabled || at.hidden || at === ui.action) ui.next.focus({ preventScroll: true });
    reveal();
  }

  // Scroll the target into view, once per step (and after the action or a window resize).
  function reveal() {
    const r = box(steps[index].target);
    if (!r || fixed(document.querySelector(steps[index].target))) { side = ''; return place(); }
    const { vw, vh } = view(), height = r.bottom - r.top, ph = ui.pop.offsetHeight;
    let top;
    if (phone()) top = Math.max(EDGE + PAD, (vh - ph - 2 * EDGE - height) / 2);
    else if (height + GAP + ph + 2 * EDGE <= vh) top = (vh - height - GAP - ph) / 2;
    else if (Math.max(r.left, vw - r.right) >= ui.pop.offsetWidth + GAP + EDGE) top = Math.max(EDGE + PAD, (vh - height) / 2);
    else top = EDGE + PAD;
    scrollBy({ top: r.top - top, behavior: 'instant' });
    side = '';
    place();
  }

  // Where the box goes beside the target; null if that side has no room.
  function spot(where, r, pw, ph) {
    const { vw, vh } = view();
    const x = clamp(r.left, EDGE, vw - pw - EDGE), y = clamp(r.top, EDGE, vh - ph - EDGE);
    if (where === 'below') return r.bottom + GAP >= EDGE && r.bottom + GAP + ph <= vh - EDGE ? [x, r.bottom + GAP] : null;
    if (where === 'above') return r.top - GAP <= vh - EDGE && r.top - GAP - ph >= EDGE ? [x, r.top - GAP - ph] : null;
    if (r.bottom < EDGE || r.top > vh - EDGE) return null;
    if (where === 'right') return vw - r.right >= pw + GAP + EDGE ? [r.right + GAP, y] : null;
    return r.left >= pw + GAP + EDGE ? [r.left - GAP - pw, y] : null;
  }

  function place() {
    if (!ui || index < 0) return;
    const { vw, vh } = view(), r = box(steps[index].target);
    ui.pop.classList.toggle('tour-phone', phone());
    const pw = ui.pop.offsetWidth, ph = ui.pop.offsetHeight;
    let at = null;
    if (r && !phone()) {
      for (const where of side ? [side, 'below', 'above', 'right', 'left'] : ['below', 'above', 'right', 'left']) {
        at = spot(where, r, pw, ph);
        if (at) { side = where; break; }
      }
    }
    const dock = !at, high = dock && inSheet();
    if (dock) at = [phone() ? EDGE : vw - pw - EDGE, high ? EDGE : vh - ph - EDGE];
    set(ui.pop, { left: at[0], top: at[1] });

    let hole = { left: vw / 2, top: vh / 2, right: vw / 2, bottom: vh / 2 };
    if (r) {
      // On a phone the docked box is as wide as the page: light up only the part of the target it leaves free.
      const covered = dock && phone();
      hole = { left: clamp(r.left - PAD, 0, vw), right: clamp(r.right + PAD, 0, vw),
               top: clamp(r.top - PAD, covered && high ? at[1] + ph + EDGE : 0, vh),
               bottom: clamp(r.bottom + PAD, 0, covered && !high ? at[1] - EDGE : vh) };
      hole.bottom = Math.max(hole.top, hole.bottom);
    }
    const [a, b, c, d] = ui.shades, h = hole.bottom - hole.top;
    set(a, { left: 0, top: 0, width: vw, height: hole.top });
    set(b, { left: 0, top: hole.bottom, width: vw, height: vh - hole.bottom });
    set(c, { left: 0, top: hole.top, width: hole.left, height: h });
    set(d, { left: hole.right, top: hole.top, width: vw - hole.right, height: h });
    set(ui.ring, { left: hole.left, top: hole.top, width: hole.right - hole.left, height: h });
    ui.ring.hidden = h < 1;
  }
  function set(e, values) {
    for (const [k, v] of Object.entries(values)) {
      const px = `${Math.round(v)}px`;
      if (e.style[k] !== px) e.style[k] = px;
    }
  }

  function onKey(e) {
    const inside = ui.pop.contains(e.target) || e.target === document.body;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); }
    else if (e.key === 'Tab') {
      e.preventDefault();
      const list = [ui.action, ui.skip, ui.prev, ui.next].filter(b => !b.hidden && !b.disabled);
      const i = list.indexOf(document.activeElement);
      list[i < 0 ? 0 : (i + (e.shiftKey ? -1 : 1) + list.length) % list.length].focus({ preventScroll: true });
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && inside && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'ArrowLeft') move(-1);
      else if (seek(index + 1, 1) >= 0) move(1);       // only Done ends the tour, not a held arrow key
    }
  }
  function frame() { place(); raf = requestAnimationFrame(frame); }
  const resized = () => { ui.pop.classList.toggle('tour-phone', phone()); reveal(); };

  function start() {
    if (ui) return;
    opener = document.activeElement;
    startY = scrollY;
    ui = build();
    ui.pop.classList.toggle('tour-phone', phone());
    addEventListener('keydown', onKey, true);
    addEventListener('resize', resized);
    addEventListener('scroll', place, true);
    const first = seek(0, 1);
    if (first < 0) return end(false);
    show(first);
    raf = requestAnimationFrame(frame);
  }

  function end(finished) {
    if (!ui) return;
    cancelAnimationFrame(raf);
    removeEventListener('keydown', onKey, true);
    removeEventListener('resize', resized);
    removeEventListener('scroll', place, true);
    ui.root.remove();
    ui.room.remove();
    ui = null;
    index = -1;
    if (finished) scrollTo({ top: startY, behavior: 'instant' });
    onEnd?.();
    // The opener may be gone (the invitation strip); the header button is always there.
    const back = opener?.isConnected && opener !== document.body && opener.getClientRects().length
      ? opener : document.getElementById('tour-open');
    back?.focus({ preventScroll: true });
  }

  return { start, stop: () => end(false), get active() { return !!ui; } };
}
