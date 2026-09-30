/**
 * `hypher seal`: save a handoff with no IDs. Give what changed and the next
 * action; the bridge fills repository identity, carries forward the resumed
 * decisions and sources, and bases the save on the revision this session read.
 *
 *   hypher seal --next "Fix rounding" --decision "Guest checkout only" --why "…" --replaces D1
 *   hypher seal '{"nextAction":"…","decisions":[{"decision":"…","why":"…"}]}'
 *   echo '{"nextAction":"…"}' | hypher seal --stdin
 *
 * The JSON fields are the MCP `seal` tool's: nextAction, goal, decisions
 * [{ decision, why, replaces }], constraints, completed, unverified, blockers.
 */
import { detectAgent, sealHere } from "../session.mjs";
import { readWorktreeState } from "../state.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";

/** Pair each --why and --replaces with the --decision before it. */
export function sealFromTokens(tokens) {
  const seal = { decisions: [] };
  const lists = { constraint: "constraints", completed: "completed", unverified: "unverified", blocker: "blockers" };
  for (const token of tokens ?? []) {
    if (token.kind !== "option") continue;
    const value = token.value ?? "";
    if (token.name === "goal") seal.goal = value;
    else if (token.name === "next") seal.nextAction = value;
    else if (token.name === "decision") seal.decisions.push({ decision: value, why: "" });
    else if (token.name === "why" || token.name === "replaces") {
      const last = seal.decisions[seal.decisions.length - 1];
      if (!last) return { error: `--${token.name} must follow a --decision.` };
      last[token.name] = value;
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
      completed: list(parsed.completed),
      unverified: list(parsed.unverified),
      blockers: list(parsed.blockers),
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
