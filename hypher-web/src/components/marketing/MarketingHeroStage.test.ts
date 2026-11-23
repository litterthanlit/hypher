import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  LANDING_CTA,
  LANDING_DOORS,
  LANDING_FAQ,
  LANDING_FOOTER_NOTE,
  LANDING_HANDOFF,
  LANDING_HERO,
  LANDING_LOOP,
  LANDING_SUPPORT,
  LANDING_SWITCH,
  LANDING_TRUST,
} from "./landingCopy";
import {
  AGENTS,
  compileDemoBrief,
  compileDemoNote,
  DEMO_BEATS,
  DEMO_CARRIED,
  DEMO_CHIPS,
  DEMO_DIRECTIONS,
  DEMO_SOURCE_LOG,
  DEMO_WRITEBACK,
  heroIllustrationDescription,
  PUBLIC_CAPTURE_LABEL,
  PUBLIC_DROP_HINT,
} from "./marketingHeroDemo";

const publicBlob = JSON.stringify({
  LANDING_HERO,
  LANDING_SWITCH,
  LANDING_SUPPORT,
  LANDING_LOOP,
  LANDING_HANDOFF,
  LANDING_TRUST,
  LANDING_DOORS,
  LANDING_FAQ,
  LANDING_CTA,
  LANDING_FOOTER_NOTE,
  AGENTS,
  DEMO_BEATS,
  DEMO_CHIPS,
  DEMO_SOURCE_LOG,
  DEMO_WRITEBACK,
  PUBLIC_CAPTURE_LABEL,
  PUBLIC_DROP_HINT,
});

describe("compileDemoBrief", () => {
  it("uses the first line as the do-not", () => {
    const brief = compileDemoBrief("Don't widen OAuth.\nEmpty state still broken.");
    expect(brief.doNot).toBe("Don't widen OAuth.");
    expect(brief.direction).toContain("Close the loop");
    expect(brief.next).toContain("session start");
  });

  it("falls back when the note is blank", () => {
    expect(compileDemoBrief("   ").doNot).toBe("Don't widen OAuth.");
  });
});

describe("compileDemoNote", () => {
  it("puts the captured line first in the constraints", () => {
    const note = compileDemoNote("Pulse stays three panels.\nmore");
    expect(note.constraints[0]).toBe("Pulse stays three panels.");
    expect(note.decision.replaces).toBeTruthy();
    expect(note.unverified).toBeTruthy();
    expect(note.next).toBeTruthy();
  });

  it("switches both ways between Claude Code and Codex", () => {
    expect(DEMO_DIRECTIONS).toEqual([
      { from: "claude-code", to: "codex" },
      { from: "codex", to: "claude-code" },
    ]);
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
    expect(PUBLIC_CAPTURE_LABEL).toBe("Capture");
    expect(PUBLIC_DROP_HINT).toBe("Drop it in");
    expect(publicBlob).not.toMatch(/Dump yours/i);
    expect(publicBlob).not.toMatch(/\bDump\b/);
  });

  it("keeps the card on the three-beat loop", () => {
    expect([...DEMO_BEATS]).toEqual(["Capture", "The note", "Writeback"]);
    expect(LANDING_LOOP.beats.map((beat) => beat.title)).toEqual([
      "Capture",
      "The note",
      "Writeback",
    ]);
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
    expect(LANDING_HERO.lede).toBe(
      "Hypher carries decisions and next steps between Claude Code and Codex. Join the pilot.",
    );
    expect(LANDING_HERO.primaryCta).toBe("Join the pilot");
    // The hero is the headline, the lede and the two buttons: the label and the hint it had are gone.
    expect(Object.keys(LANDING_HERO)).toEqual(["headline", "lede", "primaryCta", "secondaryCta"]);
    // The Codex ↔ Claude Code switch is recorded, and claimed only on the versions it was recorded on (docs/PRODUCT.md). That sentence is
    // now the lede of the demo's section, next to the picture, and the FAQ still carries the versions.
    expect(LANDING_SWITCH.lede).toContain("The switch is recorded on Claude Code 2.1.294 and Codex CLI 0.161.0, and on nothing else yet.");
    const faq = LANDING_FAQ.items.find((item) => item.q === "Does it work today?");
    expect(faq?.a).toContain("recorded on Codex CLI 0.161.0 and Claude Code 2.1.294");
    expect(faq?.a).toContain("only on those versions");
    expect(LANDING_SWITCH.caption.toLowerCase()).toContain("not a recording");
    expect(publicBlob).not.toMatch(/pull the plug/i);
  });

  it("words the demo's section exactly: The handoff, with the recorded versions in its lede", () => {
    expect(LANDING_SWITCH).toEqual({
      eyebrow: "The handoff",
      heading: "Save in Claude Code. Resume in Codex.",
      lede: "One command to save, one to resume. The switch is recorded on Claude Code 2.1.294 and Codex CLI 0.161.0, and on nothing else yet.",
      caption: "Illustration of an explicit handoff. Not a recording. No code leaves the machine.",
    });
    // The words it is made of are in the public blob, so every guard above reads them too.
    expect(publicBlob).toContain(LANDING_SWITCH.lede);
    // The brief is named for what it is, and keeps its words.
    expect(LANDING_HANDOFF.eyebrow).toBe("The brief");
    expect(LANDING_HANDOFF.heading).toBe("What the next agent reads.");
  });

  it("never says what the recordings do not show", () => {
    expect(publicBlob).not.toMatch(/never forgets/i);
    expect(publicBlob).not.toMatch(/works everywhere/i);
    expect(publicBlob).not.toMatch(/\d+\s?% better/i);
    expect(publicBlob).not.toMatch(/AI memory for all your chats/i);
  });

  it("shows an automatic / manual table for every supported agent", () => {
    expect([...LANDING_SUPPORT.columns]).toEqual(["Cursor", "Claude Code", "Codex CLI"]);
    for (const row of LANDING_SUPPORT.rows) {
      expect(row.cells).toHaveLength(LANDING_SUPPORT.columns.length);
    }
    const approve = LANDING_SUPPORT.rows.find((row) => /approve/i.test(row.step));
    expect(approve?.cells.every((cell) => cell.mode === "human")).toBe(true);
  });

  it("says what leaves the machine and what never does", () => {
    const stays = LANDING_TRUST.stays.items.join(" ").toLowerCase();
    expect(stays).toContain("source code");
    expect(stays).toContain("diffs");
    expect(stays).toContain("transcripts");
  });

  it("does not mark Claude Code or Codex as supported yet", () => {
    const byName = Object.fromEntries(LANDING_DOORS.items.map((door) => [door.name, door]));
    expect(byName.Cursor.status).toBe("Supported");
    expect(byName["Claude Code"].status).toBe("Pilot");
    expect(byName["Codex CLI"].status).toBe("Pilot");
  });

  it("words the doors exactly: the recorded switch on its two versions, and untested open-standard MCP/CLI doors for every other agent", () => {
    const byName = Object.fromEntries(LANDING_DOORS.items.map((door) => [door.name, door]));
    expect(LANDING_DOORS.items.map((door) => door.name)).toEqual([
      "Cursor",
      "Claude Code",
      "Codex CLI",
      "Muse",
      "Grok Bot",
      "Gemini",
      "Copilot",
      "Windsurf",
      "Any other agent",
    ]);
    expect(byName["Claude Code"].body).toBe(
      "Project MCP with /hypher-save and /hypher-resume. Explicit save and resume. Switch with Codex CLI 0.161.0 recorded on Claude Code 2.1.294.",
    );
    expect(byName["Codex CLI"].body).toBe(
      "Project MCP with $hypher-save and $hypher-resume. Writes ask for approval. Switch with Claude Code 2.1.294 recorded on Codex CLI 0.161.0.",
    );
    for (const openName of ["Muse", "Grok Bot", "Gemini", "Copilot", "Windsurf"]) {
      expect(byName[openName]).toMatchObject({ status: "MCP or CLI", tone: "pilot" });
      expect(byName[openName].body).toContain("hypher MCP server");
      expect(byName[openName].body).toContain("Not yet tested.");
    }
    expect(byName["Any other agent"]).toMatchObject({ status: "MCP or CLI", tone: "pilot" });
    expect(byName["Any other agent"].body).toBe(
      "Any agent that can reach the hypher MCP server or run the hypher CLI loads the note at session start and writes one handoff at the end. Not yet tested.",
    );
    // The recording is named on its versions only; no door claims a run or a session, or a cloud.
    const doorsBlob = JSON.stringify(LANDING_DOORS);
    expect(doorsBlob).not.toMatch(/recorded (run|session)|pull the plug|cloud/i);
    expect(byName.Cursor.tone).toBe("live");
  });

  it("locks the capture verb and the three-beat loop", () => {
    expect(PUBLIC_CAPTURE_LABEL).toBe("Capture");
    expect([...DEMO_BEATS]).toEqual(["Capture", "The note", "Writeback"]);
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
