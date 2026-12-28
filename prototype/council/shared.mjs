// Offline adapter for the fixed guest example. Discussion text stays local.
// No provider, network client or general-purpose send hook.
import { createHash, randomUUID } from 'node:crypto';
import { createCouncil } from './council.mjs';
import { agents, brief, proposals, challenges } from './example.mjs';

const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Limit the local wait too. This never retries or cancels an outstanding
// mutation. Only the server can decide whether it committed.
async function bounded(call, ms = 5000) {
  let timer;
  try {
    return await Promise.race([call, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Unconfirmed store call')), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

// Count time waiting for both store calls, including a slow commit. The
// offline worker shares the emulator's wall clock. Either clock can veto.
function sendWindow(attemptId) {
  const limit = 5000;
  const wall = Date.now();
  const mono = performance.now();
  let lastWall = wall;
  let lastMono = mono;
  return permit => {
    const { issuedAt, sendUntil, replyUntil } = permit;
    if (permit.attemptId !== attemptId || ![issuedAt, sendUntil, replyUntil].every(Number.isSafeInteger) ||
        sendUntil !== issuedAt + limit || replyUntil !== issuedAt + 120_000) return false;

    const now = Date.now();
    const tick = performance.now();
    if (!Number.isSafeInteger(wall) || wall < 0 || !Number.isSafeInteger(now) ||
        now < lastWall || now - wall >= limit || issuedAt < wall || now < issuedAt || now >= sendUntil)
      return false;
    if (!Number.isFinite(mono) || mono < 0 || !Number.isFinite(tick) ||
        tick < lastMono || tick - mono >= limit) return false;
    lastWall = now;
    lastMono = tick;
    return true;
  };
}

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
    try { shared = await bounded(store.status()); } catch { /* No confirmation. */ }
    const current = shared?.requestId === card.id ? shared : null;
    const terminal = ['stopped', 'revoked', 'expired'].includes(current?.state);
    return {
      id: card.id, status: 'incomplete', reason: terminal ? current.state : 'uncertain',
      turns: current?.started ?? null, answers: current?.answered ?? null, summary: null,
    };
  }

  try {
    c.approve(card); // Synthetic consent, exactly as in the local example.
    if (await bounded(store.register({ ...target, seats, expires: card.expires })) !== true) return incomplete();
    for (const round of [1, 2]) {
      for (const [i, endpoint] of participants.entries()) {
        const turn = c.take(round, endpoint);
        if (!turn) return incomplete();
        const claim = { ...target, seat: seats[i], round, attemptId: randomUUID() };
        pending = claim;
        // A committed start spends this turn. Never retry a false or lost return.
        const fresh = sendWindow(claim.attemptId);
        const permit = await bounded(store.start(claim));
        if (permit === false) return incomplete();
        // Recheck the spent attempt immediately before the scripted send.
        if (!fresh(permit) || await bounded(store.canSend(claim), permit.sendUntil - Date.now()) !== true || c.result() || !fresh(permit))
          throw new Error('Permission lost');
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
        if (await bounded(store.finish({ ...claim, answer: receipt, usageMicros: 0 }), permit.replyUntil - Date.now()) !== true)
          throw new Error('Receipt unconfirmed');
        pending = null;
      }
    }
    const status = await bounded(store.status());
    if (status?.requestId === card.id && status.state === 'complete' &&
        status.started === 6 && status.answered === 6) return c.result();
  } catch {
    // A lost response might mean the mutation committed. No local fallback.
    if (pending) {
      try { await bounded(store.uncertain(pending)); } catch { /* A missing record cannot grant a turn. */ }
    }
  }
  return incomplete();
}
