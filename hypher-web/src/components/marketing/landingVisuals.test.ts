import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_MARK_NAMES } from "./agentLogos";
import { LANDING_DOORS, LANDING_HANDOFF, LANDING_LOOP, LANDING_TRUST } from "./landingCopy";
import { MOTION } from "./handoffMotion";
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

/** `source` with every block that starts at `header` (up to its matching brace) taken out. */
function withoutBlocks(source: string, header: string): string {
  let out = source;
  for (let at = out.indexOf(header); at !== -1; at = out.indexOf(header)) {
    let depth = 0;
    let end = out.indexOf("{", at);
    for (; end < out.length; end++) {
      if (out[end] === "{") depth++;
      else if (out[end] === "}" && --depth === 0) break;
    }
    out = out.slice(0, at) + out.slice(end + 1);
  }
  return out;
}

const MOTION_QUERY = "@media (scripting: enabled) and (prefers-reduced-motion: no-preference) {";

describe("hero demo", () => {
  const stage = read("./MarketingHeroStage.tsx");
  const motion = read("./handoffMotion.ts");
  const stageStart = css.indexOf("/* Hero handoff: light trails.");
  const keyframesStart = css.indexOf("@keyframes ht-clip");
  const stageCss = css.slice(stageStart, keyframesStart);
  const keyframesCss = css.slice(keyframesStart, css.indexOf("@keyframes caption-in"));

  it("leaves the chips as the readable text and keeps every piece of light out of the accessibility tree", () => {
    expect(stage).toContain('<ul className="handoff__items" aria-label="What the handoff carries">');
    expect(stage).toContain("DEMO_CARRIED.map");
    expect(stage).toContain('<div className="handoff__trails" aria-hidden="true">');
    expect(stage).toContain('<div ref={coreRef} className="handoff__core" aria-hidden="true">');
    // The light never takes the pointer or the focus.
    expect(css).toMatch(/\.handoff__trails \{[^}]*pointer-events: none;/);
    expect(css).toMatch(/\.handoff__core \{[^}]*pointer-events: none;/);
  });

  it("is CSS and SVG only: no canvas, no WebGL, no per-frame script", () => {
    expect(stage).not.toMatch(/<canvas|getContext|webgl|WebGL/);
    expect(stage).not.toMatch(/\.style\.|setProperty/);
    expect(stage).not.toMatch(/setTimeout|setInterval/);
  });

  it("is pale air with the long-exposure palette, in a hairline frame", () => {
    for (const hex of ["#101710", "#1d2920", "#335368", "#4783ac", "#688fb3", "#9cc4d7", "#da6849"]) {
      expect(stageCss.toLowerCase()).toContain(hex);
    }
    expect(stageCss).toContain("--stage-top: #f7f9fa;");
    const frameStart = css.indexOf("/* The demo sits in a calm hairline frame");
    const aperture = css.slice(frameStart, css.indexOf(".marketing-hero__caption {", frameStart));
    expect(frameStart).toBeGreaterThan(0);
    expect(aperture).toMatch(/border: 1px solid var\(--m-line-strong\)/);
    expect(aperture).not.toMatch(/gradient|filter: blur|::before/);
  });

  it("morphs the orb into the mark with a clip-path both paths of which have the mark's commands", () => {
    expect(motion).toContain('"--orb-clip": MARK_CLIPS.orb');
    expect(motion).toContain('"--mark-clip": MARK_CLIPS.mark');
    expect(keyframesCss).toMatch(/@keyframes ht-clip \{\s*from \{\s*clip-path: var\(--orb-clip\);\s*\}\s*to \{\s*clip-path: var\(--mark-clip\);\s*\}\s*\}/);
    // The orb is a state of the working and saving phases; the mark is what everything else shows.
    expect(stageCss).toMatch(/\.core__clip \{[^}]*clip-path: var\(--mark-clip\);/);
    expect(stageCss).toMatch(/\.handoff\[data-phase="working"\] \.core__clip,\s*\.handoff\[data-phase="saving"\] \.core__clip \{\s*clip-path: var\(--orb-clip\);/);
  });

  it("covers the middle of the morph with a flash, so a browser that cannot interpolate clip-path still reads as intentional", () => {
    const peak = 700 + 0.3 * 860;
    const middle = MOTION.morphDelay + MOTION.morph / 2;
    expect(stageCss).toContain("animation: ht-flash 860ms ease-out 700ms both;");
    expect(keyframesCss).toMatch(/@keyframes ht-flash \{\s*0% \{\s*opacity: 0;\s*\}\s*30% \{\s*opacity: 0\.95;/);
    expect(Math.abs(peak - middle)).toBeLessThan(80);
  });

  it("shows the finished frame by default (no script, reduced motion) and keeps every animation behind one query", () => {
    expect(stage).toContain('const shownPhase: HandoffPhase = reducedMotion ? "done" : phase;');
    expect(stage).toContain("<noscript>");
    expect(stageCss).toMatch(/@media \(scripting: none\) \{\s*\.handoff__pause,\s*\.handoff__caption--live,\s*\.handoff__agent-state \{\s*display: none;/);
    // Take the motion out, and no animation, transition-less state or loop is left in the stage.
    const stillCss = withoutBlocks(stageCss, MOTION_QUERY);
    expect(stillCss).not.toMatch(/\banimation(-[a-z-]+)?:/);
    // What is left is the finished frame: the mark, the chips beside the second agent, a flat orb-less core.
    expect(stillCss).toMatch(/\.handoff__item \{\s*--x: var\(--chip-far\);/);
    expect(stillCss).toMatch(/\.core__clip \{[^}]*clip-path: var\(--mark-clip\);/);
    expect(stillCss).toContain(".core__halo {");
  });

  it("freezes every animation when paused, off screen or in a background tab", () => {
    expect(stage).toContain("const running = visible && pageVisible && !paused && !reducedMotion;");
    expect(stage).toContain('data-running={running ? "true" : "false"}');
    expect(stage).toContain('document.visibilityState !== "hidden"');
    expect(stageCss).toMatch(
      /\.handoff\[data-running="false"\] \*,\s*\.handoff\[data-running="false"\] \*::before,\s*\.handoff\[data-running="false"\] \*::after \{\s*animation-play-state: paused !important;/,
    );
  });

  it("runs one loop, only while running, at 30 frames a second at most, and writes nothing per frame", () => {
    expect(stage).toContain("if (!running) return;");
    expect(stage).toContain("const FRAME_MS = 1000 / 30;");
    expect(stage).toContain("cancelAnimationFrame(raf)");
    // The only requestAnimationFrame calls are the loop's own (the start and the tick's reschedule).
    expect((stage.match(/requestAnimationFrame\(/g) ?? []).length).toBe(2);
    // The tick moves the state machine and nothing else: no measuring, no painting.
    const tick = stage.slice(stage.indexOf("const tick = (now: number)"), stage.indexOf("raf = requestAnimationFrame(tick);\n    return"));
    expect(tick).not.toMatch(/getBoundingClientRect|getComputedStyle|\.style|innerHTML/);
  });

  it("only moves cheap properties: opacity, transform (translate, rotate, scale) and clip-path", () => {
    const blocks = [...keyframesCss.matchAll(/@keyframes (ht-[\w-]+) \{\n([\s\S]*?)\n\}\n/g)];
    expect(blocks.length).toBeGreaterThanOrEqual(24);
    const props = new Set<string>();
    for (const [, , body] of blocks) for (const m of body.matchAll(/^\s+([a-z-]+):/gm)) props.add(m[1]);
    for (const p of props) expect(["opacity", "transform", "translate", "rotate", "scale", "clip-path"]).toContain(p);
    // No animated filter, and the one filter in the stage (the soft glow under the mark) is static.
    expect(stageCss).not.toMatch(/backdrop-filter|mix-blend-mode/);
    expect(stageCss.match(/[^-]filter:/g)?.length).toBe(1);
    expect(stageCss).toMatch(/\.core__glow \{[^}]*filter: blur\(15px\);/);
  });

  it("mirrors the light for the other direction and runs the streaks the way the note goes", () => {
    expect(stageCss).toMatch(/\.handoff\[data-dir="rtl"\] \.handoff__trails \{\s*scale: -1 1;/);
    expect(stageCss).toMatch(/\.handoff\[data-dir="rtl"\] \{\s*--dir: -1;/);
    expect(keyframesCss).toContain("translate3d(calc(var(--dir) * -110%), 0, 0)");
  });

  it("keeps the pause button, the state machine, the caption and the step dots", () => {
    expect(stage).toContain("handoff__pause");
    expect(stage).toContain("HANDOFF_PHASES");
    expect(stage).toContain("handoffCaption(");
    expect(stage).toContain("handoff__steps");
    expect(stage).toContain("HANDOFF_PHASE_MS[clock.phase]");
  });

  it("hands every duration and delay to the CSS from handoffMotion.ts", () => {
    expect(stage).toContain("const STAGE_VARS = stageVars() as CSSProperties;");
    for (const name of ["--t-stagger", "--t-launch-save", "--t-run-save", "--t-head-save", "--t-run-resume", "--t-head-resume", "--t-morph", "--t-morph-delay", "--t-chip-exit", "--t-chip-land", "--t-land", "--t-glint", "--t-glint-delay"]) {
      expect(stageCss).toContain(`var(${name})`);
    }
    // The chips use the stage's layout numbers, not their own.
    expect(stageCss).toContain("--y: calc((var(--i) - 1.5) * var(--chip-pitch));");
  });

  it("leaves none of the dither demo behind", () => {
    for (const gone of ["ditherDemo", "ditherDemoCanvas", "ditherMarks", "ditherMask", "ditherTimeline", "hypherMarkShape"]) {
      expect(() => read(`./${gone}.ts`), gone).toThrow();
    }
    expect(stage).not.toMatch(/dither|DemoCanvas|DISSOLVE_VARS|staticFrame|handoff__canvas|handoff__fallback/);
    expect(css).not.toMatch(/chip-dissolve|chip-reform|handoff__canvas|handoff__fallback|--dm-/);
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
