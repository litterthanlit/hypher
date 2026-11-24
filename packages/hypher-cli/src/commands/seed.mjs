/**
 * `hypher seed [--dry-run] [--yes] [--json]`: opt-in cold-start seeding of concise,
 * secret-scanned rules from `CLAUDE.md`, `AGENTS.md`, and `.cursor/rules` into the
 * linked project's constraints. Never runs silently without builder confirmation or `--yes`.
 */
import { createInterface } from "node:readline";
import { createClient, HypherRejected, HypherUnavailable } from "../api.mjs";
import { linkFor } from "../config.mjs";
import { inCodexSandbox, SANDBOX_LINE } from "../env.mjs";
import { discoverRepoRules } from "../seedRules.mjs";
import { updateWorktreeState } from "../state.mjs";
import { canPromptTouchId, unlockHumanToken } from "../touchId.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";

async function confirmPrompt(io, promptText) {
  io.stdout.write(promptText);
  const rl = createInterface({ input: io.stdin, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      return /^y(es)?$/i.test(String(line ?? "").trim());
    }
    return false;
  } finally {
    rl.close();
  }
}

export async function seedDiscoveredRules({ env, cwd, io, rules, yes = false, json = false }) {
  const identity = repoIdentity(cwd);
  const link = identity.repository ? linkFor(identity.repository, env) : null;
  if (!link?.projectId && !identity.repository) {
    return { ok: false, code: 1, message: "Not in a git repository linked to Hypher. Run `hypher link` inside your repository." };
  }
  const client = createClient({ env });
  if (!client.apiKey) {
    return { ok: false, code: 1, message: inCodexSandbox(env) ? SANDBOX_LINE : "This computer is not connected. Run `hypher init`." };
  }

  if (!yes) {
    if (!io.isTTY) {
      return { ok: false, code: 2, message: "hypher seed: pass --yes to confirm seeding in a non-interactive shell, or --dry-run to preview." };
    }
    const confirmed = await confirmPrompt(io, `Seed ${rules.length} constraint${rules.length === 1 ? "" : "s"} into Hypher? [y/N] `);
    if (!confirmed) {
      return { ok: true, code: 0, skipped: true, message: "Skipped seeding." };
    }
  }

  const scope = {
    ...(link?.projectId ? { projectId: link.projectId } : {}),
    ...(identity.repository ? { repository: identity.repository } : {}),
    ...(identity.branch ? { branch: identity.branch } : {}),
  };
  const texts = rules.map((r) => r.text);

  let res = null;
  if (canPromptTouchId({ isTTY: io.isTTY, env })) {
    const unlocked = unlockHumanToken("seed repository constraints in Hypher", env, { isTTY: io.isTTY });
    if (unlocked.ok) {
      const humanClient = createClient({ env, apiKey: unlocked.token });
      const humanRes = await humanClient.send("POST", "/api/cli/human", {
        body: { action: "seed", ...scope, rules: texts },
      });
      if (humanRes.status !== 401) res = humanRes;
    }
  }
  if (!res) {
    res = await client.send("POST", "/api/cli/capture", {
      body: { kind: "seed", ...scope, rules: texts },
    });
  }

  if (!res.ok || !res.json?.ok) {
    return { ok: false, code: 1, message: res.json?.error ?? `Hypher answered ${res.status}`, data: res.json };
  }
  if (identity.root && typeof res.json.revision === "number") {
    updateWorktreeState(env, identity.root, (cur) => ({
      ...cur,
      baseRevision: Math.max(cur.baseRevision ?? 0, res.json.revision),
    }));
  }
  const count = res.json.addedCount ?? texts.length;
  const target = res.json.projectName ? ` into "${res.json.projectName}"` : "";
  return {
    ok: true,
    code: 0,
    data: res.json,
    message: json ? JSON.stringify(res.json) : `✓ Seeded ${count} constraint${count === 1 ? "" : "s"}${target}.`,
  };
}

export async function run({ flags, io }) {
  const identity = repoIdentity(io.cwd);
  if (!identity.root) {
    io.err("hypher seed: run this inside a git repository.");
    return 2;
  }
  const rules = discoverRepoRules(identity.root);
  if (rules.length === 0) {
    if (flags.json) io.out(JSON.stringify({ ok: true, rules: [], addedCount: 0 }));
    else io.out("No candidate rules found in CLAUDE.md, AGENTS.md, or .cursor/rules.");
    return 0;
  }

  const say = flags.json ? (line = "") => io.err(line) : (line = "") => io.out(line);
  if (flags["dry-run"] || (!flags.yes && io.isTTY)) {
    say(`Candidate constraints (${rules.length}):`);
    for (const rule of rules) {
      say(`  - [${rule.file}] ${rule.text}`);
    }
  }
  if (flags["dry-run"]) {
    if (flags.json) io.out(JSON.stringify({ ok: true, dryRun: true, rules }));
    return 0;
  }

  try {
    const out = await seedDiscoveredRules({
      env: io.env,
      cwd: io.cwd,
      io,
      rules,
      yes: Boolean(flags.yes),
      json: Boolean(flags.json),
    });
    if (out.ok) io.out(out.message);
    else if (flags.json) io.out(JSON.stringify(out.data ?? { ok: false, error: out.message }));
    else io.err(out.message);
    return out.code;
  } catch (error) {
    if (error instanceof HypherUnavailable) {
      io.err(inCodexSandbox(io.env) ? SANDBOX_LINE : "Hypher unavailable. Run `hypher doctor`.");
      return 1;
    }
    if (error instanceof HypherRejected) {
      io.err(error.message);
      return 1;
    }
    throw error;
  }
}
