/**
 * `hypher seal`: save a handoff with no IDs. Give what changed and the next
 * action; the bridge fills repository identity, carries forward the resumed
 * decisions and sources, and bases the save on the revision this session read.
 *
 *   hypher seal --next "Fix rounding" --decision "Guest checkout only" --why "…" --replaces D1
 *   hypher seal '{"nextAction":"…","decisions":[{"decision":"…","why":"…"}]}'
 *   hypher seal --next "Fix rounding" --evidence "npm test=0" --evidence "npm run lint=1"
 *   echo '{"nextAction":"…"}' | hypher seal --stdin
 *
 * The JSON fields are the MCP `seal` tool's: nextAction, goal, decisions
 * [{ decision, why, replaces }], constraints, branchRules (rules for this branch's job only),
 * retireConstraints [{ constraint, why }], completed, unverified, blockers,
 * evidence [{ command, exitCode }]: the checks the agent ran. Hypher records each
 * against the current tree as an agent report; it never runs the command.
 *
 * In a project whose note says "Ledger: on" the save is a set of ledger ops, and the lists are added to
 * what the ledger holds, never replaced: `replaces` takes a decision's ID (d-3) or its words, a task is
 * closed by listing it under `completed`, `open` (--open) lists tasks that are open, and `ops` is a list of
 * raw ledger ops for everything else (retire a decision, resolve a blocker, drop a task). `open` and `ops`
 * are refused in any other project.
 */
import { detectAgent, sealHere } from "../session.mjs";
import { readWorktreeState } from "../state.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";

/** `--evidence "<command>=<exit code>"`: split at the last `=`, so a command may hold its own. */
export function parseEvidenceFlag(value) {
  const text = String(value ?? "");
  const at = text.lastIndexOf("=");
  const command = at < 0 ? "" : text.slice(0, at).trim();
  const code = at < 0 ? "" : text.slice(at + 1).trim();
  if (!command) return { error: `--evidence "${text}" needs the form "<command>=<exit code>", for example --evidence "npm test=0".` };
  if (!/^\d{1,3}$/.test(code) || Number(code) > 255) {
    return { error: `--evidence "${command}": the exit code "${code}" must be a whole number from 0 to 255.` };
  }
  return { evidence: { command, exitCode: Number(code) } };
}

/** The rules to retire, from JSON or MCP arguments: only `constraint` and `why` are read. */
export function retireInput(value) {
  return Array.isArray(value) ? value.map((item) => ({ constraint: item?.constraint, why: item?.why ?? item?.reason })) : undefined;
}

/** The evidence array from JSON or MCP arguments: only `command` and `exitCode` are read. */
export function evidenceInput(value) {
  if (!Array.isArray(value)) return value;
  return value.map((item) => ({ command: item?.command, exitCode: item?.exitCode }));
}

/** Pair each --why with the --decision or --retire-constraint before it, and --replaces with the --decision. */
export function sealFromTokens(tokens) {
  const seal = { decisions: [] };
  let explained = null;
  const lists = { constraint: "constraints", "branch-rule": "branchRules", completed: "completed", unverified: "unverified", blocker: "blockers", open: "open" };
  for (const token of tokens ?? []) {
    if (token.kind !== "option") continue;
    const value = token.value ?? "";
    if (token.name === "goal") seal.goal = value;
    else if (token.name === "next") seal.nextAction = value;
    else if (token.name === "evidence") {
      const parsed = parseEvidenceFlag(value);
      if (parsed.error) return { error: parsed.error };
      (seal.evidence ??= []).push(parsed.evidence);
    } else if (token.name === "decision") {
      explained = { decision: value, why: "" };
      seal.decisions.push(explained);
    } else if (token.name === "retire-constraint") {
      explained = { constraint: value, why: "" };
      (seal.retireConstraints ??= []).push(explained);
    } else if (token.name === "why") {
      if (!explained) return { error: "--why must follow a --decision." };
      explained.why = value;
    } else if (token.name === "replaces") {
      if (!explained || !("decision" in explained)) return { error: "--replaces must follow a --decision." };
      explained.replaces = value;
    } else if (lists[token.name]) {
      (seal[lists[token.name]] ??= []).push(value);
    }
  }
  return { seal };
}

async function readStdin(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

/** The seal from JSON with the MCP tool's field names (plus `next` and `reason` as aliases). */
export function sealFromJson(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { error: "expected a JSON object with at least nextAction." };
  const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string") : undefined);
  return {
    seal: {
      goal: parsed.goal,
      nextAction: parsed.nextAction ?? parsed.next,
      decisions: (Array.isArray(parsed.decisions) ? parsed.decisions : [])
        .map((item) => ({ decision: item?.decision, why: item?.why ?? item?.reason, replaces: item?.replaces })),
      constraints: list(parsed.constraints),
      branchRules: list(parsed.branchRules),
      retireConstraints: retireInput(parsed.retireConstraints),
      completed: list(parsed.completed),
      unverified: list(parsed.unverified),
      blockers: list(parsed.blockers),
      evidence: evidenceInput(parsed.evidence),
      // For a project whose ledger is on. Passed through as given: a wrong shape is refused by name, never dropped.
      open: list(parsed.open),
      ops: parsed.ops,
    },
  };
}

function parseJson(text) {
  try {
    return sealFromJson(JSON.parse(text));
  } catch {
    return { error: "expected JSON with at least nextAction." };
  }
}

export async function run({ args, flags, tokens, io }) {
  // stdin only when asked: an agent's shell may hold stdin open forever.
  let parsed;
  if (args[0]?.trim().startsWith("{")) parsed = parseJson(args[0]);
  else if (flags.stdin) parsed = parseJson(await readStdin(io.stdin));
  else parsed = sealFromTokens(tokens);
  if (parsed.error) {
    io.err(`hypher seal: ${parsed.error}`);
    return 2;
  }
  const state = readWorktreeState(io.env, repoIdentity(io.cwd).root);
  const agent = flags.agent ?? detectAgent(io.env, state?.destination ?? "agent");
  const result = await sealHere({ env: io.env, cwd: io.cwd, seal: parsed.seal, agent });
  io.out(result.message);
  return result.ok ? 0 : 1;
}
