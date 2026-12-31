/**
 * Section F row 13, slice 5: the Builder Brief and the MCP text of a project whose ledger mode is not
 * `on` are as they were. One sequence of v1 saves and resumes runs in a project with no ledger row, one
 * set to `off`, and one set to `shadow`. For each, the Brief (`get_project_context`), the other read
 * tools, the text of `prepare_handoff` (resume and read), the text of every save and acknowledgement, and
 * the structured results are compared with `shared/fixtures/mcp-text-modes.golden.json`, which was
 * recorded from the code of slice 4b, before slice 5 changed anything.
 *
 * This is the text side of `convex/ledgerModeParity.test.ts`, which holds the stored rows and the
 * Convex answers. A change to a word a project outside mode `on` reads shows up here as a difference.
 *
 * To record the file again (only after deciding on purpose that those words should change):
 * `UPDATE_GOLDEN=1 npx vitest run src/lib/ledgerBriefParity.test.ts` from hypher-web.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMcpContextForUser } from "../../convex/lib/mcpContext";
import { repoAt, proposal, world, type World } from "../../shared/ledgerWorld";
import {
  buildMcpToolResult,
  formatAgentEventWriteResult,
  formatHandoffAcknowledgeResult,
  formatHandoffResumeResult,
  type HypherMcpContext,
} from "./mcpTools";

const GOLDEN = join(process.cwd(), "shared/fixtures/mcp-text-modes.golden.json");
const TREE = "a".repeat(40);

type Answer = [label: string, value: unknown];

async function context(w: World): Promise<HypherMcpContext> {
  const data = await w.fake.run(async (ctx) => await buildMcpContextForUser(ctx, "u1", String(w.projectId)), {}) as {
    projects: any[];
    projectContext: any;
  };
  return { projects: data.projects, projectContexts: { [String(w.projectId)]: data.projectContext } };
}

/** The words every read tool says about the project now. */
async function reads(w: World, label: string, out: Answer[]) {
  const mcp = await context(w);
  const projectId = String(w.projectId);
  const currentRepo = repoAt("main", "abc123");
  for (const [tool, args] of [
    ["get_project_context", { projectId }],
    ["get_current_state", { projectId }],
    ["get_next_move", { projectId }],
    ["prepare_handoff", { projectId }],
    ["prepare_handoff", { projectId, currentRepo }],
    ["prepare_handoff", { projectId, currentRepo: repoAt("feature/x", "def456") }],
    ["list_projects", {}],
  ] as const) {
    out.push([`${label}: ${tool} ${JSON.stringify(args).slice(0, 60)}`, buildMcpToolResult(tool, args as Record<string, unknown>, mcp)]);
  }
}

async function sequence(w: World): Promise<Answer[]> {
  const pinned = await w.fake.seed("objects", { userId: "u1", kind: "note", createdAt: 1, modifiedAt: 1, projectId: w.projectId, pinnedAsDecision: true });
  const out: Answer[] = [];
  const resume = async (label: string, run: ReturnType<World["resume"]>) => {
    const answer = await run;
    out.push([`${label}: wire`, answer], [`${label}: text`, formatHandoffResumeResult(answer as any)]);
    return answer as Record<string, any>;
  };
  const save = async (label: string, run: ReturnType<World["save"]>) => {
    const answer = await run;
    out.push([label, formatAgentEventWriteResult(answer as any)]);
    return answer as Record<string, any>;
  };

  await resume("resume with nothing saved", w.resume({ destination: "codex", now: 2000 }));
  await reads(w, "nothing saved", out);

  const first = proposal({
    constraints: ["No new payment provider"],
    evidence: [{ command: "npm test", exitCode: 1, tree: TREE, capturedBy: "agent", capturedAt: 90 }],
  });
  await save("save 1", w.save(first, { base: 0, key: "k-1", now: 2001 }));
  const read = await resume("resume, claude-code", w.resume({ destination: "claude-code", now: 2004 }));
  out.push(["acknowledge", formatHandoffAcknowledgeResult(await w.acknowledge(read.receiptId, 1) as any)]);
  await reads(w, "after save 1", out);

  const second = proposal({
    constraints: ["No new payment provider", "Keep the CLI offline"],
    decisions: [
      { decision: "Require accounts", reason: "Claude changed the plan", status: "reported", sourceRefs: ["claude-session"], supersedes: "Keep guest checkout" },
      { decision: "Ship behind a flag", reason: "The owner approved it", status: "approved", sourceRefs: ["owner-note"] },
    ],
    completed: ["Cart totals"],
    unverified: ["Account flow remains unimplemented"],
    nextAction: "Build the account flow",
    sources: [{ ref: "claude-session", kind: "agent_report" }, { ref: "owner-note", kind: "capture", sourceId: pinned }],
  });
  // A new approval needs the pinned words. The recording was made with a blank capture, so it is blank again for the reads.
  w.fake.edit(pinned, { content: "Ship behind a flag" });
  await save("save 2: a supersession and an approval", w.save(second, { source: "claude-code", base: 1, key: "k-2", now: 2005 }));
  w.fake.edit(pinned, { content: undefined });
  await save("a stale save by codex", w.save({ ...second, nextAction: "Codex move" }, { base: 1, key: "k-3", now: 2006 }));
  await resume("resume, codex", w.resume({ destination: "codex", now: 2009 }));
  await reads(w, "after save 2", out);

  const onBranch = proposal({
    ...second,
    goal: "Ship the account flow",
    nextAction: "Review the flag",
    repo: repoAt("feature/x", "def456"),
    evidence: [{ command: "npm run lint", exitCode: 0, tree: TREE, capturedBy: "agent", capturedAt: 120 }],
  });
  await save("a save from another branch", w.save(onBranch, { base: 2, key: "k-4", now: 2019 }));
  await resume("a failed delivery report", w.resume({ destination: "claude-code", result: "failed", reason: "Could not read it", now: 2020 }));
  await resume("a resume from another branch", w.resume({ destination: "codex", currentRepo: repoAt("feature/x", "def456"), now: 2021 }));
  await reads(w, "after the other branch", out);
  return out;
}

/** Ids by the order they first appear, so two worlds that wrote the same documents compare equal. */
function normalize(value: unknown): unknown {
  const seen = new Map<string, string>();
  const perTable = new Map<string, number>();
  const rename = (id: string) => {
    let name = seen.get(id);
    if (!name) {
      const table = id.slice(0, id.indexOf(":"));
      const next = (perTable.get(table) ?? 0) + 1;
      perTable.set(table, next);
      name = `${table}#${next}`;
      seen.set(id, name);
    }
    return name;
  };
  const walk = (item: unknown): unknown => {
    if (typeof item === "string") return item.replace(/\b[a-zA-Z]+:\d+\b/g, rename);
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === "object") {
      return Object.fromEntries(Object.entries(item as Record<string, unknown>).filter(([, entry]) => entry !== undefined).map(([key, entry]) => [key, walk(entry)]));
    }
    return item;
  };
  return walk(value);
}

async function record(setup: "none" | "off" | "shadow") {
  const w = await world();
  if (setup !== "none") await w.setMode(setup);
  const answers = await sequence(w);
  await w.drain();
  // The shadow follow-up runs after the saves; the Brief is read once more when it has.
  const after: Answer[] = [];
  await reads(w, "after the follow-up", after);
  return { answers, after };
}

beforeEach(() => {
  vi.useFakeTimers({ now: 5_000_000, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the Brief and the MCP text outside mode on are as they were (section F row 13)", () => {
  it("a project with no ledger row, one set to off, and one set to shadow read the same words", async () => {
    const none = await record("none");
    const off = await record("off");
    const shadow = await record("shadow");
    expect(none.answers.length).toBeGreaterThan(40);
    expect(normalize(off)).toEqual(normalize(none));
    expect(normalize(shadow)).toEqual(normalize(none));
  });

  it("reads exactly what the recording of slice 4b does, in a project with no row and in shadow", async () => {
    const recorded = { none: normalize(await record("none")), shadow: normalize(await record("shadow")) };
    if (process.env.UPDATE_GOLDEN) {
      writeFileSync(GOLDEN, `${JSON.stringify(recorded, null, 1)}\n`);
      return;
    }
    const golden = JSON.parse(readFileSync(GOLDEN, "utf8"));
    // M3b (Plan 013): every handoff without recorded checks now states "Evidence: none recorded (nothing was run at this tree)."
    // Strip only that exact line right after "Blockers:" so the slice 4b golden stays untouched and any other drift still fails.
    const emptyEvidence = /(\nBlockers: [^\n]+)\nEvidence: none recorded \(nothing was run at this tree\)\.(?=\nSources: )/g;
    const stripEmptyEvidence = (value: unknown): { cleaned: unknown; count: number } => {
      let count = 0;
      const walk = (item: unknown): unknown => {
        if (typeof item === "string") {
          return item.replace(emptyEvidence, (_match, blockers) => {
            count += 1;
            return blockers;
          });
        }
        if (Array.isArray(item)) return item.map(walk);
        if (item && typeof item === "object") {
          return Object.fromEntries(Object.entries(item as Record<string, unknown>).map(([k, v]) => [k, walk(v)]));
        }
        return item;
      };
      return { cleaned: walk(value), count };
    };
    const noneStripped = stripEmptyEvidence(recorded.none);
    const shadowStripped = stripEmptyEvidence(recorded.shadow);
    expect(noneStripped.count).toBeGreaterThan(0);
    expect(shadowStripped.count).toBe(noneStripped.count);
    expect(noneStripped.cleaned).toEqual(golden.none);
    expect(shadowStripped.cleaned).toEqual(golden.shadow);
  });
});
