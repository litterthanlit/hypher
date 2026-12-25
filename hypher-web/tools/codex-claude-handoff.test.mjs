import { describe, expect, it, onTestFinished } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseHandoffProposal, compareRepoSnapshot } from "../shared/structuredHandoff.ts";
import {
  commandOnPath,
  PROJECT_ID_FILL,
  promptText,
  repoMetadata,
  resumeCall,
  roundTrip,
  saveCall,
  statusReport,
} from "./codex-claude-handoff.mjs";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webRoot, "..");

const sampleRepo = {
  repository: "litterthanlit/hypher",
  branch: "cursor/codex-claude-adapter-spike-d851",
  commit: "abc123def456",
  dirty: true,
  worktreePath: "/tmp/hypher",
};

function fillValue(value) {
  if (typeof value === "string" && value.startsWith("FILL:")) {
    return `Recorded ${value.slice("FILL:".length).trim()}`;
  }
  if (Array.isArray(value)) return value.map(fillValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fillValue(item)]));
  }
  return value;
}

function tempRepo() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hypher-fp-test-"));
  const run = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  run("init", "-q");
  run("config", "user.email", "test@example.com");
  run("config", "user.name", "Test");
  run("config", "commit.gpgsign", "false");
  run("remote", "add", "origin", "git@github.com:acme/widgets.git");
  writeFileSync(path.join(dir, "a.txt"), "one\n");
  writeFileSync(path.join(dir, ".gitignore"), "ignored.log\n");
  run("add", "-A");
  run("commit", "-q", "-m", "init");
  return { dir, run };
}

describe("codex-claude handoff helper", () => {
  it("never reports that the CLIs ran", () => {
    const report = statusReport();
    expect(report.ranAgents).toBe(false);
    expect(report.transfersCode).toBe(false);
    expect(report.checksOut).toBe(false);
    expect(report.note).toMatch(/does not launch/);
    expect(promptText(report)).toMatch(/ranAgents: false/);
    expect(promptText(report)).toMatch(/Do not checkout/);
    if (!commandOnPath("codex")) expect(report.codexOnPath).toBe(false);
    if (!commandOnPath("claude")) expect(report.claudeOnPath).toBe(false);
  });

  it("prints status JSON from the CLI without starting an agent", () => {
    const stdout = execFileSync("node", ["tools/codex-claude-handoff.mjs", "status"], {
      cwd: webRoot,
      encoding: "utf8",
    });
    const report = JSON.parse(stdout);
    expect(report.ranAgents).toBe(false);
    expect(report).not.toHaveProperty("switched");
  });

  it("builds a save payload whose repo snapshot is metadata only", () => {
    const call = saveCall({
      source: "codex",
      expectedBaseRevision: 0,
      repo: sampleRepo,
      idempotencyKey: "codex-test-key",
    });
    expect(call.ranAgents).toBe(false);
    expect(call.transfersCode).toBe(false);
    expect(call.checksOut).toBe(false);
    expect(call.arguments.kind).toBe("handoff");
    expect(call.arguments.source).toBe("codex");
    expect(call.arguments.proposal.repo).toEqual(sampleRepo);
    expect(call.arguments.proposal).not.toHaveProperty("files");
    expect(call.arguments.proposal).not.toHaveProperty("patch");
    expect(call.arguments.proposal).not.toHaveProperty("diff");
    const filled = fillValue(call.arguments.proposal);
    expect(parseHandoffProposal(filled).ok).toBe(true);
    expect(parseHandoffProposal({ ...filled, files: "secret" }).ok).toBe(false);
    expect(call.arguments.repo).toBe(sampleRepo.repository);
    expect(() => saveCall({ source: "codex", expectedBaseRevision: 0,
      repo: { ...sampleRepo, repository: undefined } })).toThrow(/owner\/repo/);
    expect(() => saveCall({ source: "codex", expectedBaseRevision: 0,
      repo: { ...sampleRepo, repository: "not a repo" } })).toThrow(/owner\/repo/);
  });

  it("works for any owner/repo from git remote, not only this repository", () => {
    const other = { ...sampleRepo, repository: "acme/widgets", dirtyFingerprint: "tree:abc" };
    const call = saveCall({ source: "claude-code", expectedBaseRevision: 0, repo: other, idempotencyKey: "k" });
    expect(call.arguments.repo).toBe("acme/widgets");
    expect(call.arguments.proposal.repo).toEqual(other);
    expect(resumeCall({ destination: "codex", repo: other }).arguments.currentRepo).toEqual(other);
    expect(PROJECT_ID_FILL).not.toMatch(/litterthanlit/);
    expect(JSON.stringify(roundTrip(other))).not.toMatch(/litterthanlit/);
  });

  it("prints a sourced reported change and an optional approved change", () => {
    const reported = saveCall({ source: "claude-code", expectedBaseRevision: 1,
      repo: sampleRepo, supersedes: "Use the queue" });
    expect(reported.arguments.proposal.decisions[0]).toMatchObject({ status: "reported",
      supersedes: "Use the queue", sourceRefs: ["decision-source"] });
    expect(parseHandoffProposal(fillValue(reported.arguments.proposal)).ok).toBe(true);
    const approved = saveCall({ source: "claude-code", expectedBaseRevision: 1,
      repo: sampleRepo, supersedes: "Use the queue", decisionCaptureId: "capture-1" });
    expect(approved.arguments.proposal.decisions[0]).toMatchObject({ status: "approved", supersedes: "Use the queue" });
    expect(approved.arguments.proposal.sources[0]).toMatchObject({ kind: "capture", sourceId: "capture-1" });
  });

  it("resume carries destination repo metadata and warns when dirty state differs", () => {
    const call = resumeCall({ destination: "claude-code", repo: sampleRepo });
    expect(call.tool).toBe("prepare_handoff");
    expect(call.arguments.destination).toBe("claude-code");
    expect(call.arguments.currentRepo).toEqual(sampleRepo);
    expect(call.arguments.projectId).toBe(call.arguments.destinationProjectId);
    expect(call.checksOut).toBe(false);
    expect(call.afterResult).toMatch(/Stop on a named repository/);
    const comparison = compareRepoSnapshot(sampleRepo, { ...sampleRepo, dirty: false });
    expect(comparison.match).toBe(false);
    expect(comparison.warning).toMatch(/dirty/);
    expect(comparison.warning).toMatch(/did not transfer code/);
  });

  it("prints the four-step round trip without launching agents", () => {
    const trip = roundTrip(sampleRepo, {
      codexSaveKey: "codex-one",
      claudeSaveKey: "claude-code-two",
    });
    expect(trip.ranAgents).toBe(false);
    expect(trip.steps.map((step) => `${step.agent}:${step.action}`)).toEqual([
      "codex:save",
      "claude-code:resume",
      "claude-code:save",
      "codex:resume",
    ]);
    expect(trip.steps[0].call.arguments.expectedBaseRevision).toBe(0);
    expect(trip.steps[2].call.arguments.expectedBaseRevision).toMatch(/FILL:/);
    expect(trip.steps[2].call.arguments.idempotencyKey).not.toBe(trip.steps[0].call.arguments.idempotencyKey);
    expect(trip.steps[2].note).toMatch(/changed decision/);
    expect(trip.steps[2].call.arguments.proposal.decisions[0].supersedes).toMatch(/FILL:/);
    expect(trip.steps[2].note).toMatch(/unverified/);
    expect(JSON.stringify(trip)).not.toMatch(/git checkout/);

    // A checkout without a GitHub remote cannot print repository metadata, so use one that has it.
    const { dir } = tempRepo();
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const stdout = execFileSync("node", [path.join(webRoot, "tools/codex-claude-handoff.mjs"), "round-trip"], {
      cwd: dir,
      encoding: "utf8",
    });
    const printed = JSON.parse(stdout);
    expect(printed.ranAgents).toBe(false);
    expect(printed.steps).toHaveLength(4);
    expect(printed.repo.branch).toBeTruthy();
    expect(printed.repo.commit).toMatch(/^[0-9a-f]{7,}$/);
    expect(typeof printed.repo.dirty).toBe("boolean");
  });

  it("rejects a save that does not name the agent", () => {
    expect(() => execFileSync("node", ["tools/codex-claude-handoff.mjs", "save"], {
      cwd: webRoot,
      encoding: "utf8",
      stdio: "pipe",
    })).toThrow();
  });
});

describe("dirty working-tree fingerprint", () => {
  it("fills a deterministic tree hash that tracks edits and untracked files but not ignored ones", () => {
    const { dir, run } = tempRepo();
    try {
      const clean = repoMetadata(dir);
      expect(clean).toMatchObject({ repository: "acme/widgets", dirty: false });
      expect(clean).not.toHaveProperty("dirtyFingerprint");

      writeFileSync(path.join(dir, "a.txt"), "two\n");
      const first = repoMetadata(dir);
      expect(first.dirty).toBe(true);
      expect(first.dirtyFingerprint).toMatch(/^tree:[0-9a-f]{40,64}$/);
      expect(repoMetadata(dir).dirtyFingerprint).toBe(first.dirtyFingerprint);
      expect(() => run("diff", "--cached", "--quiet")).not.toThrow();

      writeFileSync(path.join(dir, "ignored.log"), "noise\n");
      expect(repoMetadata(dir).dirtyFingerprint).toBe(first.dirtyFingerprint);

      writeFileSync(path.join(dir, "new.txt"), "untracked\n");
      const withUntracked = repoMetadata(dir);
      expect(withUntracked.dirtyFingerprint).not.toBe(first.dirtyFingerprint);

      writeFileSync(path.join(dir, "a.txt"), "three\n");
      expect(repoMetadata(dir).dirtyFingerprint).not.toBe(withUntracked.dirtyFingerprint);

      expect(() => run("diff", "--cached", "--quiet")).not.toThrow();
      expect(run("status", "--porcelain")).toContain("?? new.txt");
      const snapshot = resumeCall({ destination: "codex", repo: repoMetadata(dir) }).arguments.currentRepo;
      expect(snapshot.dirtyFingerprint).toMatch(/^tree:/);
      expect(parseHandoffProposal(fillValue(saveCall({ source: "codex", expectedBaseRevision: 0,
        repo: repoMetadata(dir), idempotencyKey: "k" }).arguments.proposal)).ok).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("project-local adapter samples", () => {
  it("points Claude at Hypher MCP without a key and omits repo .codex/config.toml to avoid Codex merge conflicts", () => {
    const claude = JSON.parse(readFileSync(path.join(repoRoot, ".mcp.json"), "utf8"));
    expect(claude.mcpServers.hypher.url).toBe("https://www.hypher.app/api/mcp");
    // Sign-in (OAuth) only. A key header here would replace the user's sign-in inside this repo.
    expect(claude.mcpServers.hypher.headers).toBeUndefined();
    // Codex merges repo .codex/config.toml into ~/.codex/config.toml, so a repo url entry breaks
    // `hypher init` stdio bridge users (`url is not supported for stdio in mcp_servers.hypher`).
    expect(existsSync(path.join(repoRoot, ".codex/config.toml"))).toBe(false);
    expect(JSON.stringify(claude)).not.toMatch(/hyp_[A-Za-z0-9]/);
  });

  it("skills and commands call MCP and refuse checkout", () => {
    const files = [
      ".claude/commands/hypher-save.md",
      ".claude/commands/hypher-resume.md",
      ".agents/skills/hypher-save/SKILL.md",
      ".agents/skills/hypher-resume/SKILL.md",
    ].map((file) => readFileSync(path.join(repoRoot, file), "utf8"));
    const combined = files.join("\n");
    expect(combined).toMatch(/post_agent_event/);
    expect(combined).toMatch(/prepare_handoff/);
    expect(combined).toMatch(/currentRepo/);
    expect(combined).toMatch(/Do not checkout/);
    expect(combined).not.toMatch(/git checkout/);
  });

  it("keeps the Claude hook stub from posting a handoff", () => {
    const stub = JSON.parse(readFileSync(path.join(repoRoot, ".claude/settings.hooks.stub.json"), "utf8"));
    const command = stub.hooks.SessionStart[0].hooks[0].command;
    expect(command).toMatch(/codex-claude-handoff\.mjs/);
    expect(command).toMatch(/prompt/);
    expect(command).not.toMatch(/post_agent_event/);
    expect(command).not.toMatch(/curl /);
  });
});
