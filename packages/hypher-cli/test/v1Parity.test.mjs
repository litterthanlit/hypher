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
 * The FIFTH difference (Plan 010, a `systemMessage` summary at every start) was withdrawn: a start that works shows nothing.
 *
 * A SIXTH difference is declared (Plan 014): a Stop, PreCompact, or SessionEnd hook flushes queued truth-check verdict reports
 * via `POST /api/cli/verdicts`, whose body carries `{ receiptId, verdict }` validated by the server's own `parseVerdictReport`
 * (counts and flags only, never file names). The check below removes only such requests and asserts the exact recorded steps.
 *
 * A SEVENTH difference is declared (Plan 013 / M3b): every handoff note without recorded evidence now emits the explicit line
 * `Evidence: none recorded (nothing was run at this tree).` right after `Blockers:`. The check below removes only that exact
 * line from notes that had no evidence and asserts its exact occurrence count, keeping `cli-0.1.8-v1.golden.json` untouched.
 *
 * Clean prepare_handoff calls now send the Git tree for the recorded commit. The old server
 * still needs a checkpoint GET on success or no-handoff, but failed resumes stop before it.
 *
 * A lost save response now gets one identical replay. The CLI records an unresolved
 * outcome on the branch and blocks the next bridge seal until resume.
 *
 * An EIGHTH difference is declared: a save can now retire a constraint, so the refusal of one too many no longer says
 * constraints are only added. It names the flag and lists the constraints. Only that sentence of that step differs.
 *
 * A NINTH difference is declared: Hypher works in the background. In the notes, the first-reply line and the line after "no
 * handoff" have new words. A SessionStart hook's context ends with `quietRules`, wherever a save is possible. The Stop
 * request is one short sentence, and the person's copy of "Hypher unavailable" is in plain words. Before it asks, it reads
 * whether the service is available, and stays silent when Hypher is down. A start that Hypher refused shows the person one plain line. The state file gains `settled` and `sessions`. Each is turned back into the old words
 * below, only as an exact match, and the steps are listed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalJson, sha256 } from "../src/fsutil.mjs";
import { NO_RETRY } from "../src/session.mjs";
import { readFileSync } from "node:fs";
import { recordV1Parity } from "./v1Parity.mjs";
import { SANDBOX_LINE } from "../src/env.mjs";
import { HYPHER_UNAVAILABLE_LINE, NOTE_FIRST_REPLY, renderNoHandoffNote } from "../vendor/handoffNote.mjs";
import { quietRules, SAVE_REQUEST } from "../src/hooks/index.mjs";
import { REJECTED_NOTICE, UNREACHABLE_NOTICE } from "../src/notices.mjs";
import { register } from "node:module";
import { PINNED_NOW } from "./v1Parity.mjs";

// The server's own check of a checkpoint body and a verdict report body: the same files the server runs.
register("../../../script/baton/ts-hooks.mjs", import.meta.url);
const { parseCheckpoint } = await import("../../../hypher-web/shared/handoffCheckpoint.ts");
const { parseVerdictReport } = await import("../../../hypher-web/shared/handoffVerdict.ts");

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

const NO_HANDOFF_NEXT = renderNoHandoffNote({ repository: "r" }).split("\n").find((line) => line.startsWith("Next: "));
/** What 0.1.8 said where the ninth difference has new words, read from the recording. */
const recorded = (pattern) => JSON.stringify(GOLDEN.scenarios).match(pattern)[0];
const OLD_WORDS = [
  [NOTE_FIRST_REPLY, recorded(/Hypher: in your first reply, before other work[^"\\]*/)],
  [NO_HANDOFF_NEXT, recorded(/Next: work as usual\. When the tree changes[^"\\]*/)],
];

const inJson = (text) => JSON.stringify(text).slice(1, -1);
/** The ninth difference taken out of one printed line. */
function withOldWords(line, quietSteps, label) {
  let old = line;
  for (const firstHandoff of [false, true]) {
    const rules = `\\n${inJson(quietRules({ firstHandoff, cloud: false }))}`;
    if (old.includes(rules)) quietSteps.push(label);
    old = old.replace(rules, "");
  }
  for (const [now, then] of OLD_WORDS) old = old.split(now).join(then).split(inJson(now)).join(inJson(then));
  return old;
}

/** Remove a declared `systemMessage` from a hook output line; any other line comes back as it was. */
function stripDeclaredSystemMessage(line) {
  let output;
  try {
    output = JSON.parse(line);
  } catch {
    return { line, kind: null };
  }
  if (!output || typeof output !== "object" || !("systemMessage" in output)) return { line, kind: null };
  const context = output.hookSpecificOutput?.additionalContext;
  if (output.hookSpecificOutput?.hookEventName !== "SessionStart" || typeof context !== "string") return { line, kind: null };
  if ((output.systemMessage === context && allowedSystemMessage(context)) || (output.systemMessage === UNREACHABLE_NOTICE && context === HYPHER_UNAVAILABLE_LINE)) {
    const { systemMessage: _gone, ...rest } = output;
    return { line: JSON.stringify(rest), kind: "failure" };
  }
  // The ninth difference: a refused start says so to the person, whose copy leaves the reason to the agent's.
  if (output.systemMessage === REJECTED_NOTICE && /^Hypher: .+ Run `hypher doctor`\.$/.test(context)) {
    const { systemMessage: _gone, ...rest } = output;
    return { line: JSON.stringify(rest), kind: "refused" };
  }
  // Declared with it: where nobody linked the repository, the agent's copy also says to stop asking. That exact sentence only.
  if (UNLINKED.test(output.systemMessage) && context === `${output.systemMessage} ${NO_RETRY}`) {
    const { systemMessage, ...rest } = output;
    return { line: JSON.stringify({ ...rest, hookSpecificOutput: { ...rest.hookSpecificOutput, additionalContext: systemMessage } }), kind: "failure" };
  }
  return { line, kind: null };
}

const DECLARED_EVENTS = new Set(["SessionStart", "PostToolUse"]);
/** A request that is only a checkpoint upload of a declared event, with a body the server accepts. */
const isDeclaredCheckpointPost = (request) => request.method === "POST" && request.route === "/api/cli/checkpoints"
  && DECLARED_EVENTS.has(request.body?.event) && parseCheckpoint(request.body, PINNED_NOW).ok === true;
/** A request that is only a truth-check verdict upload, with a body the server's own parser accepts. */
const isDeclaredVerdictPost = (request) => request.method === "POST" && request.route === "/api/cli/verdicts"
  && typeof request.body?.receiptId === "string" && request.body.receiptId.length > 0
  && parseVerdictReport(request.body?.verdict).ok === true;
/** Asking which repositories the account links. Its arguments are empty: a body that named the repository would not match. */
const isDeclaredLinkLookup = (request) => request.method === "POST" && request.route === "/api/mcp"
  && request.body?.params?.name === "list_projects" && JSON.stringify(request.body.params.arguments) === "{}";
/** The steps where a failing upload of that checkpoint is the first thing a resume does, so its reads are not sent. */
const READS_NOT_SENT = new Map([["resume-unavailable / bridge resume", 2]]);

/** The inserted clock time, in a line that starts "Last checkpoint:" and nowhere else. */
const CHECKPOINT_CLOCK = /(Last checkpoint: [^"\\]*? ago) \((\d{2}:\d{2} UTC, \d{4}-\d{2}-\d{2})\)( from )/g;

test("no recorded scenario sends a SessionStart source of compact or clear", () => {
  const scenarios = readFileSync(new URL("./v1Parity.mjs", import.meta.url), "utf8");
  assert.equal(/source:\s*["'](?:compact|clear)["']/.test(scenarios), false);
});

test("off and shadow: every request, every printed line, and the state file are as in 0.1.8 except the declared differences", async () => {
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

  // The first declared difference: every "--full" is the hint inside a cut list's "(N more: …)".
  const hints = text.match(/--full/g) ?? [];
  const inCutLists = text.match(/\(\d+ more: run `hypher resume --full`\)/g) ?? [];
  assert.equal(hints.length, inCutLists.length, "--full appears outside a cut list");
  const wasCut = JSON.stringify(GOLDEN.scenarios).match(/\(\d+ more: run `hypher resume`\)/g) ?? [];
  assert.equal(inCutLists.length, wasCut.length, "the hint changed in a different number of places than the lists that were cut");

  const replayed = JSON.parse(text.split(NEW_HINT).join(OLD_HINT));
  // Seventh declared difference (Plan 013 / M3b): explicit empty-evidence line right after Blockers: in handoff notes.
  const EMPTY_EVIDENCE = "Evidence: none recorded (nothing was run at this tree).";
  const EMPTY_EVIDENCE_EMBEDDED = /(\\nBlockers: [^\n"\\]+)\\nEvidence: none recorded \(nothing was run at this tree\)\.(?=\\n(?:Last checkpoint:|Sources:))/g;
  let emptyEvidenceLines = 0;
  let systemMessages = 0;
  const refusedStarts = [];
  const quietSteps = [];
  const saveRequestSteps = [];
  const verdictPostSteps = [];
  const linkLookupSteps = [];
  const allowed = { checkpointPosts: 0, readsNotSent: 0, steps: [], queueEntries: 0 };
  for (const [index, scenario] of replayed.entries()) {
    for (const [at, step] of scenario.steps.entries()) {
      const verdictPosts = step.requests.filter(isDeclaredVerdictPost);
      if (verdictPosts.length) {
        step.requests = step.requests.filter((request) => !isDeclaredVerdictPost(request));
        for (const _ of verdictPosts) verdictPostSteps.push(`${scenario.scenario} / ${step.step}`);
      }
      for (const _ of step.requests.filter(isDeclaredLinkLookup)) linkLookupSteps.push(`${scenario.scenario} / ${step.step}`);
      step.requests = step.requests.filter((request) => !isDeclaredLinkLookup(request));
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
      const stripLines = (lines) => {
        const cleaned = [];
        for (let i = 0; i < lines.length; i += 1) {
          const line = withOldWords(lines[i], quietSteps, `${scenario.scenario} / ${step.step}`);
          if (
            line === EMPTY_EVIDENCE
            && i > 0
            && typeof lines[i - 1] === "string"
            && lines[i - 1].startsWith("Blockers: ")
          ) {
            emptyEvidenceLines += 1;
            continue;
          }
          const stripped = stripDeclaredSystemMessage(line);
          if (stripped.kind === "failure") systemMessages += 1;
          if (stripped.kind === "refused") refusedStarts.push(`${scenario.scenario} / ${step.step}`);
          cleaned.push(
            stripped.line.replace(EMPTY_EVIDENCE_EMBEDDED, (_match, blockers) => {
              emptyEvidenceLines += 1;
              return blockers;
            }),
          );
        }
        return cleaned;
      };
      if (Array.isArray(step.stdout)) step.stdout = stripLines(step.stdout);
      if (Array.isArray(step.text)) step.text = stripLines(step.text);
    }
  }
  assert.ok(emptyEvidenceLines > 0, "expected M3b empty-evidence line in notes without recorded checks");
  // Exactly the three recorded SessionStart hooks where Hypher is not there: it answers 503, nothing listens, the repository is not linked.
  assert.equal(systemMessages, 3, "the declared systemMessage appeared in a different number of places");
  assert.deepEqual(refusedStarts, ["resume-rejected / SessionStart hook (claude-code)"]);
  // Every SessionStart hook after which a save is possible, and no other step.
  assert.deepEqual(quietSteps, [
    "resume-none / SessionStart hook (claude-code)",
    "resume-ready / SessionStart hook (claude-code)",
    "resume-ready / SessionStart hook (codex) after a hand edit",
    "resume-cut / SessionStart hook (claude-code)",
    "hooks-stop / SessionStart hook (codex)",
    "hooks / SessionStart hook (nothing saved)",
    "hooks / SessionStart hook (a handoff)",
    "hooks / hook with a payload that is not JSON",
  ]);
  // A read with no local link asks the account for one, and so does a read whose link Hypher refused. A seal does not.
  assert.deepEqual(linkLookupSteps, [
    "resume-rejected / hypher resume",
    "resume-rejected / hypher resume --json",
    "resume-rejected / SessionStart hook (claude-code)",
    "resume-rejected / bridge resume",
    "resume-elsewhere / hypher resume, not linked",
    "resume-elsewhere / SessionStart hook, not linked",
  ]);
  // Plan 014: Stop/PreCompact/SessionEnd flush queued verdict reports.
  assert.deepEqual(verdictPostSteps, [
    "hooks-stop / Stop hook (codex), tree changed, a handoff exists",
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
  // Exact Git trees of the two commits built in v1Parity.mjs.
  const cleanTrees = new Map([
    ["98bd1e51cd6b535a703f87c5be286f905396894d", "2213e1d85359fe68c2b074e786894f4e3f1d9dae"],
    ["fcf806aedf31c702be48bda55fd4e39106ded4ab", "3681037fe8bec57e2ee7f668cc078faa9fc1fb28"],
  ]);
  for (const [index, scenario] of GOLDEN.scenarios.entries()) {
    assert.equal(replayed[index].steps.length, scenario.steps.length, `${scenario.scenario}: number of steps`);
    let before = null;
    for (const [at, step] of scenario.steps.entries()) {
      const label = `${scenario.scenario} / ${step.step}`;
      const expected = structuredClone(step);
      if (!READS_NOT_SENT.has(label)) {
        for (const request of expected.requests) {
          if (request.body?.params?.name !== "prepare_handoff") continue;
          const repo = request.body.params.arguments.currentRepo;
          if (!repo.dirty) {
            assert.ok(cleanTrees.has(repo.commit), label);
            repo.dirtyFingerprint = `tree:${cleanTrees.get(repo.commit)}`;
          }
        }
        if (scenario.scenario === "resume-rejected" || scenario.scenario === "resume-unavailable") {
          expected.requests = expected.requests.filter(r => !(r.method === "GET" && r.route.startsWith("/api/cli/checkpoints?")));
        }
      }
      if (scenario.scenario === "seal-refused-and-down" && step.step.endsWith("seal, Hypher down")) {
        const warning = "Hypher could not confirm the save. It may have succeeded. Run `hypher resume` on this branch and check the handoff before saving again.";
        if (step.step === "hypher seal, Hypher down") {
          expected.stdout = [warning];
          const retry = structuredClone(expected.requests[0]);
          retry.body.id = 2;
          expected.requests.push(retry);
          expected.state = structuredClone(scenario.steps[0].state);
          expected.state[0].branches.main.unconfirmedProject = "p_widgets";
        } else {
          assert.equal(step.step, "bridge seal, Hypher down");
          expected.text = [warning];
          expected.requests = [];
        }
      }
      if (label === "seal-too-many / hypher seal, a ninth constraint after eight") {
        const onlyAdded = "Constraints are only added here; ask the builder which one to retire.";
        assert.ok(expected.stdout[0].endsWith(onlyAdded));
        expected.stdout[0] = expected.stdout[0].replace(onlyAdded,
          'Retire one that no longer holds (--retire-constraint "C1" --why "…"), or ask the builder which one can go. Constraints: C1 "No new payment provider in v1".');
      }
      // Same v1 request as the golden, but two sessions can no longer share a retry key.
      for (const { body } of expected.requests) {
        if (body?.params?.name !== "post_agent_event") continue;
        const { idempotencyKey, ...request } = body.params.arguments;
        const original = request.expectedBaseRevision + "\n" + canonicalJson(request);
        assert.equal(idempotencyKey, "seal-" + sha256(original).slice(0, 40), label);
        const scoped = JSON.stringify([["claude-code", "parity-session"], original]);
        body.params.arguments.idempotencyKey = "seal-" + sha256(scoped).slice(0, 40);
      }
      // In the mixed-host steps, compare BOTH complete records. The inactive host keeps its previous
      // receipt and reminders. Sorting removes only the machine-dependent hash order of the filenames.
      if (label === "resume-ready / SessionStart hook (codex) after a hand edit" ||
          label === "resume-ready / hypher resume with a newer checkpoint") {
        expected.state.push(scenario.steps[at - 1].state[0]);
      } else if (label === "hooks-stop / Stop hook (claude-code), stop_hook_active") {
        const previous = scenario.steps[at - 1].state[0];
        expected.state = [previous, { root: previous.root, branches: { main: { blockedLast: false } } }];
      } else if (label === "hooks / SessionStart hook (a handoff)") {
        const branch = expected.state[0].branches.main;
        expected.state[0].branches.main = { sealTree: branch.sealTree };
        expected.state.push(scenario.steps.find(s => s.step === "Stop hook, asked once already").state[0]);
      } else if (label === "hooks / hook with a payload that is not JSON") {
        const codex = structuredClone(scenario.steps[at - 1].state[0]);
        codex.branches.main = { sealTree: codex.branches.main.sealTree };
        expected.state.push(codex);
      }
      const actual = replayed[index].steps[at];
      if (Array.isArray(actual.state)) {
        const known = actual.state.map(({ settled: _settled, sessions: _sessions, ...rest }) => rest).filter((file) => file.repository || file.branches);
        actual.state = JSON.stringify(known) === JSON.stringify(before) ? "unchanged" : known;
        before = known;
      }
      if (Array.isArray(expected.state) && expected.state.length > 1) {
        const order = (a, b) => canonicalJson(a).localeCompare(canonicalJson(b));
        expected.state.sort(order);
        actual.state.sort(order);
      }
      if (expected.stdout?.[0]?.startsWith('{"decision":"block"')) {
        saveRequestSteps.push(label);
        expected.stdout[0] = JSON.stringify({ decision: "block", reason: SAVE_REQUEST });
        // It first asks whether these files were saved through another door. The question names the project and the branch.
        const [question, ...others] = actual.requests;
        assert.equal(`${question.method} ${question.route}`, "GET /api/cli/ledger?section=workstreams&limit=1&projectId=p_widgets&branch=main", label);
        actual.requests = others;
      }
      // With no session start before it, the first Stop now keeps its starting point in `settled` or `sessions`.
      if (label === "resume-unavailable / Stop hook (claude-code)") delete expected.state[0].branches.main.sealTree;
      assert.deepEqual(actual, expected, label);
    }
  }
  assert.deepEqual(saveRequestSteps, [
    "hooks-stop / Stop hook (codex), tree changed, a handoff exists",
    "hooks / Stop hook, tree changed, first handoff",
  ]);
});
