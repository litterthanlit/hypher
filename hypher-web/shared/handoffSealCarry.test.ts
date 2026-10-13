import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildSealProposal, CLI_UPDATE_COMMAND, readOnlyHandoffMessage } from "./handoffSeal";
import { parseHandoffProposalLenient, type HandoffProposalRead } from "./structuredHandoff";

/** M2 slice 1: a save carries what it was handed, unchanged. The fixture is the one the CLI tests use. */
const FUTURE = JSON.parse(
  readFileSync(join(process.cwd(), "../packages/hypher-cli/test/fixtures/future-handoff.json"), "utf8")
) as Record<string, any>;

const repo = { repository: "acme/widgets", branch: "main", commit: "abc", dirty: false };
const TREE = "c".repeat(40);

/** What a strict writer can save over: eight decisions and a goal within the cap. */
function base(overrides: Record<string, unknown> = {}): HandoffProposalRead {
  const read = parseHandoffProposalLenient({ ...FUTURE, goal: "Ship guest checkout", decisions: FUTURE.decisions.slice(0, 8), ...overrides });
  if (!read.ok) throw new Error(read.error);
  return read.value;
}

function seal(prior: HandoffProposalRead | null, input: Parameters<typeof buildSealProposal>[0]["seal"]) {
  const built = buildSealProposal({ prior, repo, sessionRef: "claude-code session 3", tree: TREE, now: 1_760_000_100_000, seal: input });
  if (!built.ok) throw new Error(built.error);
  return built.proposal as Record<string, any>;
}

describe("buildSealProposal carries what it was handed", () => {
  it("re-attaches an unknown top-level field byte for byte, whatever else the save changes", () => {
    const same = seal(base(), { nextAction: "Polish" });
    expect(JSON.stringify(same.ledger)).toBe(JSON.stringify(FUTURE.ledger));
    const moved = seal(base(), { goal: "Add a CHANGELOG", nextAction: "Review commits" });
    expect(JSON.stringify(moved.ledger)).toBe(JSON.stringify(FUTURE.ledger));
  });

  it("keeps an unknown field on a decision, a source, and an evidence item for as long as the item is carried", () => {
    const next = seal(base(), { nextAction: "Polish", evidence: [{ command: "npm run build", exitCode: 0 }] });
    expect(next.decisions.map((item: any) => item.ledgerId)).toEqual(["d-1", "d-2", "d-3", "d-4", "d-5", "d-6", "d-7", "d-8"]);
    expect(JSON.stringify(next.decisions[1].disputes)).toBe(JSON.stringify(FUTURE.decisions[1].disputes));
    expect(next.sources.map((item: any) => item.origin)).toEqual(["agent", "agent", undefined]);
    // Newest first: this save's check, then the two carried ones with their fields.
    expect(next.evidence.map((item: any) => [item.command, item.durationMs])).toEqual([["npm run build", undefined], ["npm test", 4210], ["npm run lint", 960]]);
  });

  it("lets a field leave with its item when the item is replaced, dropped, or superseded, and invents none for a new one", () => {
    const next = seal(base(), {
      nextAction: "Polish",
      decisions: [{ decision: "Guests may save a cart", why: "Pilot feedback", replaces: "D1" }],
      evidence: [{ command: "npm test", exitCode: 0 }],
    });
    expect(next.decisions.map((item: any) => item.decision)).toEqual([
      ...FUTURE.decisions.slice(1, 8).map((item: any) => item.decision),
      "Guests may save a cart",
    ]);
    expect(next.decisions.map((item: any) => item.ledgerId)).toEqual(["d-2", "d-3", "d-4", "d-5", "d-6", "d-7", "d-8", undefined]);
    expect(JSON.stringify(next)).not.toContain('"d-1"');
    const added = next.decisions[7];
    expect(Object.keys(added).sort()).toEqual(["decision", "reason", "sourceRefs", "supersedes"]);
    // The re-reported check replaces the old entry, so its durationMs goes; the other keeps its own.
    expect(next.evidence.map((item: any) => [item.command, item.durationMs])).toEqual([["npm test", undefined], ["npm run lint", 960]]);
    // A new goal drops the evidence with the fields that belonged to it.
    const moved = seal(base(), { goal: "Add a CHANGELOG", nextAction: "Review commits" });
    expect("evidence" in moved).toBe(false);
    expect(JSON.stringify(moved)).not.toContain("durationMs");
    expect(JSON.stringify(moved.ledger)).toBe(JSON.stringify(FUTURE.ledger));
  });

  it("drops the sources it has to drop, with their fields, and keeps the rest", () => {
    const crowded = base({
      sources: Array.from({ length: 8 }, (_, index) => ({ ref: `old ${index}`, kind: "agent_report", origin: `o${index}` })),
      decisions: [{ decision: "One", reason: "Because", sourceRefs: ["old 7"] }],
    });
    const next = seal(crowded, { nextAction: "n" });
    expect(next.sources).toHaveLength(8);
    expect(next.sources.map((item: any) => item.ref)).toEqual(["old 1", "old 2", "old 3", "old 4", "old 5", "old 6", "old 7", "claude-code session 3"]);
    expect(next.sources.map((item: any) => item.origin)).toEqual(["o1", "o2", "o3", "o4", "o5", "o6", "o7", undefined]);
  });

  it("does not carry the unknown fields inside repo: repo is this save's own", () => {
    const next = seal(base(), { nextAction: "Polish" });
    expect(next.repo).toEqual(repo);
    expect("remoteUrl" in next.repo).toBe(false);
  });

  it("builds the known fields only from the seal input and the prior, so extra input is never sent", () => {
    const sloppy = { nextAction: "Polish", ledger: { revision: 99 }, decisions: [{ decision: "New", why: "Because", ledgerId: "d-99" }] };
    const next = seal(null, { ...sloppy, goal: "First goal" } as never);
    expect(Object.keys(next).sort()).toEqual(["blockers", "completed", "constraints", "decisions", "goal", "nextAction", "repo", "schemaVersion", "sources", "unverified"]);
    expect(Object.keys(next.decisions[0]).sort()).toEqual(["decision", "reason", "sourceRefs"]);
  });

  it("leaves the strict write checks where they were: caps on what it builds, and a prior it cannot save over", () => {
    // Nine decisions or a long goal are readable but not saveable: caps are write rules.
    const nine = parseHandoffProposalLenient(FUTURE);
    if (!nine.ok) throw new Error(nine.error);
    expect(buildSealProposal({ prior: nine.value, repo, sessionRef: "s", seal: { nextAction: "n" } }))
      .toMatchObject({ ok: false, error: expect.stringContaining("A handoff keeps at most 8 decisions; this one would have 9") });
    expect(buildSealProposal({ prior: base({ goal: FUTURE.goal }), repo, sessionRef: "s", seal: { nextAction: "n" } }))
      .toEqual({ ok: false, error: "goal is too long" });
    // A typo in the seal input is refused, not guessed at.
    expect(buildSealProposal({ prior: base(), repo, sessionRef: "s", seal: { nextActoin: "typo" } as never }))
      .toMatchObject({ ok: false, error: expect.stringContaining("The next action is required") });
    expect(buildSealProposal({ prior: base(), repo, sessionRef: "s", seal: { nextAction: "n", decisions: [{ decision: "New", becuase: "typo" }] } as never }))
      .toMatchObject({ ok: false, error: expect.stringContaining("Say why for") });
    // A secret in a carried-forward field the strict parser knows is still refused.
    const token = `ghp_${"Zk4".repeat(12)}`;
    expect(buildSealProposal({ prior: base({ constraints: [`use ${token}`] }), repo, sessionRef: "s", seal: { nextAction: "n" } }))
      .toMatchObject({ ok: false, error: expect.stringContaining("looks like") });
  });

  it("refuses a save on top of a handoff newer than version 1, with the command that updates", () => {
    const newer = base({ schemaVersion: 2 });
    const result = buildSealProposal({ prior: newer, repo, sessionRef: "s", seal: { nextAction: "n", goal: "g", decisions: [{ decision: "d", why: "w" }] } });
    expect(result).toEqual({ ok: false, error: readOnlyHandoffMessage(2) });
    expect(readOnlyHandoffMessage(2)).toContain("npx @litterthanlit/hypher-cli@latest init");
    expect(CLI_UPDATE_COMMAND).toBe("npx @litterthanlit/hypher-cli@latest init");
    expect(readOnlyHandoffMessage(2).split("\n")).toHaveLength(1);
  });
});
