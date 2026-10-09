import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { worktreeTreeHash } from "../../../packages/hypher-git/index.mjs";
import { HANDOFF_PROPOSAL_JSON_SCHEMA, parseHandoffProposal } from "../../shared/structuredHandoff";
import { HANDOFF_TREE_FINGERPRINT_COMMAND, HYPHER_MCP_INSTRUCTIONS, getHypherMcpToolDescriptors } from "./mcpTools";

const dirs: string[] = [];
function git(cwd: string, args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("any-repository handoff fingerprint", () => {
  it("matches worktreeTreeHash on a dirty tree and stages nothing", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "hypher-fp-"));
    dirs.push(dir);
    git(dir, ["init", "-q"]);
    git(dir, ["config", "user.email", "t@example.com"]);
    git(dir, ["config", "user.name", "t"]);
    writeFileSync(path.join(dir, "a.txt"), "one\n");
    git(dir, ["add", "a.txt"]);
    git(dir, ["commit", "-qm", "init"]);
    writeFileSync(path.join(dir, "a.txt"), "two\n");
    writeFileSync(path.join(dir, "new.txt"), "untracked\n");
    const before = git(dir, ["status", "--porcelain"]);

    const fromCommand = execFileSync("sh", ["-c", HANDOFF_TREE_FINGERPRINT_COMMAND], { cwd: dir, encoding: "utf8" }).trim();

    expect(fromCommand).toMatch(/^[0-9a-f]{40}$/);
    expect(fromCommand).toBe(worktreeTreeHash(dir));
    expect(git(dir, ["status", "--porcelain"])).toBe(before);
  });

  it("tells agents how to collect currentRepo without a helper script", () => {
    const prepare = getHypherMcpToolDescriptors().find((tool) => tool.name === "prepare_handoff");
    const currentRepo = (prepare?.inputSchema.properties as Record<string, { description?: string }>).currentRepo;
    expect(currentRepo?.description).toContain("git remote get-url origin");
    expect(currentRepo?.description).toContain(HANDOFF_TREE_FINGERPRINT_COMMAND);
  });

  it("publishes the same minimums the save validator enforces", () => {
    const base = {
      schemaVersion: 1, goal: "Ship sign-in", constraints: [], completed: [], unverified: [], blockers: [],
      nextAction: "Record the switch", repo: { repository: "o/r", branch: "main", commit: "abc", dirty: false },
    };
    const decisions = [{ decision: "Use OAuth", reason: "No key to copy" }];
    const sources = [{ ref: "Hypher handoff revision 3" }];
    expect(parseHandoffProposal({ ...base, decisions: [], sources }).ok).toBe(false);
    expect(parseHandoffProposal({ ...base, decisions, sources: [] }).ok).toBe(false);
    expect(parseHandoffProposal({ ...base, decisions, sources }).ok).toBe(true);
    expect(HANDOFF_PROPOSAL_JSON_SCHEMA.properties.decisions.minItems).toBe(1);
    expect(HANDOFF_PROPOSAL_JSON_SCHEMA.properties.sources.minItems).toBe(1);
    expect(HYPHER_MCP_INSTRUCTIONS).toContain("decisions and sources each need at least one entry");
  });

  it("publishes optional evidence in post_agent_event's proposal schema, with the validator's limits", () => {
    const post = getHypherMcpToolDescriptors().find((tool) => tool.name === "post_agent_event");
    const proposal = (post?.inputSchema.properties as Record<string, { properties: Record<string, any>; required: string[] }>).proposal;
    expect(proposal.required).not.toContain("evidence");
    const evidence = proposal.properties.evidence;
    expect(evidence.maxItems).toBe(8);
    expect(evidence.items.additionalProperties).toBe(false);
    expect(evidence.items.required).toEqual(["command", "exitCode", "tree", "capturedBy", "capturedAt"]);
    expect(evidence.items.properties.exitCode).toMatchObject({ type: "integer", minimum: 0, maximum: 255 });
    expect(evidence.items.properties.command.maxLength).toBe(300);
    expect(new RegExp(evidence.items.properties.tree.pattern).test("a".repeat(40))).toBe(true);
    expect(new RegExp(evidence.items.properties.tree.pattern).test("a".repeat(64))).toBe(true);
    expect(new RegExp(evidence.items.properties.tree.pattern).test("A".repeat(40))).toBe(false);
    expect(HYPHER_MCP_INSTRUCTIONS).toContain("evidence is optional: only checks you actually ran");
    expect(HYPHER_MCP_INSTRUCTIONS).toContain("Hypher does not run the command");
  });
});
