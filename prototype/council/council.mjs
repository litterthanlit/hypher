import { createHash, randomInt, randomUUID } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';
import { plain } from '../pr-review/prose.mjs';
import { summarize } from './report.mjs';
import { propose, challenge, sharing, namesParticipant } from '../../hypher-web/shared/councilPolicy.mjs';

const labels = 'ABC';
const triple = list => Array.isArray(list) && list.length === 3 && same(Object.keys(list), ['0', '1', '2']);
const unique = values => new Set(values.map(v => v.toLowerCase())).size === 3;
const fields = (value, names) => value && Object.getPrototypeOf(value) === Object.prototype &&
  same(Object.keys(value).sort(), [...names].sort());
const line = (value, limit) => plain(value, limit) === value;
const identifier = value => line(value, 60) && /^[a-z][a-z0-9._-]{2,}$/i.test(value);

function preview(input, start, pin) {
  try {
    const { project, brief, participants } = structuredClone(input);
    const { requestId: id, expires } = pin;
    if (!fields(pin, ['requestId', 'expires']) ||
        !Number.isSafeInteger(expires) || expires <= start || expires > start + 900_000 ||
        typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ||
        !fields(input, ['project', 'brief', 'participants']) || !identifier(project) ||
        !fields(brief, ['question', 'context', 'options']) ||
        !line(brief.question, 240) || !line(brief.context, 500) ||
        !triple(brief.options) ||
        !brief.options.every(s => line(s, 48)) || !unique(brief.options) ||
        !triple(participants) ||
        !participants.every(p => fields(p, ['agent', 'session']) && identifier(p.agent) && identifier(p.session)) ||
        !unique(participants.map(p => p.agent)) || !unique(participants.map(p => p.session)) ||
        [brief.question, brief.context, ...brief.options].some(text => namesParticipant(text, participants)) ||
        !Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(start + 900_000)) return null;

    return {
      id, version: createHash('sha256').update(JSON.stringify(brief)).digest('hex'),
      project, brief, participants, mode: 'offline simulation', expires,
      sharing,
      tasks: [propose, challenge], turns: 6, reports: 1, paidOverage: false, stop: 'Stop ends this discussion and prevents further turns.',
    };
  } catch {
    return null;
  }
}

// Use fresh aliases, independent of signup and arrival order. Only the controller
// sees the mapping. The simulated sessions get their own label in round two.
function aliases() {
  const ids = [...labels];
  for (let i = ids.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  return ids;
}

const proposalFields = ['choice', 'reason', 'risk', 'check', 'assumption'];
const challengeFields = [...proposalFields, 'peer', 'critique', 'reflection'];

function valid(answer, ticket, card) {
  const challenge = ticket.round === 2;
  if (!fields(answer, challenge ? challengeFields : proposalFields) ||
      !card.brief.options.includes(answer.choice)) return false;
  if (challenge && (!['A', 'B', 'C'].includes(answer.peer) || answer.peer === ticket.label)) return false;
  return Object.entries(answer).every(([key, value]) =>
    key === 'choice' || key === 'peer' || (line(value, 160) && !namesParticipant(value, card.participants)));
}

// A single, in-memory rehearsal. The caller represents a trusted host with a
// simulated clock and roster. No credential, transport, executable or agent hook.
export function createCouncil(input, now = Date.now, pin) {
  function readClock() {
    try { return now(); } catch { return NaN; }
  }
  let last = readClock();
  // Reviewing a server preview uses part of the window. Never restart its clock.
  const card = preview(input, last, pin === undefined ? { requestId: randomUUID(), expires: last + 900_000 } : pin);
  if (!card) throw new Error('Invalid offline Council request.');
  const { participants, brief, id, version } = card;
  const names = aliases();
  const turns = [];
  let approved = false;
  let outcome = null;

  function finish(reason, data = {}) {
    outcome ??= {
      id, version, mode: card.mode, status: reason ? 'incomplete' : 'complete',
      reason, turns: turns.length, answers: turns.filter(t => t.answer).length, summary: null, ...data,
    };
  }

  function active() {
    if (outcome) return false;
    const time = readClock();
    if (!Number.isSafeInteger(time) || time < last) finish('clock');
    else if (time >= card.expires) finish('timeout');
    last = time;
    return !outcome;
  }

  function approve(snapshot) {
    if (!active()) return;
    if (!same(snapshot, card)) return finish('approval');
    approved = true;
  }

  const find = (round, seat) => turns.find(t => t.ticket.round === round && t.seat === seat);
  const answered = round => participants.every((_, seat) => find(round, seat)?.answer);

  function take(round, endpoint) {
    if (!active() || !approved || ![1, 2].includes(round)) return null;
    const seat = participants.findIndex(p => same(p, endpoint));
    if (seat < 0) {
      finish('unverified');
      return null;
    }
    if (find(round, seat) || (round === 2 && !answered(1))) return null;

    const ticket = { id, version, round, ...participants[seat] };
    const prompt = { brief, task: card.tasks[round - 1] };
    if (round === 2) {
      ticket.label = names[seat];
      // Share the same selected fields in a fixed order. Keep the ticket
      // and the sender's field ordering out of the challenge packet.
      prompt.proposals = [...labels].map(label => {
        const { choice, reason, risk, check, assumption } = find(1, names.indexOf(label)).answer;
        return { label, choice, reason, risk, check, assumption };
      });
    }
    // Taking a turn spends it, even if its answer is lost.
    turns.push({ ticket, seat });
    return structuredClone({ ticket, prompt });
  }

  function reply(ticket, response) {
    if (!active() || !approved) return;
    const turn = turns.find(t => same(t.ticket, ticket));
    if (!turn) return finish('unverified');
    try {
      const answer = structuredClone(response);
      if (turn.answer) {
        if (!same(turn.answer, answer)) finish('conflicting-reply');
        return;
      }
      if (!valid(answer, turn.ticket, card)) return finish('invalid-answer');
      turn.answer = answer;
    } catch {
      return finish('invalid-answer');
    }
    if (!answered(2)) return;

    const rows = round => participants.map(({ agent }, i) => ({ agent, ...find(round, i).answer }));
    const proposals = rows(1);
    const challenges = rows(2).map(c => ({ ...c, peer: participants[names.indexOf(c.peer)].agent }));
    const summary = summarize({ question: brief.question, proposals, challenges });
    const details = { proposals, challenges };
    finish(null, { summary, details });
  }

  return {
    preview: () => structuredClone(card), approve, take, reply,
    stop: () => finish('stop'), revoke: () => finish('revoke'), uncertain: () => finish('uncertain'),
    result() {
      active();
      return structuredClone(outcome);
    },
  };
}
