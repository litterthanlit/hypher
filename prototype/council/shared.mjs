// Offline adapter for the fixed guest example. Discussion text stays local.
// No provider, network client or general-purpose send hook.
import { createHash, randomUUID } from 'node:crypto';
import { createCouncil } from './council.mjs';
import { agents, brief, proposals, challenges } from './example.mjs';

const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Limit the local wait too. This never retries or cancels an outstanding
// mutation. Only the server can decide whether it committed.
export async function bounded(call, ms = 5000) {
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

// Shared by the scripted rehearsal and the disposable process fixture. A
// committed start is spent, even if its response is lost. The caller must
// check fresh() synchronously at the point of dispatch.
export async function reserveTurn(store, claim) {
  const fresh = sendWindow(claim.attemptId);
  const permit = await bounded(store.start(claim));
  if (permit === false) return false;
  if (!fresh(permit) || await bounded(store.canSend(claim), permit.sendUntil - Date.now()) !== true)
    throw new Error('Permission lost');
  return { fresh: () => fresh(permit), replyUntil: permit.replyUntil };
}

// Keep the same controller, tickets, receipt fingerprints and report gate
// whether a turn runs here or in a disposable local process.
export function prepareShared(projectId, store) {
  const participants = agents.map((agent, i) => ({ agent, session: 'practice-' + i }));
  const c = createCouncil({ project: 'p-' + fingerprint(projectId).slice(0, 32), brief, participants });
  const card = c.preview();
  const target = { projectId, requestId: card.id, approval: fingerprint([projectId, card]) };
  const seats = participants.map(p => fingerprint([card.id, p.agent, p.session]));
  const grant = { ...target, seats, expires: card.expires };
  c.approve(card); // Synthetic consent, exactly as in the local example.

  function take(round, i) {
    const turn = c.take(round, participants[i]);
    if (!turn) return null;
    let answer = proposals[i];
    if (round === 2) {
      const challenge = challenges[i];
      const targetChoice = proposals['ABC'.indexOf(challenge.peer)].choice;
      const peer = turn.prompt.proposals.find(p => p.choice === targetChoice).label;
      answer = { ...challenge, peer };
    }
    return { turn: { ...target, seat: seats[i], round }, ticket: turn.ticket, answer };
  }

  function receipt(ticket, answer) {
    c.reply(ticket, answer);
    if (c.result()?.status === 'incomplete') throw new Error('Invalid reply');
    return fingerprint([target.approval, ticket, answer]);
  }

  async function currentStatus() {
    let shared;
    try { shared = await bounded(store.status()); } catch { /* No confirmation. */ }
    return shared?.requestId === card.id ? shared : null;
  }

  // Reading a stopped outcome must not prevent validation of an in-flight
  // reply for usage. Only the store can accept an answer for this grant.
  async function report(confirmed = true) {
    let current = await currentStatus();
    if (confirmed && current?.state === 'complete' && current.started === 6 && current.answered === 6) {
      const local = c.result();
      if (local?.status === 'complete') return local;
    }
    // Keep the rehearsal's fallback read for counts. It cannot release a
    // recommendation or trigger another send after a lost confirmation.
    if (confirmed && !current) current = await currentStatus();
    const terminal = ['stopped', 'revoked', 'expired'].includes(current?.state);
    return {
      id: card.id, status: 'incomplete', reason: terminal ? current.state : 'uncertain',
      turns: current?.started ?? null, answers: current?.answered ?? null, summary: null,
    };
  }

  function incomplete() {
    c.uncertain();
    return report(false);
  }

  return { grant, take, receipt, active: () => !c.result(), report, incomplete };
}

export async function rehearseShared(projectId, store) {
  const { grant, take, receipt, active, report, incomplete } = prepareShared(projectId, store);
  let pending = null;
  try {
    if (await bounded(store.register(grant)) !== true) return incomplete();
    for (const round of [1, 2]) {
      for (const i of grant.seats.keys()) {
        const job = take(round, i);
        if (!job) return incomplete();
        const claim = { ...job.turn, attemptId: randomUUID() };
        pending = claim;
        const permit = await reserveTurn(store, claim);
        if (permit === false) return incomplete();
        if (!active() || !permit.fresh()) throw new Error('Permission lost');
        const answer = receipt(job.ticket, job.answer);
        if (await bounded(store.finish({ ...claim, answer, usageMicros: 0 }), permit.replyUntil - Date.now()) !== true)
          throw new Error('Receipt unconfirmed');
        pending = null;
      }
    }
    return report();
  } catch {
    // A lost response might mean the mutation committed. No local fallback.
    if (pending) {
      try { await bounded(store.uncertain(pending)); } catch { /* A missing record cannot grant a turn. */ }
    }
  }
  return incomplete();
}
