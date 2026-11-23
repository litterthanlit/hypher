/**
 * The ledger note as the CLI shows it (M2 slice 6): the server's real note with four changes and nothing
 * else, held to the server's own constants so a rewording on the server fails here. Rendered with the real
 * `renderLedgerNote`, the same one that serves `prepare_handoff`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  describeCheckpoint,
  describeVerdict,
  NOTE_CHAR_LIMIT,
  NOTE_FIRST_REPLY,
  NOTE_FIRST_REPLY_QUIET,
  NOTE_FRAME_CLOSE,
  NOTE_FRAME_OPEN,
  NOTE_PREAMBLE,
  type NoteCheckpoint,
  type NoteVerdict,
} from "./handoffNote";
import { LEDGER_READ_HINT, LEDGER_TOOLS_LINE } from "./ledgerApi";
import { CLI_LEDGER_TOOLS_LINE, CLI_LEDGER_TOOLS_SHORT, composeLedgerNote, LEDGER_NOTE_ANCHORS } from "./ledgerNoteLocal";
import { renderLedgerNote } from "./ledgerNote";
import { constraintAdd, decisionAdd, LedgerSim, seal } from "./ledgerTestKit";

const NOW = 20 * 60_000;
const CLOCK = { clock: true } as const;
const ACK = "call the `acknowledge` tool of the `hypher` MCP server, or run `hypher ack`";

/** A ledger with constraints, a dispute, decisions, and a workstream: every kind of line the note has. */
function sim(decisions = 3): LedgerSim {
  const s = new LedgerSim();
  s.accept([constraintAdd("Keep the CLI offline"), decisionAdd("Use Postgres", "Team knows it")]);
  s.accept([{ type: "decision.supersede", id: "d-1", text: "Use SQLite", reason: "Single file" }], { actor: { agent: "codex" } });
  s.accept([{ type: "decision.supersede", id: "d-1", text: "Use MySQL", reason: "Hosting" }], { base: 1, actor: { agent: "claude-code" } });
  for (let index = 0; index < decisions; index += 1) s.accept([decisionAdd(`Decision number ${index} ${"with a long reasoned text ".repeat(6)}`.slice(0, 270), `Reason ${index} ${"because ".repeat(20)}`.slice(0, 270))]);
  s.accept([seal("Fix rounding in src/cart.ts", "Ship guest checkout"), { type: "task.upsert", text: "Cart totals", status: "done" }, { type: "task.upsert", text: "Tax tables", status: "open" }, { type: "blocker.add", text: "CI is red" }]);
  return s;
}

function serverNote(s: LedgerSim, branch = "main"): string {
  return renderLedgerNote({ state: s.state(), branch, revision: s.head, now: NOW, from: "codex", savedAt: NOW - 6 * 60_000, readHint: LEDGER_READ_HINT, ledgerTools: LEDGER_TOOLS_LINE });
}

const body = (note: string) => note.split("\n").slice(1, -1);

const verdict: NoteVerdict = { kind: "edited-since", stop: false, files: ["src/cart.ts", "README.md"] };
const checkpoint: NoteCheckpoint = { capturedAt: NOW - 4 * 60_000, source: "claude-code", event: "Stop", branch: "main", commit: "abc123", changedFiles: ["src/cart.ts"] };

describe("the anchors are the server's own words", () => {
  it("finds exactly one tree line, the tools line, the Constraints line, and the Next line in the real note", () => {
    const lines = body(serverNote(sim()));
    expect(lines.filter((line) => line.startsWith(LEDGER_NOTE_ANCHORS.tree))).toHaveLength(1);
    expect(lines.find((line) => line.startsWith(LEDGER_NOTE_ANCHORS.tree))).toMatch(/^Tree: not checked here\./);
    expect(lines.filter((line) => line.startsWith(LEDGER_NOTE_ANCHORS.tools))).toEqual([LEDGER_TOOLS_LINE]);
    expect(lines.filter((line) => line.startsWith(LEDGER_NOTE_ANCHORS.constraints))).toHaveLength(1);
    expect(lines.filter((line) => line.startsWith(LEDGER_NOTE_ANCHORS.next))).toHaveLength(1);
    expect(lines[lines.length - 1].startsWith(LEDGER_NOTE_ANCHORS.next)).toBe(true);
    // The tree line is above the Constraints line, and the tools line too: that is where the CLI looks.
    const at = (prefix: string) => lines.findIndex((line) => line.startsWith(prefix));
    expect(at(LEDGER_NOTE_ANCHORS.tree)).toBeLessThan(at(LEDGER_NOTE_ANCHORS.constraints));
    expect(at(LEDGER_NOTE_ANCHORS.tools)).toBeLessThan(at(LEDGER_NOTE_ANCHORS.constraints));
  });

  it("is built on the server's frame and its first lines", () => {
    const note = serverNote(sim());
    expect(note.startsWith(`${NOTE_FRAME_OPEN}\n`)).toBe(true);
    expect(note.endsWith(`\n${NOTE_FRAME_CLOSE}`)).toBe(true);
    expect(body(note)[1]).toBe(NOTE_FIRST_REPLY);
    expect(body(note)[2]).toBe(NOTE_PREAMBLE);
  });

  it("makes the CLI's tools line start with the server's marker, and say what the brief says it must", () => {
    expect(LEDGER_TOOLS_LINE.startsWith(LEDGER_NOTE_ANCHORS.tools)).toBe(true);
    for (const line of [CLI_LEDGER_TOOLS_LINE, CLI_LEDGER_TOOLS_SHORT]) {
      expect(line.startsWith(LEDGER_NOTE_ANCHORS.tools)).toBe(true);
      expect(line).toContain("d-3");
      expect(line).toContain("`seal` tool");
      expect(line).toContain("`hypher seal`");
      expect(line).toMatch(/do not call `record_ops` by hand/);
      expect(line).toContain("`hypher resume --full`");
    }
    expect(CLI_LEDGER_TOOLS_LINE).toContain("`read_ledger`");
    expect(CLI_LEDGER_TOOLS_LINE).toMatch(/added to the ledger, never replaced/);
    expect(CLI_LEDGER_TOOLS_LINE).toMatch(/completed/);
    // The server's line is the one that sends an agent to record_ops; the CLI's must not.
    expect(LEDGER_TOOLS_LINE).toContain("Send small changes with the record_ops tool");
    expect(CLI_LEDGER_TOOLS_LINE).not.toContain("Send small changes");
  });
});

describe("the note the CLI's own tests are built on", () => {
  const FIXTURE = join(process.cwd(), "../packages/hypher-cli/test/fixtures/server-ledger-note.json");

  it("is the note the server renders now, so a rewording on the server shows up there too", () => {
    const at = 1_760_000_000_000;
    const s = new LedgerSim();
    s.accept([constraintAdd("No new payment provider in v1"), decisionAdd("Accounts required in v1", "Simpler fraud checks")]);
    s.accept([
      { type: "decision.supersede", id: "d-1", text: "Guest checkout only", reason: "Accounts block the pilot" },
      seal("Fix rounding in src/cart.ts", "Ship guest checkout"),
      { type: "task.upsert", text: "Cart totals", status: "done" },
      { type: "task.upsert", text: "Totals rounding", status: "unverified" },
    ]);
    const note = renderLedgerNote({ state: s.state(), branch: "main", revision: s.head, now: at, from: "codex", savedAt: at - 17 * 60_000, readHint: LEDGER_READ_HINT, ledgerTools: LEDGER_TOOLS_LINE });
    if (process.env.UPDATE_GOLDEN) {
      const about = "The note the server renders (renderLedgerNote) for a small ledger, as prepare_handoff carries it in the ledgerNote field. now=1760000000000. Regenerated by hypher-web/shared/ledgerNoteLocal.test.ts when it differs.";
      writeFileSync(FIXTURE, `${JSON.stringify({ about, revision: s.head, savedAt: at - 17 * 60_000, note }, null, 2)}\n`);
      return;
    }
    expect(JSON.parse(readFileSync(FIXTURE, "utf8")).note).toBe(note);
  });
});

describe("the four changes", () => {
  it("replaces the tree line and the tools line, puts the checkpoint before Next, and puts the acknowledge hint on Next", () => {
    const server = serverNote(sim());
    const composed = composeLedgerNote({ serverNote: server, verdict, checkpoint, now: NOW, acknowledge: ACK });
    expect(composed.startsWith(`${NOTE_FRAME_OPEN}\n`)).toBe(true);
    expect(composed.endsWith(`\n${NOTE_FRAME_CLOSE}`)).toBe(true);
    expect(composed.length).toBeLessThanOrEqual(NOTE_CHAR_LIMIT);

    const before = body(server);
    const after = body(composed);
    const expected = before.flatMap((line) => {
      if (line.startsWith(LEDGER_NOTE_ANCHORS.tree)) return [describeVerdict(verdict)];
      if (line === LEDGER_TOOLS_LINE) return [CLI_LEDGER_TOOLS_LINE];
      if (line.startsWith(LEDGER_NOTE_ANCHORS.next)) return [describeCheckpoint(checkpoint, NOW, undefined, CLOCK), `${line} Then acknowledge this handoff: ${ACK}.`];
      return [line];
    });
    expect(after).toEqual(expected);
    // Nothing the server wrote is gone, apart from the two lines the CLI says again its own way.
    // (The Next line is kept whole, with the hint added to its end.)
    const gone = before.filter((line) => !after.some((item) => item === line || item.startsWith(line)));
    expect(gone.map((line) => line.slice(0, 12))).toEqual(["Tree: not ch", "Ledger: on f"]);
    // The checkpoint is the line right before Next, and Next is last.
    expect(after[after.length - 2]).toBe(describeCheckpoint(checkpoint, NOW, undefined, CLOCK));
    expect(after[after.length - 1]).toMatch(/^Next: Fix rounding in src\/cart\.ts\. Then acknowledge this handoff: call the `acknowledge` tool/);
  });

  it("keeps the server's tree line when the CLI has no verdict, and adds no checkpoint or hint that it was not given", () => {
    const server = serverNote(sim());
    const composed = composeLedgerNote({ serverNote: server, now: NOW });
    const after = body(composed);
    expect(after.find((line) => line.startsWith("Tree: "))).toMatch(/^Tree: not checked here/);
    expect(after.some((line) => line.startsWith("Last checkpoint"))).toBe(false);
    expect(after[after.length - 1]).toBe(body(server)[body(server).length - 1]);
    expect(after.filter((line) => line.startsWith("Ledger: on"))).toEqual([CLI_LEDGER_TOOLS_LINE]);
  });

  it("says Stop when the truth check does, and puts a notice right after the preamble", () => {
    const server = serverNote(sim());
    const composed = composeLedgerNote({ serverNote: server, verdict: { kind: "wrong-repository", stop: true, current: { repository: "someone/else" } }, notice: "This handoff is read-only here.", now: NOW });
    const lines = body(composed);
    expect(lines.find((line) => line.startsWith("Tree: "))).toContain("Stop: tell the user what differs");
    expect(lines[lines.indexOf(NOTE_PREAMBLE) + 1]).toBe("This handoff is read-only here.");
  });

  it("carries the labeled-workstream line and the disputes through unchanged", () => {
    const s = sim();
    const server = serverNote(s, "feature/new");
    expect(server).toContain("Workstream: branch main, the most recently active; feature/new has no workstream yet.");
    expect(server).toContain("Disputes (ask the user before acting on a disputed item):");
    const composed = composeLedgerNote({ serverNote: server, verdict, now: NOW, acknowledge: ACK });
    for (const line of body(server)) {
      if (line.startsWith("Tree: ") || line === LEDGER_TOOLS_LINE || line.startsWith("Next: ")) continue;
      expect(composed).toContain(line);
    }
  });

  it("uses NOTE_FIRST_REPLY_QUIET on quietSameTool only when there are no disputes, checkpoints, or notices", () => {
    const clean = new LedgerSim();
    clean.accept([decisionAdd("Use Postgres", "Team knows it"), seal("Ship checkout", "Ship guest checkout")]);
    const cleanServer = serverNote(clean);
    const quiet = composeLedgerNote({
      serverNote: cleanServer,
      verdict: { kind: "identical", stop: false },
      now: NOW,
      quietSameTool: true,
    });
    expect(body(quiet)[1]).toBe(NOTE_FIRST_REPLY_QUIET);

    // With open disputes, quietSameTool must keep full NOTE_FIRST_REPLY.
    const disputed = composeLedgerNote({
      serverNote: serverNote(sim()),
      verdict: { kind: "identical", stop: false },
      now: NOW,
      quietSameTool: true,
    });
    expect(body(disputed)[1]).toBe(NOTE_FIRST_REPLY);

    // With a newer unsealed checkpoint, quietSameTool must keep full NOTE_FIRST_REPLY.
    const withCheckpoint = composeLedgerNote({
      serverNote: cleanServer,
      verdict: { kind: "identical", stop: false },
      checkpoint,
      now: NOW,
      quietSameTool: true,
    });
    expect(body(withCheckpoint)[1]).toBe(NOTE_FIRST_REPLY);
  });
});

describe("when the server's note is not as expected", () => {
  it("adds the CLI's lines next to the top of the frame, and drops nothing, if the anchors are missing", () => {
    const server = [NOTE_FRAME_OPEN, "Hypher handoff · main · revision 4", "Preamble that is not the usual one", "Constraints: none recorded.", "Goal: x", "A line nobody expected", NOTE_FRAME_CLOSE].join("\n");
    const composed = composeLedgerNote({ serverNote: server, verdict, checkpoint, now: NOW, acknowledge: ACK });
    const lines = body(composed);
    for (const line of body(server)) expect(lines).toContain(line);
    expect(lines[0]).toBe("Hypher handoff · main · revision 4");
    expect(lines[1]).toBe(describeVerdict(verdict));
    expect(lines[2]).toBe(CLI_LEDGER_TOOLS_LINE);
    expect(lines.slice(-2)).toEqual([describeCheckpoint(checkpoint, NOW, undefined, CLOCK), `Hypher: then acknowledge this handoff: ${ACK}.`]);
    expect(composed.endsWith(`\n${NOTE_FRAME_CLOSE}`)).toBe(true);
  });

  it("does not take a decision whose words start like the tree line for it", () => {
    const s = new LedgerSim();
    s.accept([decisionAdd("Tree: leave it alone", "A reason"), seal("Go on", "A goal")]);
    const server = serverNote(s);
    const composed = composeLedgerNote({ serverNote: server, verdict, now: NOW });
    expect(composed).toContain("Decisions: d-1: Tree: leave it alone");
  });

  it("does not add the acknowledge hint to a Next line that already has it", () => {
    const server = serverNote(sim()).replace(/\nNext: (.*)\n/, "\nNext: $1 Then acknowledge this handoff: call the server's tool.\n");
    const composed = composeLedgerNote({ serverNote: server, now: NOW, acknowledge: ACK });
    expect(composed.match(/acknowledge this handoff/g)).toHaveLength(1);
    expect(composed).toContain("call the server's tool.");
  });

  it("takes a note with no frame whole", () => {
    const composed = composeLedgerNote({ serverNote: "Tree: not checked here.\nNext: Go on.", verdict, now: NOW, acknowledge: ACK });
    expect(composed.startsWith(`${NOTE_FRAME_OPEN}\n`)).toBe(true);
    expect(composed).toContain("Next: Go on. Then acknowledge this handoff");
  });
});

describe("the budget", () => {
  const longFiles = (count: number) => Array.from({ length: count }, (_, index) => `src/${"deeply/".repeat(10)}${"x".repeat(100)}-${index}.ts`);

  it("fits under the cap with a server note at its budget and long lists of changed files, shrinking only what the CLI adds", () => {
    const s = sim(60);
    const server = serverNote(s);
    expect(server.length).toBeGreaterThan(8_500);
    const files = longFiles(20);
    const big: NoteVerdict = { kind: "edited-since", stop: false, files };
    const checkpoint20: NoteCheckpoint = { ...checkpoint, changedFiles: files };
    const composed = composeLedgerNote({ serverNote: server, verdict: big, checkpoint: checkpoint20, now: NOW, acknowledge: ACK });
    expect(composed.length).toBeLessThanOrEqual(NOTE_CHAR_LIMIT);
    // Everything the server said stays, but the two lines the CLI says again.
    const after = new Set(body(composed));
    for (const line of body(server)) {
      if (line.startsWith("Tree: ") || line === LEDGER_TOOLS_LINE || line.startsWith("Next: ")) continue;
      expect(after.has(line), line.slice(0, 60)).toBe(true);
    }
    // The verdict is still there, shortened to say how many more files there are.
    expect(body(composed).find((line) => line.startsWith("Tree: "))).toMatch(/, and \d+ more\./);
    // The first tier is the full one: with a small note nothing is cut.
    const small = composeLedgerNote({ serverNote: serverNote(sim(0)), verdict: { kind: "edited-since", stop: false, files: longFiles(20) }, now: NOW });
    expect(body(small).find((line) => line.startsWith("Tree: "))).toBe(describeVerdict({ kind: "edited-since", stop: false, files: longFiles(20) }));
  });

  it("goes short on the tools line and drops the checkpoint line before it cuts the server's text", () => {
    // A note already at its cap leaves no room: the CLI's additions shrink to their smallest first.
    const s = sim(60);
    const server = serverNote(s);
    const heavy: NoteCheckpoint = { ...checkpoint, changedFiles: longFiles(200) };
    const composed = composeLedgerNote({ serverNote: server, verdict: { kind: "edited-since", stop: false, files: longFiles(200) }, checkpoint: heavy, now: NOW, acknowledge: ACK });
    expect(composed.length).toBeLessThanOrEqual(NOTE_CHAR_LIMIT);
    expect(composed.endsWith(`\n${NOTE_FRAME_CLOSE}`)).toBe(true);
    expect(composed.includes(CLI_LEDGER_TOOLS_LINE) || composed.includes(CLI_LEDGER_TOOLS_SHORT)).toBe(true);
    for (const line of body(server)) {
      if (line.startsWith("Tree: ") || line === LEDGER_TOOLS_LINE || line.startsWith("Next: ")) continue;
      expect(composed).toContain(line);
    }
  });

  it("closes the frame even when nothing else can make it fit", () => {
    const huge = [NOTE_FRAME_OPEN, "Hypher handoff", "x".repeat(NOTE_CHAR_LIMIT), "Next: Go on.", NOTE_FRAME_CLOSE].join("\n");
    const composed = composeLedgerNote({ serverNote: huge, verdict, checkpoint, now: NOW, acknowledge: ACK });
    expect(composed.length).toBeLessThanOrEqual(NOTE_CHAR_LIMIT);
    expect(composed.endsWith(NOTE_FRAME_CLOSE)).toBe(true);
  });

  it("places localPrompt right after Last checkpoint when a checkpoint is present and omits it otherwise", () => {
    const server = serverNote(sim(0));
    const withCrash = composeLedgerNote({
      serverNote: server,
      verdict,
      checkpoint: { ...checkpoint, openTasks: ["Wire webhook retry"] },
      localPrompt: { text: "Make retries idempotent", capturedAt: NOW - 45_000 },
      now: NOW,
      acknowledge: ACK,
    });
    const lines = body(withCrash);
    const cpIdx = lines.findIndex((line) => line.startsWith("Last checkpoint:"));
    expect(cpIdx).toBeGreaterThan(-1);
    expect(lines[cpIdx]).toContain("; open tasks: Wire webhook retry.");
    expect(lines[cpIdx + 1]).toBe("Local last prompt (never uploaded, 45 s ago): Make retries idempotent.");

    const withoutCrash = composeLedgerNote({
      serverNote: server,
      verdict,
      localPrompt: { text: "Ignored when sealed", capturedAt: NOW - 45_000 },
      now: NOW,
      acknowledge: ACK,
    });
    expect(withoutCrash).not.toContain("Local last prompt");
  });
});
