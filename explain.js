// explain.js: turns one cycle row into plain words. Pure, no DOM.
export const EVENT_LABELS = {
  switch: 'SF switch', confirmed: 'Switch confirmed', 'trial-rejected': 'Trial rejected',
  'request-lost': 'Request lost', 'trial-failed': 'Trial failed',
  'rocket-home': 'Rocket back to HOME', 'ground-home': 'Ground station back to HOME',
};

const join = a => a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a.at(-1)}` : a[0];

// Only causes the row itself records, and only when the margin was low enough for them to matter.
function cause(row, c, report) {
  const margin = report ? row.reportMargin : row.margin;
  if (!(margin < c.downDb)) return '';
  const noise = report ? row.ch.noiseUp : row.ch.noiseDown;
  const found = [];
  if (row.link.beyondHorizon) found.push('beyond the horizon');
  else if (row.link.landed > 0) found.push('rocket lying on the ground');
  if (c.antennaSwingDb >= 3 && row.link.antRocket + row.link.antGround <= -c.antennaSwingDb / 2) found.push('antennas pointing end-on');
  if (row.ch.nullLoss > 0) found.push('spin dropout');
  if (c.burstDb >= 3 && c.burstDb > 3 * c.noiseSd && noise >= c.burstDb) found.push('noise burst');
  if (!found.length && margin < 0) found.push('signal too weak');
  return found.length ? ` (${join(found)})` : '';
}

export function explain(row, c) {
  const sf = i => `SF${c.ladder[i]}`;
  const list = set => join(set.map(sf));
  const { p, next, request, events, inject, header } = row;
  const home = `HOME (${sf(0)})`, total = row.packets.length, got = row.received;
  const has = e => events.includes(e);
  const count = `${got} of ${total} DATA ${total === 1 ? 'packet' : 'packets'} arrived`;
  // Packets the command really killed, and those the radio path lost by itself.
  const commanded = row.dropped.filter(Boolean).length;
  const other = row.packets.filter((x, k) => x === 'lost' && !row.dropped[k]).length;
  const byCommand = commanded ? `${commanded} lost on command` : '';
  const pathCause = other ? cause(row, c, false).slice(2, -1) : '';
  const lossNotes = [byCommand, pathCause && `${commanded ? 'other ' : ''}losses: ${pathCause}`].filter(Boolean);
  const paren = notes => notes.length ? ` (${notes.join('; ')})` : '';

  if (c.mode !== 'adaptive')
    return `${count} on ${sf(p)}${paren(lossNotes)}. This comparison run stays on ${sf(p)} and sends no REPORT.`;

  const covered = row.nextListen.includes(next);
  const miss = header.miss + 1, limit = c.missLimit;
  const listening = `Next cycle the ground station listens ${row.nextListen.length > 1 ? 'on' : 'only on'} ${list(row.nextListen)}`;
  const follow = covered ? `${listening}, so it will still hear the rocket.`
    : `${listening} while the rocket is on ${sf(next)}, so it will not hear the rocket.`;

  if (!row.inSync) {
    const first = `The rocket sends on ${sf(p)}, but the ground station listens only on ${list(row.listen)}${c.rule9 === false ? ' (rule 9 is off)' : ''}, so they are not hearing each other.`;
    if (has('rocket-home')) return `${first} After ${limit} missed REPORTs the rocket goes back to ${home}${covered ? ', where the ground station can hear it' : ''}.`;
    if (has('ground-home')) return `${first} After ${limit} silent cycles the ground station goes back to ${home}${covered ? ' and can hear the rocket again' : ''}.`;
    if (covered) return `${first} Next cycle they share an SF again.`;
    if (has('trial-failed') && next !== p) return `${first} The trial fails and the rocket goes back to ${sf(next)}.`;
    return `${first} The fallback to ${home} after ${limit} misses brings them together again.`;
  }

  // What the rocket does after a REPORT that did not arrive.
  const after = () => {
    if (has('rocket-home')) return `the rocket has missed ${limit} REPORTs in a row and goes back to ${home}`;
    if (has('trial-failed')) return next !== p
      ? `the ${sf(p)} trial fails and the rocket goes back to ${sf(next)}`
      : `the trial ends and the rocket stays on ${sf(p)}, the slower SF`;
    if (miss > limit || (miss === limit && p === 0)) return `the rocket waits on ${home}`;
    const warn = miss === limit - 1 && next !== 0 ? `; one more miss sends it to HOME` : '';
    return `the rocket stays on ${sf(next)} (missed REPORT ${miss} of ${limit}${warn})`;
  };

  if (row.report === 'none') {
    if (!total) return `A cycle is too short for a DATA packet on ${sf(p)}, so nothing is heard and no REPORT is sent. ${cap(after())}.`;
    let why;
    if (commanded === total) why = `All the DATA on ${sf(p)} was lost on command`;
    else if (row.packets.every(x => x === 'scan')) why = `The only DATA ${total === 1 ? 'packet' : 'packets'} went by while the ground station scanned ${list(row.listen)}`;
    else if (commanded) why = `No DATA was heard on ${sf(p)}${paren(lossNotes)}`;
    else why = `No DATA was heard on ${sf(p)}${cause(row, c, false)}`;
    const first = `${why}, so the ground station sends no REPORT.`;
    if (has('ground-home')) {
      const both = has('rocket-home') ? `Both sides give up after ${limit} cycles and go back to ${home}`
        : `After ${limit} silent cycles the ground station listens only on ${home}`;
      return `${first} ${both}${covered ? '' : `, but the rocket is still on ${sf(next)}`}.`;
    }
    if (!covered) return `${first} ${cap(after())}, but the ground station will listen on ${list(row.nextListen)} only.`;
    return `${first} ${cap(after())}.`;
  }

  if (row.report === 'lost') {
    const what = request !== p ? `REPORT asking for ${sf(request)}`
      : header.confirmed ? 'REPORT' : `REPORT confirming ${sf(p)}`;
    const first = row.reportDropped ? `The ${what} was lost on command, so ${after()}.`
      : `The ${what} was lost${cause(row, c, true)}, so ${after()}.`;
    return !covered || row.nextListen.length > 1 ? `${first} ${follow}` : first;
  }

  const forced = inject.force !== undefined && inject.force !== null;
  if (has('trial-rejected')) {
    const why = forced ? `The ground station turns down the ${sf(p)} trial`
      : `${sf(p)} does not have enough margin, so the ground station turns down the trial`;
    return `${why} and asks for ${sf(request)}. The rocket hears this and goes to ${sf(next)}.`;
  }
  if (has('switch')) {
    let why = '';
    if (!forced && request > p) why = `The signal has been strong enough for ${sf(request)} for ${c.upCycles} cycles, so the`;
    else if (!forced && request < p) why = `The margin on ${sf(p)} fell below ${c.downDb} dB, so the`;
    const first = `${why || 'The'} ground station asked for ${sf(request)} and the rocket heard it.`;
    const until = row.nextListen.length > 1 ? `; meanwhile the ground station listens on ${list(row.nextListen)}` : '';
    return `${first} ${sf(next)} is a trial until a REPORT arrives there${until}.`;
  }
  if (has('confirmed')) return `The REPORT arrived on ${sf(p)}, so the switch to ${sf(p)} is confirmed. ${count}${paren(byCommand ? [byCommand] : [])}.`;

  const notes = [];
  if (row.packets[0] === 'scan') notes.push(`one missed while the ground station scanned ${list(row.listen)}`);
  notes.push(...lossNotes);
  return `${count}${paren(notes)} and the REPORT got back. The rocket stays on ${sf(p)}.`;
}

const cap = s => s[0].toUpperCase() + s.slice(1);
