import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_MARK_NAMES } from "./agentLogos";
import { LANDING_DOORS, LANDING_HANDOFF, LANDING_LOOP, LANDING_TRUST } from "./landingCopy";
import { compileDemoNote, DEMO_TREE } from "./marketingHeroDemo";
import {
  BRIEF_MOCK,
  buildNoteMock,
  CAPTURE_MOCK,
  ILLUSTRATION_NOTE,
  NOTE_MOCK,
  PASTED_LINE,
  quoted,
  TRUST_MOCK,
  WRITEBACK_MOCK,
} from "./marketingVisuals";

const read = (file: string) => readFileSync(path.resolve(__dirname, file), "utf8");
const css = read("../../app/globals.css");
const landingPage = read("./LandingPage.tsx");
const motion = read("./MarketingMotion.tsx");

/** Every string a visitor can read in the mock-ups. */
function mockStrings(): string[] {
  const out: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === "string") out.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  [CAPTURE_MOCK, NOTE_MOCK, WRITEBACK_MOCK, TRUST_MOCK, BRIEF_MOCK].forEach(walk);
  return out;
}

describe("mock-up content", () => {
  it("is the hero demo's sample project: one story down the page", () => {
    const note = compileDemoNote(PASTED_LINE);
    expect(PASTED_LINE).toBe("Don't widen OAuth.");
    expect(CAPTURE_MOCK.pasted).toBe(PASTED_LINE);
    const byKey = Object.fromEntries(NOTE_MOCK.rows.map((row) => [row.key, row]));
    expect(byKey.goal.text).toBe(note.goal);
    expect(byKey.constraint.text).toBe(PASTED_LINE);
    expect(byKey.next.text).toBe(note.next);
    expect(byKey.decision).toMatchObject({ text: "Hash tokens at rest.", replaces: "Keep the session cookie.", pinned: true });
    expect(NOTE_MOCK.branch).toBe("token-gate");
    expect(WRITEBACK_MOCK.title).toBe("Claude Code wrote back");
    expect(WRITEBACK_MOCK.tree).toBe(`${DEMO_TREE.branch} @ ${DEMO_TREE.commit}`);
    expect(WRITEBACK_MOCK.changed).toContain("Hash tokens at rest.");
    expect(WRITEBACK_MOCK.changed).toContain("Keep the session cookie");
    expect(WRITEBACK_MOCK.next).toContain("stale-revision test");
  });

  it("follows whatever line is captured", () => {
    const note = buildNoteMock("Pulse stays three panels.");
    expect(note.rows.find((row) => row.key === "constraint")?.text).toBe("Pulse stays three panels.");
  });

  it("shows the note rows in the order a note reads: goal, constraint, decision, next", () => {
    expect(NOTE_MOCK.rows.map((row) => row.key)).toEqual(["goal", "constraint", "decision", "next"]);
  });

  it("claims no metric, percentage, benchmark or recording", () => {
    const text = mockStrings().join("\n");
    expect(text).not.toMatch(/%|percent|benchmark|faster|\bx\b|per (day|week|month)|users?\b|teams?\b/i);
    expect(text).not.toMatch(/recorded (run|session)|verified by|passed|passing/i);
    // The only digits are in the sample commit id.
    expect(text.replace(new RegExp(DEMO_TREE.commit, "g"), "")).not.toMatch(/\d/);
    expect(ILLUSTRATION_NOTE).toMatch(/sample data/i);
    expect(ILLUSTRATION_NOTE).toMatch(/not a recording/i);
  });

  it("quotes a sentence inside another without its full stop", () => {
    expect(quoted("Keep the session cookie.")).toBe("“Keep the session cookie”");
    expect(quoted("No stop")).toBe("“No stop”");
  });
});

describe("trust tile", () => {
  it("keeps source, diffs and secrets locked in place, as the copy says they never leave", () => {
    const stays = LANDING_TRUST.stays.items.join(" ").toLowerCase();
    expect(TRUST_MOCK.locked.map((item) => item.name)).toEqual(["Source code", "Diffs", "Secrets"]);
    for (const item of TRUST_MOCK.locked) expect(stays).toContain(item.name.toLowerCase().replace(" code", ""));
    expect(TRUST_MOCK.staysTitle).toBe(LANDING_TRUST.stays.title);
    expect(TRUST_MOCK.leavesTitle).toBe(LANDING_TRUST.leaves.title);
  });

  it("sends out only what the copy says leaves: a decision, branch and commit IDs, a file name", () => {
    const leaves = LANDING_TRUST.leaves.items.join(" ").toLowerCase();
    expect(TRUST_MOCK.travelling.map((item) => item.kind)).toEqual(["Decision", "Branch", "File"]);
    for (const item of TRUST_MOCK.travelling) expect(leaves).toContain(item.kind.toLowerCase());
    // Names and IDs only: nothing that looks like code or a diff.
    for (const item of TRUST_MOCK.travelling) expect(item.text).not.toMatch(/[{};=()]|=>|^[+-]{1,3}\s/);
  });
});

describe("handoff brief tile", () => {
  it("has one section for each item in the list, in the same order", () => {
    expect(BRIEF_MOCK.sections.map((section) => section.title)).toEqual(LANDING_HANDOFF.items.map((item) => item.title));
    for (const section of BRIEF_MOCK.sections) expect(section.lines.length).toBeGreaterThan(0);
  });

  it("labels a reported result as a report, and the work nobody ran as unverified", () => {
    const done = BRIEF_MOCK.sections.find((section) => section.title === "Done versus claimed");
    expect(done?.lines.map((line) => line.tag)).toEqual(["Agent report", "Unverified"]);
  });

  it("starts with constraints and ends on identity, like the brief it describes", () => {
    expect(BRIEF_MOCK.sections[1].title).toBe("Constraints");
    expect(BRIEF_MOCK.sections.at(-1)?.lines[0].text).toContain(`${DEMO_TREE.branch} @ ${DEMO_TREE.commit}`);
  });
});

describe("How it works tiles", () => {
  it("has one tile for each beat, with the beat's own title and body left as written", () => {
    expect(LANDING_LOOP.beats).toHaveLength(3);
    expect(landingPage).toContain("const LOOP_TILES = [CaptureMock, NoteMock, WritebackMock] as const;");
    expect(landingPage).toContain("<h3>{beat.title}</h3>");
    expect(landingPage).toContain("<p>{beat.body}</p>");
  });

  it("keeps every tile out of the accessibility tree: the text under it says the same thing", () => {
    expect(landingPage).toContain('className="marketing-vtile" aria-hidden="true"');
    expect(landingPage).toContain('className="marketing-vtile marketing-vtile--trust" data-live aria-hidden="true"');
    expect(landingPage).toContain('className="marketing-vtile marketing-vtile--brief" data-reveal aria-hidden="true"');
  });
});

describe("two-tone headings", () => {
  it("split the existing words and change none of them", () => {
    expect(landingPage).toContain("heading.slice(0, cut)");
    expect(landingPage).toContain("heading.slice(cut)");
    for (const soft of ["writeback.", "reads.", "your machine."]) {
      const heading = [LANDING_LOOP.heading, LANDING_HANDOFF.heading, LANDING_TRUST.heading].find((h) => h.endsWith(soft));
      expect(heading, soft).toBeTruthy();
      expect(heading!.indexOf(soft)).toBeGreaterThan(0);
    }
  });
});

describe("motion rules", () => {
  const start = css.indexOf("/* Motion. Only with scripting on and motion allowed");
  const end = css.indexOf("@keyframes vm-type");

  it("hide a tile's finished state only when scripting is on and motion is allowed", () => {
    expect(start).toBeGreaterThan(0);
    const before = css.slice(0, start);
    const block = css.slice(start, end);
    expect(block).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{\s*@media \(scripting: enabled\) \{/);
    // Before that guard, nothing hides a tile or runs an animation: the default is the finished state.
    expect(before).not.toMatch(/\.marketing-vcard:not\(\.is-revealed\)/);
    expect(before).not.toMatch(/\.marketing-vtile--brief:not\(\.is-revealed\)/);
    expect(before.slice(before.indexOf("/* Landing: visual sections"))).not.toMatch(/animation:/);
  });

  it("only move cheap properties: opacity, transform, clip-path and one stroke draw", () => {
    const blocks = [...css.matchAll(/@keyframes (vm-[\w-]+) \{\n([\s\S]*?)\n\}/g)];
    expect(blocks.length).toBeGreaterThanOrEqual(12);
    const props = new Set<string>();
    for (const [, , body] of blocks) for (const m of body.matchAll(/^\s+([a-z-]+):/gm)) props.add(m[1]);
    for (const p of props) expect(["opacity", "transform", "clip-path", "stroke-dashoffset", "translate", "color"]).toContain(p);
  });

  it("run a loop only while its tile is in view", () => {
    expect(css).toMatch(/\.marketing-vtile\[data-live\]:not\(\.is-live\) \*/);
    expect(css).toMatch(/animation-play-state: paused/);
    expect(motion).toContain("[data-live]");
    expect(motion).toContain('classList.toggle("is-live", entry.isIntersecting)');
    expect(motion).toMatch(/!reduced && "IntersectionObserver" in window/);
    expect(motion).toContain("liveObserver?.disconnect()");
  });

  it("have no drifting lights left: the trust panel floats over a still photo, and nothing else glows or drifts", () => {
    expect(landingPage).not.toContain("marketing-trust__light");
    expect(landingPage).not.toContain("marketing-trust__aperture");
    expect(landingPage).not.toContain("marketing-horizon");
    expect(css).not.toMatch(/room-drift|room-warm|horizon-rise|marketing-horizon|marketing-trust__aperture/);
  });

  it("leave the loop out of reduced motion altogether (the static state is the default)", () => {
    expect(css.slice(0, start)).not.toMatch(/\.vm-arrive\s*\{[^}]*animation/);
  });
});

describe("hero demo", () => {
  const stage = read("./MarketingHeroStage.tsx");
  const canvas = read("./ditherDemoCanvas.ts");

  it("draws its centre on a decorative canvas, and leaves the chips as the readable text", () => {
    expect(stage).toContain('<canvas ref={canvasRef} className="handoff__canvas" aria-hidden="true" />');
    expect(stage).toContain('<ul className="handoff__items" aria-label="What the handoff carries">');
    expect(stage).toContain("DEMO_CARRIED.map");
    // The canvas never takes the pointer or the focus.
    expect(css).toMatch(/\.handoff__canvas \{[^}]*pointer-events: none;/);
  });

  it("is ink on paper: nothing iridescent is left in the stage, and the frame is a hairline", () => {
    const start = css.indexOf("/* Hero handoff: ink on paper.");
    const end = css.indexOf("@keyframes caption-in");
    expect(start).toBeGreaterThan(0);
    const stageCss = css.slice(start, end);
    expect(stageCss).not.toMatch(/--t-(indigo|violet|rose|amber|sky)|conic-gradient|radial-gradient|hue-rotate/);
    expect(css).not.toMatch(/handoff__orb/);
    const frameStart = css.indexOf("/* The demo sits in a calm hairline frame");
    const aperture = css.slice(frameStart, css.indexOf(".marketing-hero__caption {", frameStart));
    expect(frameStart).toBeGreaterThan(0);
    expect(aperture).toMatch(/border: 1px solid var\(--m-line-strong\)/);
    expect(aperture).not.toMatch(/gradient|filter: blur|::before/);
  });

  it("draws strictly 1-bit: the page's ink, and the stage's white paper inside the shape, nothing between", () => {
    expect(canvas).toContain('getPropertyValue("--m-ink")');
    expect(canvas).toContain("imageSmoothingEnabled = false");
    expect(canvas).not.toMatch(/globalAlpha|createLinearGradient|createRadialGradient|filter =/);
  });

  it("caps the pixel ratio at 2 and keeps cells a whole number of device pixels", () => {
    expect(canvas).toContain("const DPR_CAP = 2;");
    expect(canvas).toContain("Math.min(window.devicePixelRatio || 1, DPR_CAP)");
    expect(canvas).toContain("Math.round((narrow ? CELL_NARROW : CELL_WIDE) * dpr)");
  });

  it("runs one loop, only while the stage is on screen, not paused, with motion allowed, at 30 frames a second at most", () => {
    expect(stage).toContain("const running = visible && !paused && !reducedMotion;");
    expect(stage).toContain("if (!running) return;");
    expect(stage).toContain("const FRAME_MS = 1000 / 30;");
    expect(stage).toContain("cancelAnimationFrame(raf)");
    // The only requestAnimationFrame calls are the loop's own (the start and the tick's reschedule).
    expect((stage.match(/requestAnimationFrame\(/g) ?? []).length).toBe(2);
    // Nothing else schedules work: no timers, no intervals.
    expect(stage).not.toMatch(/setTimeout|setInterval/);
    // Nothing in the renderer starts a loop of its own.
    expect(canvas).not.toMatch(/requestAnimationFrame|setTimeout|setInterval/);
  });

  it("freezes the picture when paused: the canvas holds its last frame and the chips' steps stop with it", () => {
    expect(css).toMatch(/\.handoff\[data-running="false"\] \.handoff__item \{\s*animation-play-state: paused;/);
  });

  it("shows a static dithered mark with its burst and the chips under reduced motion, with no streaming", () => {
    expect(stage).toContain("if (reducedMotion) staticFrame(frame, false);");
    expect(stage).toContain('const shownPhase: HandoffPhase = reducedMotion ? "done" : phase;');
    // Every animation of the stage sits behind the no-preference query.
    const stageCss = css.slice(css.indexOf("/* Hero handoff: ink on paper."), css.indexOf("@keyframes caption-in"));
    const withoutMotion = stageCss.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}\n/g, "");
    expect(withoutMotion).not.toMatch(/animation:/);
  });

  it("falls back to a solid mark with no script or no canvas, without a flash of it for visitors with script", () => {
    expect(stage).toContain("HYPHER_MARK_PATH");
    expect(css).toMatch(/@media \(scripting: enabled\) \{\s*\.handoff__fallback \{\s*display: none;/);
    expect(css).toContain('.handoff[data-canvas="failed"] .handoff__fallback');
  });

  it("keeps the pause button, the state machine and the caption", () => {
    expect(stage).toContain("handoff__pause");
    expect(stage).toContain("HANDOFF_PHASES");
    expect(stage).toContain("handoffCaption(");
    expect(stage).toContain("handoff__steps");
  });

  it("breaks the chips up with the numbers the canvas times its streams to", () => {
    expect(css).toContain("animation: chip-dissolve 480ms steps(1, end) calc(var(--i) * 110ms) both;");
    expect(css).toContain("animation: chip-reform 480ms steps(1, end) calc(560ms + var(--i) * 110ms) both;");
    expect(css).toContain("--y: calc((var(--i) - 1.5) * 46);");
    const demo = read("./marketingHeroDemo.ts");
    expect(demo).toContain("export const CHIP_STAGGER_MS = 110;");
    expect(demo).toContain("export const CHIP_DISSOLVE_MS = 480;");
    expect(demo).toContain("export const CHIP_PITCH_PX = 46;");
  });

  it("no longer carries the old clip-path morph", () => {
    expect(stage).not.toMatch(/hypherMarkMorph|MARK_CLIPS|--orb-clip/);
    expect(() => read("./hypherMarkMorph.ts")).toThrow();
  });
});

describe("door marks", () => {
  it("has a mark for every door, drawn in ink and hidden from assistive tech, with the name kept as text", () => {
    for (const door of LANDING_DOORS.items) expect(AGENT_MARK_NAMES).toContain(door.name);
    expect(landingPage).toContain('<span className="sr-only">{door.name}</span>');
    expect(landingPage).toContain('<AgentMark name={door.name} className="marketing-door__mark" />');
    expect(read("./agentLogos.tsx")).toContain('aria-hidden="true"');
    expect(read("./agentLogos.tsx")).toContain('fill="currentColor"');
    expect(css).toMatch(/\.marketing-door__mark \{[^}]*width: 30px;[^}]*height: 30px;[^}]*color: var\(--m-ink\);/);
  });

  it("no longer says the marks are unmounted", () => {
    expect(read("./agentLogos.tsx")).not.toMatch(/not mounted|unused|not used/i);
  });
});
