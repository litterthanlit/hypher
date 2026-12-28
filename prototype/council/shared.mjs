// Offline adapter for the fixed guest example. Only fingerprints cross the
// state boundary. No provider, network client or general-purpose send hook.
import { createHash } from 'node:crypto';
import { createCouncil } from './council.mjs';
import { agents, brief, proposals, challenges } from './example.mjs';

const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function rehearseShared(projectId, store) {
  const participants = agents.map((agent, i) => ({ agent, session: 'practice-' + i }));
  const c = createCouncil({ project: 'p-' + fingerprint(projectId).slice(0, 32), brief, participants });
  const card = c.preview();
  const target = { projectId, requestId: card.id, approval: fingerprint([projectId, card]) };
  const seats = participants.map(p => fingerprint([card.id, p.agent, p.session]));
  let pending = null;

  async function incomplete() {
    c.uncertain();
    let shared;
    try { shared = await store.status(); } catch { /* No confirmation. */ }
    const current = shared?.requestId === card.id ? shared : null;
    const terminal = ['stopped', 'revoked', 'expired'].includes(current?.state);
    return {
      id: card.id, status: 'incomplete', reason: terminal ? current.state : 'uncertain',
      turns: current?.started ?? null, answers: current?.answered ?? null, summary: null,
    };
  }

  try {
    c.approve(card); // Synthetic consent, exactly as in the local example.
    if (await store.register({ ...target, seats, expires: card.expires }) !== true) return incomplete();
    for (const round of [1, 2]) {
      for (const [i, endpoint] of participants.entries()) {
        const turn = c.take(round, endpoint);
        if (!turn) return incomplete();
        const claim = { ...target, seat: seats[i], round };
        pending = claim;
        // A committed start spends this turn. Never retry a false or lost return.
        if (await store.start(claim) !== true) return incomplete();
        if (c.result()) throw new Error('Discussion ended');
        let answer = proposals[i];
        if (round === 2) {
          const challenge = challenges[i];
          const targetChoice = proposals['ABC'.indexOf(challenge.peer)].choice;
          const peer = turn.prompt.proposals.find(p => p.choice === targetChoice).label;
          answer = { ...challenge, peer };
        }
        c.reply(turn.ticket, answer);
        if (c.result()?.status === 'incomplete') throw new Error('Invalid reply');
        const receipt = fingerprint([target.approval, turn.ticket, answer]);
        if (await store.finish({ ...claim, answer: receipt }) !== true) return incomplete();
        pending = null;
      }
    }
    const status = await store.status();
    if (status?.requestId === card.id && status.state === 'complete' &&
        status.started === 6 && status.answered === 6) return c.result();
  } catch {
    // A lost response might mean the mutation committed. No local fallback.
    if (pending) {
      try { await store.uncertain(pending); } catch { /* A missing record cannot grant a turn. */ }
    }
  }
  return incomplete();
}
