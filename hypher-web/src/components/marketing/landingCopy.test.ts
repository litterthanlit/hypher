import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as copy from "./landingCopy";
import {
  AGENTS,
  compileDemoNote,
  DEMO_CARRIED,
  DEMO_DIRECTIONS,
  heroIllustrationDescription,
} from "./marketingHeroDemo";
import { SAMPLE_NOTE } from "./marketingVisuals";

const { LANDING_HERO, LANDING_LOOP, LANDING_TRUST, LANDING_WORKS } = copy;
/** Everything the page says: every export of the copy, so a new section cannot be left out of the guards below, and the sample note. */
const publicBlob = JSON.stringify({ ...copy, AGENTS, SAMPLE_NOTE });

describe("compileDemoNote", () => {
  it("puts the captured line first in the constraints", () => {
    const note = compileDemoNote("Pulse stays three panels.\nmore");
    expect(note.constraints[0]).toBe("Pulse stays three panels.");
    expect(note.decision.replaces).toBeTruthy();
    expect(note.unverified).toBeTruthy();
    expect(note.next).toBeTruthy();
  });

  it("shows the switch that is recorded: out of Claude Code and into Codex, with each one's own command", () => {
    expect(DEMO_DIRECTIONS[0]).toEqual({ from: "claude-code", to: "codex" });
    expect(AGENTS["claude-code"].save).toBe("/hypher-save");
    expect(AGENTS.codex.resume).toBe("$hypher-resume");
  });
});

describe("hero handoff illustration", () => {
  it("carries a decision, a constraint, unverified work, and the next action", () => {
    expect(DEMO_CARRIED.map((item) => item.kind)).toEqual(["Decision", "Constraint", "Unverified", "Next"]);
  });

  it("describes the illustration once, accurately, for a screen reader", () => {
    const text = heroIllustrationDescription();
    expect(text).toContain("Illustration of an explicit handoff");
    expect(text).toMatch(/not a recording/i);
    expect(text).toContain("Claude Code, /hypher-save saves the handoff to Hypher");
    expect(text).toContain("Codex CLI, $hypher-resume reads it");
    for (const item of DEMO_CARRIED) expect(text).toContain(item.text);
    // The handoff is explicit and carries no code.
    expect(text).toMatch(/code and uncommitted files do not travel/i);
    expect(text).not.toMatch(/sync|upload|copies|automatic|recorded/i);
    expect(text).not.toMatch(/\d/);
  });

  it("describes the other direction too, with the other agent's commands", () => {
    const text = heroIllustrationDescription("codex", "claude-code");
    expect(text).toContain("Codex CLI, $hypher-save saves");
    expect(text).toContain("Claude Code, /hypher-resume reads it");
  });
});

describe("public landing copy", () => {
  it("uses Capture as the public verb", () => {
    expect(LANDING_LOOP.beats[0].body).toMatch(/^Capture /);
    expect(publicBlob).not.toMatch(/Dump yours/i);
    expect(publicBlob).not.toMatch(/\bDump\b/);
  });

  it("walks the note line by line: what you capture, what one agent writes back, where the next one starts", () => {
    expect(LANDING_LOOP.beats.map((beat) => [beat.line, beat.title])).toEqual([
      ["constraint", "You add a constraint."],
      ["decision", "A decision changes in Claude Code."],
      ["next", "Codex CLI starts at the next step."],
    ]);
    const [, writeback, resume] = LANDING_LOOP.beats.map((beat) => beat.body);
    // Saving and resuming are explicit on both pilots: the visitor runs a command. The page never says it happens by itself.
    expect(writeback).toContain(`You run ${AGENTS["claude-code"].save}.`);
    expect(resume).toContain(`You run ${AGENTS.codex.resume}.`);
    expect(JSON.stringify(LANDING_LOOP)).not.toMatch(/automatic|by itself|sync/i);
    // Only a person approves a decision (AGENTS.md), so no agent is said to make, change or approve one.
    expect(JSON.stringify(LANDING_LOOP)).not.toMatch(/(Claude Code|Codex CLI|agent) (makes|changes|decides|approves)/i);
  });

  it("does not sell leftover surfaces", () => {
    expect(publicBlob).not.toMatch(/generate memory/i);
    expect(publicBlob).not.toMatch(/inbox/i);
    expect(publicBlob).not.toMatch(/digest/i);
    expect(publicBlob).not.toMatch(/accepted memory/i);
    expect(publicBlob).not.toMatch(/suggested project/i);
    expect(publicBlob).not.toMatch(/os for agents/i);
    expect(publicBlob).not.toMatch(/\/api\/projects/i);
  });

  it("uses pilot messaging until the Baton proof is recorded", () => {
    expect(LANDING_HERO.headline).toBe("Stop re-explaining your project to every agent.");
    expect(LANDING_HERO.lede).toBe("Save in Claude Code. Resume in Codex. Your decisions and next step carry over.");
    expect(LANDING_HERO.primaryCta).toBe("Join the pilot");
    // The Codex ↔ Claude Code switch is recorded, and claimed only on the versions it was recorded on (docs/PRODUCT.md).
    expect(LANDING_WORKS.lede).toBe("The switch is recorded on Claude Code 2.1.294 and Codex CLI 0.161.0, and on nothing else yet.");
    expect(publicBlob).not.toMatch(/pull the plug/i);
  });

  it("never says what the recordings do not show", () => {
    expect(publicBlob).not.toMatch(/never forgets/i);
    expect(publicBlob).not.toMatch(/works everywhere/i);
    expect(publicBlob).not.toMatch(/\d+\s?% better/i);
    expect(publicBlob).not.toMatch(/AI memory for all your chats/i);
    // Agents checking each other's work is where the product is going (docs/PRODUCT.md), not something it can be installed to do.
    expect(publicBlob).not.toMatch(/second opinion|check(s|ed)? each other|report back when/i);
  });

  it("says what leaves the machine and what never does", () => {
    // Both lists are whole. A line dropped from either one makes the page say less than the truth.
    expect(LANDING_TRUST.stays.items).toEqual(["Source code", "Diffs and uncommitted edits", "Transcripts and hidden reasoning", "Secrets"]);
    expect(LANDING_TRUST.leaves.items).toEqual([
      "Decisions and constraints",
      "Branch and commit IDs",
      "File names, dirty state, and allowlisted check commands",
      "The handoff you save",
    ]);
  });

  it("says how sure we are of each agent: Cursor supported, the two pilots, and nothing tested past them", () => {
    expect(LANDING_WORKS.items.map((item) => [item.name, item.status])).toEqual([
      ["Cursor", "Supported"],
      ["Claude Code", "Pilot"],
      ["Codex CLI", "Pilot"],
      ["Any other agent", "Not tested"],
    ]);
    const body = Object.fromEntries(LANDING_WORKS.items.map((item) => [item.name, item.body]));
    // The pilots are explicit: the visitor runs a command. Only Cursor's plugin does it alone.
    expect(body["Claude Code"]).toContain(AGENTS["claude-code"].save);
    expect(body["Claude Code"]).toContain(AGENTS["claude-code"].resume);
    expect(body["Codex CLI"]).toContain(AGENTS.codex.save);
    expect(body["Codex CLI"]).toContain(AGENTS.codex.resume);
    expect(JSON.stringify(LANDING_WORKS)).not.toMatch(/recorded (run|session)|cloud/i);
  });

  it("is short: a section is a heading, a sentence or two and a list", () => {
    const words = (text: string) => text.split(/\s+/).length;
    for (const { lede } of [LANDING_HERO, LANDING_LOOP, LANDING_TRUST, LANDING_WORKS, copy.LANDING_CTA]) expect(words(lede), lede).toBeLessThanOrEqual(20);
    for (const { body } of [...LANDING_LOOP.beats, ...LANDING_WORKS.items]) expect(words(body), body).toBeLessThanOrEqual(18);
  });

  it("keeps the room lock: Nick lockup (mark + word) left, no Introducing chrome", () => {
    const header = readFileSync(
      path.resolve(__dirname, "./MarketingChrome.tsx"),
      "utf8",
    );
    const brand = readFileSync(
      path.resolve(__dirname, "./MarketingBrand.tsx"),
      "utf8",
    );
    const css = readFileSync(
      path.resolve(__dirname, "../../app/globals.css"),
      "utf8",
    );

    expect(header).toContain("<MarketingBrand />");
    expect(header).toContain("marketing-header__right");
    // The brand is the lockup (the mark and the word, one drawing); the mark alone is for `markOnly`.
    expect(brand).toContain("<HypherLockup");
    expect(brand).toContain("<HypherMark");
    expect(brand).toContain('aria-label="Hypher home"');
    expect(publicBlob).not.toMatch(/Introducing/i);
    expect(publicBlob).not.toMatch(/Speech Engine/i);
    expect(css).toContain("@keyframes hypher-mark-breathe");
    expect(css).toMatch(
      /\.marketing-header \.hypher-signal-mark--marketing \{\s*animation: hypher-mark-breathe/,
    );
    // In the lockup the mark breathes, softly (its own keyframes, 1 to 0.9), and the word does not.
    expect(css).toContain("@keyframes hypher-lockup-breathe");
    expect(css).toMatch(/\.marketing-header \.hypher-lockup__mark \{\s*animation: hypher-lockup-breathe/);
    expect(css).not.toMatch(/\.hypher-lockup__word[^{]*\{[^}]*animation/);
    // The lockup is two inks, the mark's and the word's, which the landing header turns white while it floats on the hero.
    expect(css).toMatch(/\.hypher-lockup__mark \{\s*fill: var\(--lockup-mark, currentColor\);/);
    expect(css).toMatch(/\.hypher-lockup__word \{\s*fill: var\(--lockup-word, currentColor\);/);
    // The header takes its tone from the hero only when the page asks for it (`overlay`, the landing page's alone).
    expect(header).toContain("overlay = false");
    expect(header).toContain("{overlay ? <MarketingHeaderTone /> : null}");
  });
});
