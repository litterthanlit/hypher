import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { worktreeTreeHash } from "../../../packages/hypher-git/index.mjs";
import { HANDOFF_TREE_FINGERPRINT_COMMAND, getHypherMcpToolDescriptors } from "./mcpTools";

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
});
