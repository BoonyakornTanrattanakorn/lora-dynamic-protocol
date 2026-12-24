// recovery.js: tells the story of a commanded loss from the simulated rows. Pure, no DOM.
// Every sentence is read off the rows; nothing is guessed about what would have happened without the loss.

// Runs of neighbouring cycles in which packets are lost on command.
export function lossGroups(faults = {}) {
  const cycles = Object.keys(faults).filter(k => faults[k]?.dropData || faults[k]?.dropReport)
    .map(Number).sort((a, b) => a - b);
  const groups = [];
  for (const k of cycles) {
    const last = groups.at(-1);
    if (last && k === last.to + 1) last.to = k;
    else groups.push({ from: k, to: k });
  }
  return groups;
}

const join = a => a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a.at(-1)}` : a[0];
const cap = s => s[0].toUpperCase() + s.slice(1);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const count = list => list.filter(Boolean).length;
const wanted = row => row.inject.dropData || row.inject.dropReport;

// steps: [{ cycle, kind: 'loss' | 'protocol' | 'contact' | 'recovered', text }], at most one per cycle.
// recoveredAt: the first cycle after the loss broke the link in which it works again, else null.
export function recovery(rows, c, { from, to }) {
  const found = new Map();
  const add = (cycle, kind, text) => {
    const s = found.get(cycle);
    if (!s) return found.set(cycle, { cycle, kind, text });
    s.text += ` ${text}`;
    if (kind === 'contact' || kind === 'recovered') s.kind = kind;
  };
  const done = recoveredAt => ({ steps: [...found.values()].sort((a, b) => a.cycle - b.cycle), recoveredAt });
  to = Math.min(to, rows.length - 1);
  if (!(from >= 0 && from <= to)) return done(null);

  const adaptive = c.mode === 'adaptive';
  const sf = i => `SF${c.ladder[i]}`, home = `HOME, the slowest SF (${sf(0)})`;
  const list = set => join(set.map(sf));
  const good = r => r.received > 0 && (!adaptive || r.report === 'ok');
  const span = rows.slice(from, to + 1);
  const lostData = span.reduce((n, r) => n + count(r.dropped), 0), lostReports = count(span.map(r => r.reportDropped));
  const cycles = from === to ? `cycle ${from}` : `cycles ${from} to ${to}`;

  // What the command killed in one cycle, as a sentence.
  const lostIn = r => {
    const d = count(r.dropped), total = r.packets.length, parts = [];
    if (d) parts.push(d < total ? `${d} of ${total} DATA packets` : total === 1 ? 'the only DATA packet' : `all ${total} DATA packets`);
    if (r.reportDropped) parts.push(r.request !== r.p ? `the REPORT asking for ${sf(r.request)}` : 'the REPORT');
    const one = parts.length === 1 && (r.reportDropped || d === 1);
    const where = !d && r.request !== r.p ? '' : ` on ${sf(r.p)}`;
    return `${cap(join(parts))}${where} ${one ? 'is' : 'are'} lost on command.`;
  };

  if (!lostData && !lostReports) {
    const why = [];
    if (span.some(r => r.inject.dropData)) why.push(span.every(r => !r.inSync)
      ? 'The ground station was listening on another SF, so it was missing the DATA anyway.'
      : 'By chance, no DATA packet was picked.');
    if (span.some(r => r.inject.dropReport)) why.push(!adaptive ? 'This comparison run sends no REPORT.'
      : span.every(r => r.request === null) ? 'The ground station sent no REPORT here, because it had heard no DATA.'
      : 'By chance, no REPORT was picked.');
    add(to, 'loss', [`Nothing was lost on command in ${cycles}.`, ...why].join(' '));
    return done(null);
  }

  // Cycles in which the command really stopped something the protocol needs.
  const first = span.find(r => r.reportDropped || (!r.received && count(r.dropped)));
  if (!first) {
    const start = span.find(r => count(r.dropped));
    add(start.cycle, 'loss', lostIn(start) + (start.received ? ` ${start.received} still ${start.received === 1 ? 'gets' : 'get'} through.` : ''));
    const failed = count(span.map(r => !good(r)));
    const total = start.cycle === to && from === to ? '' : `In ${cycles} the command lost ${plural(lostData, 'DATA packet')}. `;
    const where = from === to ? 'in this cycle' : 'in every one of these cycles';
    add(to, 'protocol', total + (failed
      ? `The command did not stop the link in any cycle. ${failed === 1 ? 'The cycle that failed' : `The ${failed} cycles that failed`} had other causes.`
      : adaptive
        ? `Nothing changes: DATA was still heard and the REPORT arrived ${where}. One DATA packet is enough, because the ground station judges signal strength, not the number of packets.`
        : `At least one DATA packet still got through ${where}.`));
    return done(null);
  }

  const b = first.cycle, p0 = first.p;
  let end = to + 1;                               // the story stops where the next commanded loss starts
  while (end < rows.length && !wanted(rows[end])) end++;
  const last = end - 1;
  const stop = end < rows.length ? 'the next commanded loss starts' : 'the flight ends';
  let e = to;
  while (good(rows[e])) e--;                      // the last failed cycle among the commanded ones
  let g = e + 1;
  while (g <= last && !good(rows[g])) g++;
  if (g > last) g = null;

  // The loss itself, and what it means in its first cycle.
  const limit = c.missLimit;
  add(b, 'loss', lostIn(first));
  if (adaptive) {
    if (!first.received) add(b, 'loss', `${count(first.dropped) < first.packets.length ? 'The other packets do not get through either. ' : ''}The ground station hears nothing, so it sends no REPORT.`);
    const miss = first.header.miss + 1;
    if (!first.events.includes('trial-failed') && miss < limit)
      add(b, 'loss', `The rocket stays on ${sf(first.next)} and counts ${plural(miss, 'missed REPORT')}${first.next ? `; at ${limit} it goes to HOME` : ''}.`);
    else if (first.p === 0 && miss > limit) add(b, 'loss', `The rocket is already on ${home}, and waits there.`);
  }
  if (b && !good(rows[b - 1])) add(b, 'loss', 'The link was already failing in the cycle before.');

  // Each kind of reaction is told once, the first time it happens.
  const told = new Set();
  const once = (key, cycle, text) => { if (!told.has(key)) { told.add(key); add(cycle, 'protocol', text); } };
  for (let i = b; adaptive && i <= (g ?? last); i++) {
    const r = rows[i], has = x => r.events.includes(x);
    if (!r.inSync) once('apart', i, `The two are not hearing each other: the rocket sends on ${sf(r.p)}, but the ground station listens only on ${list(r.listen)}${c.rule9 === false ? ' (rule 9 is off)' : ''}.`);
    if (i === g) break;
    if (has('switch') && i > b) once('moved', i, `A REPORT gets through and asks for ${sf(r.request)}, so the rocket switches to it.`);
    if (has('trial-rejected')) once('rejected', i, `The ground station turns down the ${sf(r.p)} trial and asks for ${sf(r.request)}.`);
    if (has('trial-failed')) once('trial', i, r.next !== r.p
      ? `The rocket was still trying out ${sf(r.p)} and got no REPORT there, so it falls back to ${sf(r.next)}.`
      : `The rocket was still trying out ${sf(r.p)} and got no REPORT there. It stays, because that is the slower SF of the two.`);
    const gaveUp = has('ground-home') && (r.listen.length > 1 || r.listen[0] !== 0);
    if (has('rocket-home') && gaveUp) {
      told.add('rocket').add('ground');
      add(i, 'protocol', `${limit === 1 ? 'One cycle without contact is enough here' : `That is ${limit} cycles in a row without contact`}, so both sides give up and go back to ${home}.`);
    }
    else if (has('rocket-home')) once('rocket', i, `${limit === 1 ? 'One missed REPORT is enough here' : `That makes ${limit} missed REPORTs in a row`}, so the rocket goes back to ${home}.`);
    else if (r.p === 0 && r.report !== 'ok' && r.header.miss + 1 === limit)
      once('rocket', i, `That makes ${plural(limit, 'missed REPORT')} in a row. The rocket is already on ${home}, and stays there.`);
    if (gaveUp)
      once('ground', i, `After ${plural(limit, 'silent cycle')} the ground station gives up on other SFs and listens only on ${sf(0)}.`);
    else if (r.nextListen.length > 1 && r.listen.length === 1)
      once('scan', i, `The ground station cannot be sure which SF the rocket is on now, so it listens on ${list(r.nextListen)} (rule 9).`);
  }

  if (to > from) {
    const what = [lostData && plural(lostData, 'DATA packet'), lostReports && plural(lostReports, 'REPORT')].filter(Boolean);
    const unsent = adaptive && span.some(r => r.inject.dropReport && r.request === null);
    add(to, 'loss', `The commanded losses end after this cycle. In all, ${join(what)} ${lostData + lostReports === 1 ? 'was' : 'were'} lost on command.${unsent ? ' Where the ground station heard no DATA, there was no REPORT to lose.' : ''}`);
  }

  const heard = adaptive ? 'DATA and the REPORT both get through' : 'DATA gets through';
  const weak = r => r.inSync && !good(r) && (r.margin < 0 || (adaptive && r.reportMargin < 0));
  if (g === null) {
    const after = rows.slice(to + 1, end);
    let text = !after.length ? `${cap(stop)} right after the commanded losses, before the link could recover.`
      : `${cap(stop)} before ${adaptive ? 'DATA and a REPORT both get through' : 'DATA gets through'} again.`;
    if (after.length && after.every(weak)) text += ' The signal itself was too weak in every cycle since the commanded losses ended.';
    else if (after.length && after.every(r => !r.inSync)) text += ' The two were still on different SFs.';
    add(last, 'protocol', text);
    return done(null);
  }

  const now = rows[g], stayed = rows.slice(b, g + 1).every(r => r.p === p0);
  const late = rows.slice(to + 1, g).some(weak) ? ' Some cycles after the commanded losses failed because the signal itself was too weak.' : '';
  const asks = adaptive && now.next !== now.p ? ` The ground station now asks for ${sf(now.next)}.` : '';
  const flickered = rows.slice(b, g - 1).some(good);       // it worked now and then before this
  const after = g - b === 1 ? 'in the very next cycle' : `${g - b} cycles after the first loss`;
  const still = g <= to ? ', although commanded losses are still on' : '';
  const again = flickered ? `Contact came and went for a while. Now ${heard} again${still}.`
    : `${cap(heard)} again ${after}${still}.`;
  if (!adaptive) add(g, 'recovered', `${again}${late}`);
  else if (now.p >= p0) {
    const where = stayed ? `The rocket stayed on ${sf(p0)} the whole time.`
      : now.p === p0 ? `The rocket is back on ${sf(p0)}, the SF it used before.`
      : `The rocket is now on ${sf(now.p)}, faster than the ${sf(p0)} it used before.`;
    add(g, 'recovered', `${again} ${where}${late}${asks}`);
  } else {
    add(g, 'contact', `${again} The rocket is on ${sf(now.p)}, slower than the ${sf(p0)} it used before.${late}${asks}`);
    let j = g + 1;
    while (j <= last && !(good(rows[j]) && rows[j].p >= p0)) j++;
    for (let i = g + 1; i < Math.min(j, end) && !asks; i++) if (rows[i].events.includes('switch') && rows[i].next > rows[i].p) {
      const why = rows[i].inject.force === undefined
        ? `The signal has been strong enough for ${c.upCycles === 1 ? 'a cycle' : `${c.upCycles} cycles in a row`}, so the` : 'The';
      add(i, 'protocol', `${why} ground station asks for ${sf(rows[i].next)} and the rocket switches.`);
      break;
    }
    if (j <= last) add(j, 'recovered', rows[j].p === p0
      ? `The rocket is back on ${sf(p0)}, the SF it used before the loss, and ${heard.replace('get through', 'get through there')}.`
      : `The rocket is now on ${sf(rows[j].p)}, faster than the ${sf(p0)} it used before the loss.`);
    else add(last, 'protocol', `${cap(stop)} with the rocket on ${sf(rows[last].p)}. It has not got back to ${sf(p0)}.`);
  }
  return done(g);
}
