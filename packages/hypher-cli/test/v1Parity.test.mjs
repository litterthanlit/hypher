/**
 * M2 slice 6, the parity proof: for a project whose decision ledger is `off` or `shadow`, the CLI sends
 * and prints exactly what 0.1.8 did. `fixtures/cli-0.1.8-v1.golden.json` was recorded by `v1Parity.mjs`
 * on the unmodified tree, before the CLI learned to speak ops (its header names the commit). This plays
 * the same scenarios again and compares every request's route and body, all printed text, the hook and
 * bridge results, and the worktree state file.
 *
 * ONE difference is declared: when a list in the note is cut, the note's "(N more: run `hypher resume`)"
 * now says "run `hypher resume --full`", because `--full` prints the rest (mismatch 8 of the design). It
 * appears only where a list was cut, and nowhere else.
 *
 * A SECOND difference is declared (M3 slice 2): a SessionStart hook's output gains a `systemMessage` the person sees,
 * but only for the three statuses where Hypher is not there, and it is exactly the line already given to the model as
 * `additionalContext`. The check below removes that key only from such an output, so any other `systemMessage`, any
 * `systemMessage` that differs from its context, and any other change still fails the comparison with the golden.
 *
 * A THIRD difference is declared (M3 slice 3): a Claude Code SessionStart hook queues a checkpoint (event `SessionStart`)
 * after it reads the note, and the next resume's forced flush uploads it, so a step gains one `POST /api/cli/checkpoints`
 * whose body is a checkpoint the server's own `parseCheckpoint` accepts, with event `SessionStart` (or `PostToolUse`, which
 * no scenario here sends). The check removes only such a request. Its one consequence is declared with it: in the scenario
 * where Hypher is down, that upload fails first, and resume stops there, so the step's two reads (the handoff and the
 * latest checkpoint) are not sent; what the step prints is unchanged. Codex's SessionStart queues nothing. The queue
 * itself is not in the golden; the trail kept beside each scenario is read for the new entries only.
 *
 * A FOURTH difference is declared (M3 slice 4): the note's "Last checkpoint:" line gains the capture time in UTC,
 * `(HH:MM UTC, YYYY-MM-DD)`, right after the age. The check below takes out only that inserted text, only from a line that
 * starts "Last checkpoint:", and lists where it found it: exactly one place in the recorded scenarios (the golden has one
 * such line), at the pinned time minus 4 minutes. The same slice makes a SessionStart with source `compact` or `clear` keep the
 * seal baseline instead of moving it. No recorded scenario sends either source (the check below reads the scenario file for
 * it), so no scenario's seal requests change; the new behaviour is tested in sealBaseline.test.mjs.
 *
 * A FIFTH difference is declared (plan 010): a SessionStart hook that loaded a handoff gains a `systemMessage` the person
 * sees. It is exactly what `handoffSummary` builds from that same output's `additionalContext`, so the person is shown only
 * lines the model was given. The check below removes that key only from such an output, and lists where it found it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { recordV1Parity } from "./v1Parity.mjs";
import { SANDBOX_LINE } from "../src/env.mjs";
import { HYPHER_UNAVAILABLE_LINE } from "../vendor/handoffNote.mjs";
import { handoffSummary } from "../src/handoffSummary.mjs";
import { register } from "node:module";
import { PINNED_NOW } from "./v1Parity.mjs";

// The server's own check of a checkpoint body: the same file the server runs.
register("../../../script/baton/ts-hooks.mjs", import.meta.url);
const { parseCheckpoint } = await import("../../../hypher-web/shared/handoffCheckpoint.ts");

const GOLDEN = JSON.parse(readFileSync(new URL("./fixtures/cli-0.1.8-v1.golden.json", import.meta.url), "utf8"));
const OLD_HINT = "run `hypher resume`";
const NEW_HINT = "run `hypher resume --full`";

test("the golden is a recording of 0.1.8 from a named commit", () => {
  assert.equal(GOLDEN.header.cliVersion, "0.1.8");
  assert.match(GOLDEN.header.recordedAtCommit, /^[0-9a-f]{7}$/);
  assert.ok(GOLDEN.scenarios.length >= 20);
});

const NOT_CONNECTED = "Hypher is not connected on this computer; starting without it. Run `hypher init` in a terminal.";
const UNLINKED = /^Hypher: [^\n]+ is not linked to a Hypher project, so nothing was shared\. To link it, run `hypher link` in a terminal\.$/;
const allowedSystemMessage = (line) => line === HYPHER_UNAVAILABLE_LINE || line === SANDBOX_LINE || line === NOT_CONNECTED || UNLINKED.test(line);

const SUMMARY_HEADING = /^Hypher: handoff revision (\d+) loaded\.$/;
/** The revision the note's own header names ("… · revision 2 · …"), or null when it names none. */
const NOTE_REVISION = /^Hypher handoff · .*· revision (\d+) ·/m;

/**
 * The fifth declared difference: the summary of a loaded handoff, exactly as handoffSummary builds it from this same
 * output's note, with the revision in its heading agreeing with the one the note names.
 */
function isDeclaredSummary(message, context) {
  if (typeof message !== "string" || typeof context !== "string") return false;
  const heading = SUMMARY_HEADING.exec(message.split("\n")[0]);
  if (!heading) return false;
  const revision = Number(heading[1]);
  const named = NOTE_REVISION.exec(context);
  if (named && Number(named[1]) !== revision) return false;
  return message === handoffSummary({ note: context, revision });
}

/**
 * Remove a declared `systemMessage` from a hook output line; any other line comes back as it was. Says which kind was
 * removed: `failure` (the second difference) or `summary` (the fifth), or none.
 */
function stripDeclaredSystemMessage(line) {
  let output;
  try {
    output = JSON.parse(line);
  } catch {
    return { line, removed: null };
  }
  if (!output || typeof output !== "object" || !("systemMessage" in output)) return { line, removed: null };
  if (output.hookSpecificOutput?.hookEventName !== "SessionStart") return { line, removed: null };
  const context = output.hookSpecificOutput?.additionalContext;
  let removed = null;
  if (typeof context === "string" && output.systemMessage === context && allowedSystemMessage(context)) removed = "failure";
  else if (isDeclaredSummary(output.systemMessage, context)) removed = "summary";
  if (!removed) return { line, removed: null };
  const { systemMessage: _gone, ...rest } = output;
  return { line: JSON.stringify(rest), removed };
}

const DECLARED_EVENTS = new Set(["SessionStart", "PostToolUse"]);
/** A request that is only a checkpoint upload of a declared event, with a body the server accepts. */
const isDeclaredCheckpointPost = (request) => request.method === "POST" && request.route === "/api/cli/checkpoints"
  && DECLARED_EVENTS.has(request.body?.event) && parseCheckpoint(request.body, PINNED_NOW).ok === true;
/** The steps where a failing upload of that checkpoint is the first thing a resume does, so its reads are not sent. */
const READS_NOT_SENT = new Map([["resume-unavailable / bridge resume", 2]]);

/** The inserted clock time, in a line that starts "Last checkpoint:" and nowhere else. */
const CHECKPOINT_CLOCK = /(Last checkpoint: [^"\\]*? ago) \((\d{2}:\d{2} UTC, \d{4}-\d{2}-\d{2})\)( from )/g;

test("no recorded scenario sends a SessionStart source of compact or clear", () => {
  const scenarios = readFileSync(new URL("./v1Parity.mjs", import.meta.url), "utf8");
  assert.equal(/source:\s*["'](?:compact|clear)["']/.test(scenarios), false);
});

test("off and shadow: every request, every printed line, and the state file are as in 0.1.8, except the --full hint", async () => {
  const now = await recordV1Parity();

  // The fourth declared difference: the clock time. Listed with its place, then taken out of the text before the comparison.
  const clocks = [];
  for (const scenario of now.scenarios) {
    for (const step of scenario.steps) {
      for (const match of JSON.stringify(step).matchAll(CHECKPOINT_CLOCK)) clocks.push(`${scenario.scenario} / ${step.step}: ${match[2]}`);
    }
  }
  assert.deepEqual(clocks, ["resume-ready / hypher resume with a newer checkpoint: 08:49 UTC, 2025-10-09"]);
  const text = JSON.stringify(now.scenarios).replace(CHECKPOINT_CLOCK, "$1$3");
  assert.equal(new Date(PINNED_NOW - 4 * 60_000).toISOString().slice(0, 16), "2025-10-09T08:49", "the one inserted time is the pinned time minus 4 minutes");

  // The declared difference, and only it: every "--full" is the hint inside a cut list's "(N more: …)".
  const hints = text.match(/--full/g) ?? [];
  const inCutLists = text.match(/\(\d+ more: run `hypher resume --full`\)/g) ?? [];
  assert.equal(hints.length, inCutLists.length, "--full appears outside a cut list");
  const wasCut = JSON.stringify(GOLDEN.scenarios).match(/\(\d+ more: run `hypher resume`\)/g) ?? [];
  assert.equal(inCutLists.length, wasCut.length, "the hint changed in a different number of places than the lists that were cut");

  const replayed = JSON.parse(text.split(NEW_HINT).join(OLD_HINT));
  let systemMessages = 0;
  const summaries = [];
  const allowed = { checkpointPosts: 0, readsNotSent: 0, steps: [], queueEntries: 0 };
  for (const [index, scenario] of replayed.entries()) {
    for (const [at, step] of scenario.steps.entries()) {
      const declared = step.requests.filter(isDeclaredCheckpointPost);
      if (declared.length) {
        assert.equal(declared.length, 1, `${scenario.scenario} / ${step.step}: more than one declared checkpoint upload`);
        assert.equal(declared[0].body.source, "claude-code", "only Claude Code's SessionStart uploads a checkpoint of its own here");
        assert.equal(declared[0].body.event, "SessionStart");
        step.requests = step.requests.filter((request) => !isDeclaredCheckpointPost(request));
        allowed.checkpointPosts += 1;
        const label = `${scenario.scenario} / ${step.step}`;
        allowed.steps.push(label);
        if (READS_NOT_SENT.has(label)) {
          // Declared with it: the failed upload ended the resume, so the golden's reads are absent. Nothing else may be.
          assert.equal(step.requests.length, 0, `${label}: other requests besides the declared upload`);
          const reads = GOLDEN.scenarios[index].steps[at].requests;
          assert.equal(reads.length, READS_NOT_SENT.get(label));
          assert.deepEqual(reads.map((request) => `${request.method} ${request.route.split("?")[0]}`).sort(), ["GET /api/cli/checkpoints", "POST /api/mcp"]);
          step.requests = reads;
          allowed.readsNotSent += reads.length;
        }
      }
      if (!Array.isArray(step.stdout)) continue;
      step.stdout = step.stdout.map((line) => {
        const stripped = stripDeclaredSystemMessage(line);
        if (stripped.removed === "failure") systemMessages += 1;
        if (stripped.removed === "summary") summaries.push(`${scenario.scenario} / ${step.step}`);
        return stripped.line;
      });
    }
  }
  // Exactly the three recorded SessionStart hooks where Hypher is not there: it answers 503, nothing listens, the repository is not linked.
  assert.equal(systemMessages, 3, "the declared systemMessage appeared in a different number of places");
  // The fifth declared difference, with its places: every recorded SessionStart hook that loaded a handoff (revision 2),
  // the last one run with a payload that is not JSON.
  assert.deepEqual(summaries, [
    "resume-ready / SessionStart hook (claude-code)",
    "resume-ready / SessionStart hook (codex) after a hand edit",
    "resume-read-only / SessionStart hook (claude-code)",
    "resume-cut / SessionStart hook (claude-code)",
    "hooks-stop / SessionStart hook (codex)",
    "hooks / SessionStart hook (a handoff)",
    "hooks / hook with a payload that is not JSON",
  ]);

  // The queue is not in the golden, so only what is new is read: a SessionStart (or PostToolUse) entry must be Claude Code's
  // and a body the server accepts; Codex queues none. Count the steps after which such an entry newly sits in the queue.
  for (const scenario of now.scenarios) {
    let before = false;
    for (const { step, queued } of scenario.queueTrail) {
      const fresh = queued.filter((body) => DECLARED_EVENTS.has(body.event));
      for (const body of fresh) {
        assert.equal(body.source, "claude-code", `${scenario.scenario} / ${step}: a ${body.event} entry that is not Claude Code's`);
        assert.equal(parseCheckpoint(body, PINNED_NOW).ok, true, `${scenario.scenario} / ${step}: the server would refuse the queued checkpoint`);
      }
      assert.equal(fresh.every((body) => body.event === "SessionStart"), true, "no scenario sends PostToolUse");
      if (fresh.length && !before) allowed.queueEntries += 1;
      before = fresh.length > 0;
    }
  }
  // Every difference allowed, with its count. Nothing else is: the rest is compared with the golden below, exactly.
  assert.deepEqual({ ...allowed, steps: undefined }, { checkpointPosts: 6, readsNotSent: 2, steps: undefined, queueEntries: 9 });
  assert.deepEqual(allowed.steps, [
    "resume-none / bridge resume",
    "resume-ready / bridge resume",
    "resume-rejected / bridge resume",
    "resume-unavailable / bridge resume",
    "resume-read-only / bridge resume",
    "resume-cut / bridge resume",
  ]);
  assert.deepEqual(replayed.map((item) => item.scenario), GOLDEN.scenarios.map((item) => item.scenario));
  for (const [index, scenario] of GOLDEN.scenarios.entries()) {
    assert.equal(replayed[index].steps.length, scenario.steps.length, `${scenario.scenario}: number of steps`);
    for (const [at, step] of scenario.steps.entries()) {
      assert.deepEqual(replayed[index].steps[at], step, `${scenario.scenario} / ${step.step}`);
    }
  }
});
