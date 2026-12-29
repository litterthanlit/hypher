import { randomUUID, createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { internal } from "../../convex/_generated/api";
import { lab } from "./councilLab.mjs";
import { agents, brief, proposals, challenges } from "../../../prototype/council/example.mjs";
import { reserveTurn } from "../../../prototype/council/shared.mjs";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: 1_800_000_000_000 });
  vi.stubEnv("BETA_INVITE_GATE_ENABLED", "true");
  vi.stubEnv("COUNCIL_REHEARSAL_PROJECT_ID", "");
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

const hash = data => createHash("sha256").update(JSON.stringify(data)).digest("hex");

it("has no registered function that can start a discussion from an arbitrary fingerprint", async () => {
  const { db, projectId, status } = await lab();
  const owner = db.withIdentity({ subject: "demo-builder" });
  await expect(owner.mutation(internal.council.register, {
    projectId, requestId: randomUUID(), approval: "a".repeat(64), expires: Date.now() + 900_000,
    seats: ["1", "2", "3"].map(s => s.repeat(64)),
  })).rejects.toThrow(/register/);
  expect(await status()).toBeNull();
});

async function open() {
  const state = await lab();
  const { db, projectId } = state;
  const owner = db.withIdentity({ subject: "demo-builder" });
  const card = await owner.mutation(internal.council.preview, { projectId, brief });
  const { requestId } = card;
  vi.advanceTimersByTime(45_000);
  const grant = await owner.mutation(internal.council.approve, {
    ...card, consent: "council-discussion-v1",
  });
  const target = { projectId, requestId };
  const evidence = () => owner.query(internal.council.evidence, target);
  const claims = card.participants.map((p, i) => ({
    ...target, approval: grant.approval, seat: grant.seats[i],
    endpoint: { ...p, session: `sim-${requestId}-${i}` },
  }));
  function claim(i = 0, round = 1) {
    return { ...claims[i], round, attemptId: randomUUID() };
  }
  // The simulated recipient sees no worker credentials or approval.
  function observe({ endpoint, round }, answer, sender = owner) {
    return sender.mutation(internal.council.observeSimulation, { ...target, endpoint, round, answer });
  }
  return { ...state, card, owner, target, grant, claim, observe, evidence };
}

it.each(["stopped", "complete", "active"])("checks an older roster against its recorded approval (%s)", async state => {
  const { db, row, status, evidence, store, claim } = await open();
  const saved = await row();
  // Model an older release with the same approval format but different seat identities.
  const seats = saved.seats.map(s => hash(["previous", s]));
  const approval = hash(["approval", saved.userId, saved.projectId, saved.requestId,
    saved.previewVersion, seats, saved.expires]);
  const turns = state === "complete" ? [1, 2].flatMap(round => seats.map(seat => {
    const answer = hash([seat, round]);
    return { seat, round, answer, observed: answer, usageMicros: 0, attemptId: randomUUID(), issuedAt: saved.updated };
  })) : [];
  await db.run(({ db }) => db.patch(saved._id, { state, seats, approval, turns }));
  if (state === "active") {
    expect((await status()).state).toBe("uncertain");
    expect(await evidence()).toBeNull();
    expect(await store.start({ ...claim(), approval, seat: seats[0] })).toBe(false);
    return;
  }
  expect((await status()).state).toBe(state);
  expect(await evidence()).toMatchObject({ matchedReceipts: turns.length, recommendation: null });
  await db.run(({ db }) => db.patch(saved._id, { expires: saved.expires + 1 }));
  expect((await status()).state).toBe("uncertain");
  expect(await evidence()).toBeNull();
});

it.each(["complete", "stop on sixth reply", "mismatched final receipt"])("gates the report on local and shared replies: %s", async outcome => {
  const { card, grant, claim, observe, evidence, status, row, bind, stop } = await open();
  expect(card).toMatchObject({
    mode: "offline simulation", turns: 6, reports: 1, minutes: 15, payer: "none",
    costLimitMicros: 0, paidOverage: false, brief,
  });
  expect(card.participants.map(p => p.agent)).toEqual(agents);
  expect(card.stop).toMatch(/may still/);
  expect(JSON.stringify(card)).not.toMatch(/attemptId|demo-builder|session|approval|seats/);
  const participants = agents.map((agent, i) => ({ agent, session: claim(i).endpoint.session }));
  const c = bind(card, grant);
  const snapshot = c.preview();
  expect(snapshot).toMatchObject({
    id: card.requestId, brief, participants, expires: card.expires, tasks: card.tasks, sharing: card.sharing,
  });
  for (const round of [1, 2]) {
    for (const i of participants.keys()) {
      const { ticket, prompt, endpoint } = await c.take(i, round);
      expect(JSON.stringify(prompt)).not.toMatch(/demo-builder|sim-|Astra|Opus|Neon|approval|attemptId/);
      const reply = round === 1 ? proposals[i] : {
        ...challenges[i], peer: prompt.proposals.find(p =>
          p.choice === proposals["ABC".indexOf(challenges[i].peer)].choice).label,
      };
      const last = round === 2 && i === 2;
      if (last && outcome === "stop on sixth reply") {
        expect(await stop(card.requestId)).toBe(true);
        expect(await c.reply(ticket, reply)).toBe(false);
        expect(await c.report()).toBeNull();
        return;
      }
      const answer = hash([card.version, ticket, reply]);
      expect(await observe({ endpoint, round }, answer)).toBe(true);
      if (last && outcome === "mismatched final receipt") {
        expect(await c.reply(ticket, { ...reply, reason: "Unapproved replacement" })).toBe(false);
        expect(await c.report()).toBeNull();
        return;
      }
      expect(await c.reply(ticket, reply)).toBe(true);
    }
  }
  expect(await c.report()).toMatchObject({ recommendation: "Project only", decision: null });
  expect(await status()).toMatchObject({ started: 6, answered: 6, state: "complete" });
  const view = await evidence();
  expect(view).toMatchObject({ authorized: 6, simulatedReplies: 6, matchedReceipts: 6,
    providerDelivery: "unverified", providerReplies: "unverified", recommendation: null });
  for (const value of [grant.approval, ...grant.seats, brief.question, "demo-builder", "sim-"]) {
    expect(JSON.stringify([view, await status()])).not.toContain(value);
  }
  expect(JSON.stringify(await row())).not.toMatch(/guest|workspace|sim-|Astra|Opus|Neon/i);
});

it.each(["agent", "model", "provider", "session"])("blocks changes to the approved %s", async key => {
  const { claim, store, status } = await open();
  const turn = claim();
  turn.endpoint[key] = "replacement";
  expect(await store.start(turn)).toBe(false);
  expect(await status()).toMatchObject({ started: 0, answered: 0 });
});

it("a winning claim alone cannot simulate delivery or fabricate an answer", async () => {
  const { claim, store, status, db, observe, evidence } = await open();
  const turn = claim();
  expect(await store.start(turn)).toBeTruthy();
  const answer = hash("invented");
  await expect(observe(turn, answer, db)).rejects.toThrow("Unauthorized");
  expect(await store.finish({ ...turn, answer, usageMicros: 0 })).toBe(false);
  expect(await status()).toMatchObject({ state: "uncertain", started: 1, answered: 0 });
  expect(await evidence()).toMatchObject({ authorized: 1, simulatedReplies: 0, matchedReceipts: 0, recommendation: null });
  expect(await store.start(claim(1))).toBe(false);
});

it("the observer must match the owner, exact endpoint, round and receipt", async () => {
  const { claim, store, db, status, observe, evidence, target } = await open();
  const job = claim();
  const answer = hash("simulated reply");
  expect(await observe(job, answer)).toBe(false);
  expect(await store.start(job)).toBeTruthy();
  await db.run(({ db }) => db.insert("betaAccess", { userId: "other", grantedAt: Date.now() }));
  const other = db.withIdentity({ subject: "other" });
  expect(await other.query(internal.council.evidence, target)).toBeNull();
  expect(await observe(job, answer, other)).toBe(false);
  expect(await observe(claim(1), answer)).toBe(false);
  expect(await observe(claim(0, 2), answer)).toBe(false);
  expect(await observe(job, answer)).toBe(true);
  expect(await store.canSend(job)).toBe(false);
  expect(await store.finish({ ...job, answer: hash("different reply"), usageMicros: 0 })).toBe(false);
  expect(await status()).toMatchObject({ state: "uncertain", answered: 0 });
  expect(await evidence()).toMatchObject({ authorized: 1, simulatedReplies: 1, matchedReceipts: 0 });
});

it("keeps the last-check gap visible after Stop and records only late usage", async () => {
  const { claim, store, observe, stop, row, evidence } = await open();
  const job = claim();
  const answer = hash("late");
  expect((await reserveTurn(store, job)).fresh()).toBe(true);
  expect(await stop(job.requestId)).toBe(true);
  expect(await evidence()).toMatchObject({ mayStillSend: true, authorized: 1, simulatedReplies: 0 });
  expect(await observe(job, answer)).toBe(false);
  expect(await store.finish({ ...job, answer, usageMicros: 42 })).toBe(false);
  const saved = await row();
  expect(saved.state).toBe("stopped");
  expect(saved.turns[0]).toMatchObject({ answer: null, usageMicros: 42 });
  expect(saved.turns[0].observed).toBeUndefined();
  expect(await store.start(claim(1))).toBe(false);
});

it("the local controller rejects changes between approval and prompt assembly", async () => {
  const { card, grant, bind } = await open();
  for (const edit of [
    { ...card, brief: { ...card.brief, context: "Include project history." } },
    { ...card, tasks: ["Another task", ...card.tasks] },
    { ...card, participants: [...card.participants].reverse() },
    { ...card, expires: card.expires + 1 },
  ]) expect(() => bind(edit, grant)).toThrow("Approval mismatch");
  expect(() => bind(card, { ...grant, seats: [...grant.seats].reverse() })).toThrow("Approval mismatch");
});

it("halts on conflicting observer data or paid usage in a free simulation", async () => {
  for (const conflict of ["observation", "amount"]) {
    const { claim, store, observe, status } = await open();
    const job = claim();
    const answer = hash("simulated reply");
    expect(await store.start(job)).toBeTruthy();
    expect(await observe(job, answer)).toBe(true);
    expect(await observe(job, answer)).toBe(true);
    if (conflict === "observation") expect(await observe(job, hash("changed reply"))).toBe(false);
    expect(await store.finish({ ...job, answer, usageMicros: conflict === "amount" ? 1 : 0 })).toBe(false);
    expect(await status()).toMatchObject({ state: "uncertain", answered: 0 });
  }
});

it("a control record with a shifted deadline loses permission before dispatch", async () => {
  const { claim, store, row, db, status } = await open();
  const job = claim();
  expect(await store.start(job)).toBeTruthy();
  const saved = await row();
  await db.run(({ db }) => db.patch(saved._id, { expires: saved.expires + 1_000 }));
  expect(await store.canSend(job)).toBe(false);
  expect(await status()).toMatchObject({ state: "uncertain" });
});

it("a lost acknowledgement after a committed reply withholds the next prompt", async () => {
  const { card, grant, store, bind, observe, status } = await open();
  const c = bind(card, grant);
  const { endpoint, ticket } = await c.take(0, 1);
  const response = proposals[0];
  expect(await observe({ endpoint, round: 1 }, hash([card.version, ticket, response]))).toBe(true);
  const finish = store.finish;
  store.finish = async args => {
    await finish(args);
    throw new Error("Unconfirmed receipt");
  };
  expect(await c.reply(ticket, response)).toBe(false);
  expect(await c.take(1, 1)).toBeNull();
  expect(await c.report()).toBeNull();
  expect(await status()).toMatchObject({ state: "uncertain", started: 1, answered: 1 });
});

it("does not release even a first prompt after the owner withdraws approval", async () => {
  const { card, grant, bind, revoke } = await open();
  const c = bind(card, grant);
  expect(await revoke(card.requestId)).toBe(true);
  expect(await c.take(0, 1)).toBeNull();
  expect(await c.report()).toBeNull();
});
