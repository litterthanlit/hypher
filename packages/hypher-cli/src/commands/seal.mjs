/**
 * `hypher seal`: save a handoff with no IDs. Give what changed and the next
 * action; the bridge fills repository identity, carries forward the resumed
 * decisions and sources, and bases the save on the revision this session read.
 *
 *   hypher seal --next "Fix rounding" --decision "Guest checkout only" --why "…" --replaces D1
 *   echo '{"nextAction":"…","decisions":[{"decision":"…","why":"…"}]}' | hypher seal --stdin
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

export async function run({ flags, tokens, io }) {
  let seal;
  if (flags.stdin) {
    try {
      const parsed = JSON.parse(await readStdin(io.stdin));
      seal = {
        goal: parsed.goal,
        nextAction: parsed.nextAction ?? parsed.next,
        decisions: (parsed.decisions ?? []).map((item) => ({ decision: item.decision, why: item.why ?? item.reason, replaces: item.replaces })),
        constraints: parsed.constraints,
        completed: parsed.completed,
        unverified: parsed.unverified,
        blockers: parsed.blockers,
      };
    } catch {
      io.err("hypher seal --stdin: expected JSON with at least nextAction.");
      return 2;
    }
  } else {
    const parsed = sealFromTokens(tokens);
    if (parsed.error) {
      io.err(`hypher seal: ${parsed.error}`);
      return 2;
    }
    seal = parsed.seal;
  }
  const state = readWorktreeState(io.env, repoIdentity(io.cwd).root);
  const agent = flags.agent ?? detectAgent(io.env, state?.destination ?? "agent");
  const result = await sealHere({ env: io.env, cwd: io.cwd, seal, agent });
  io.out(result.message);
  return result.ok ? 0 : 1;
}
