import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_MARK_NAMES } from "./agentLogos";
import { LANDING_DOORS, LANDING_HANDOFF, LANDING_HERO, LANDING_LOOP, LANDING_TRUST } from "./landingCopy";
import { compileDemoNote, DEMO_TREE } from "./marketingHeroDemo";
import { durationMs, FLOW, FLOW_NAME, LANES, MARK_BOX, periodOf, ribbonCss, SKEW_TRANSFORM } from "./ribbonGeometry";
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

/** A keyframe set's first offset. */
function offsetOf(sheet: string): number {
  return Number(/from \{ stroke-dashoffset: (-?[\d.]+); \}/.exec(sheet)![1]);
}

/** WCAG 2.x relative luminance and contrast ratio, for the stage's own tokens. */
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(n >> 16) + 0.7152 * linear((n >> 8) & 255) + 0.0722 * linear(n & 255);
}
function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

describe("hero demo: Ribbon, in one colour", () => {
  const stage = read("./MarketingHeroStage.tsx");
  const stageStart = css.indexOf('/* Hero "Ribbon".');
  const stageEnd = css.indexOf("/* Centered section intro */");
  const stageCss = css.slice(stageStart, stageEnd);
  /** The stage's tokens: the one rule where a colour is written down. */
  const tokenRule = /\n\.rb \{([^}]*)\}/.exec(stageCss)![1];
  const token = (name: string) => new RegExp(`--rb-${name}: ([^;]+);`).exec(tokenRule)?.[1];

  it("is one stage, and the stage's own CSS is in one place", () => {
    expect(stageStart).toBeGreaterThan(0);
    expect(stageEnd).toBeGreaterThan(stageStart);
    expect(landingPage).toContain("<MarketingHeroStage />");
    expect(stage.match(/export function MarketingHeroStage/g)).toHaveLength(1);
    expect(stageCss.match(/@keyframes/g)).toBeNull();
  });

  it("is a calm dark stage that scales with its frame: up to 760px of mark where there is room, and taller on a phone", () => {
    expect(stageCss).toMatch(/\.rb \{[^}]*--rb-stage: #0b0c0e;[^}]*container-type: inline-size;[^}]*background: var\(--rb-stage\);/);
    // Phone first, then two steps up, by the stage's own width.
    expect(stageCss).toMatch(/\.rb-stage \{[^}]*--rb-mark: calc\(100cqw - 48px\);[^}]*aspect-ratio: 1;/);
    expect(stageCss).toMatch(/@container \(min-width: 480px\) \{\s*\.rb-stage \{[^}]*--rb-mark: 72cqw;[^}]*aspect-ratio: 4 \/ 3;/);
    expect(stageCss).toMatch(/@container \(min-width: 640px\) \{\s*\.rb-stage \{[^}]*--rb-mark: min\(760px, 58cqw\);[^}]*aspect-ratio: 1104 \/ 500;/);
    expect(stageCss).toMatch(/\.rb-figure \{\s*width: var\(--rb-mark\);/);
    expect(stageCss).toMatch(/\.rb-mark \{[^}]*width: 100%;[^}]*height: auto;/);
    // The type steps down a size on a narrow stage.
    expect(stageCss).toMatch(/\.rb-stage \{[^}]*--rb-name: 15px;[^}]*--rb-cmd: 11px;[^}]*--rb-note: 10px;/);
    expect(stageCss).toMatch(/@container \(min-width: 480px\) \{\s*\.rb-stage \{[^}]*--rb-name: 16px;[^}]*--rb-cmd: 12px;[^}]*--rb-note: 11px;/);
    // The hairline frame and its rounded clip are the page's (.marketing-aperture); the stage adds none of its own.
    const frameStart = css.indexOf("/* The demo sits in a calm hairline frame");
    const aperture = css.slice(frameStart, css.indexOf(".marketing-hero__caption {", frameStart));
    expect(frameStart).toBeGreaterThan(0);
    expect(aperture).toMatch(/overflow: hidden;/);
    expect(aperture).toMatch(/border: 1px solid var\(--m-line-strong\)/);
    expect(aperture).toMatch(/border-radius: 26px;/);
    expect(aperture).not.toMatch(/gradient|filter: blur|::before/);
    expect(stageCss).not.toMatch(/gradient|box-shadow|border: [1-9]/);
  });

  it("is hidden from assistive technology and replaced by one static description, with nothing that talks", () => {
    expect(stage).toContain('<div className="rb-stage" aria-hidden="true">');
    expect(stage).toContain('<p className="sr-only">{DESCRIPTION}</p>');
    expect(stage).toContain("const DESCRIPTION = heroIllustrationDescription(DIRECTION.from, DIRECTION.to);");
    expect(stage.match(/aria-hidden/g)).toHaveLength(1);
    expect(stage.match(/className="sr-only"/g)).toHaveLength(1);
    expect(stage).not.toMatch(/aria-live|role="(status|log|alert)"/);
    expect(stage).not.toMatch(/<noscript|aria-current|<ol|<title|<desc|aria-label="[^"{]/);
  });

  it("has no visible words of its own: the agents, the commands and the branch are the demo's sample data", () => {
    for (const piece of ["FROM.name", "FROM.save", "TO.name", "TO.resume", "DEMO_TREE.branch", "DEMO_TREE.commit"]) expect(stage).toContain(piece);
    expect(stage).toContain('import { AGENTS, DEMO_DIRECTIONS, DEMO_TREE, heroIllustrationDescription } from "./marketingHeroDemo";');
    expect(stage).toContain("const META = `Handoff · ${DEMO_TREE.branch} @ ${DEMO_TREE.commit}`;");
    expect(stage).toContain("const FROM = AGENTS[DIRECTION.from];");
    expect(stage).toContain("const TO = AGENTS[DIRECTION.to];");
    // Upper case is the stylesheet's, so the sample data stays as it is written.
    expect(stageCss).toMatch(/\.rb-meta \{[^}]*font-family: var\(--font-mono\);[^}]*letter-spacing: 0\.14em;[^}]*text-transform: uppercase;/);
    // The only other words are the button's. No claim in any string: no figures, no results, no recordings.
    expect(stage.match(/\{paused \? "Play" : "Pause"\}/g)).toHaveLength(1);
    for (const literal of stage.match(/"[^"\n]{3,}"/g) ?? []) expect(literal).not.toMatch(/\d+ ?%|benchmark|faster|recorded|recording|users?\b|teams?\b/i);
    // The caption under the stage is the page's, and says what the picture is.
    expect(landingPage).toContain("{LANDING_HERO.demoCaption}");
    expect(LANDING_HERO.demoCaption).toBe("Illustration of an explicit handoff. Not a recording. No code leaves the machine.");
  });

  it("is CSS and SVG only: no canvas, no WebGL, no frame loop, no timer, no measuring, no styling from script", () => {
    expect(stage).not.toMatch(/<canvas|getContext|webgl|WebGL/i);
    expect(stage).not.toMatch(/requestAnimationFrame|cancelAnimationFrame|setTimeout|setInterval|performance\.now/);
    expect(stage).not.toMatch(/getBoundingClientRect|getComputedStyle|ResizeObserver|\.style\b|setProperty|innerHTML|\.animate\(|getAnimations/);
    expect(stage).not.toMatch(/framer-motion|from "motion/);
    expect(stage).not.toMatch(/<image|<img|<foreignObject|backgroundImage|\.(webp|png|jpe?g|avif)/i);
  });

  it("draws the supplied mark, not a copy, and cuts the bridge out with a mask, so the stage shows through", () => {
    expect(stage).toContain('import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";');
    expect(stage).toContain("viewBox={HYPHER_MARK_VIEWBOX}");
    expect(stage.match(/d=\{HYPHER_MARK_PATH\}/g)).toHaveLength(1);
    expect(stage).not.toMatch(/\bd="[MmLl]/);
    // The mark in white, then the bridge's interior and the gaps in black: what the mask hides is transparent.
    const mask = /<mask id="rb-cut"[^>]*>([\s\S]*?)<\/mask>/.exec(stage)![1];
    expect(mask.indexOf("HYPHER_MARK_PATH")).toBeLessThan(mask.indexOf("BRIDGE"));
    expect(mask.indexOf("BRIDGE")).toBeLessThan(mask.indexOf("GAPS.map"));
    expect(mask).toContain('<path d={HYPHER_MARK_PATH} fill="#fff" />');
    expect(mask).toContain('<rect {...BRIDGE} fill="#000" />');
    expect(mask).toContain('<rect key={gap.y} {...gap} fill="#000" />');
    expect(stage).toContain('<rect className="rb-body" {...PAINT} mask="url(#rb-cut)" />');
    expect(stage).toContain('<mask id="rb-cut" maskUnits="userSpaceOnUse" {...PAINT}>');
    // Nothing is painted in the stage's colour to look like a cut-out: the only colours in the markup are the mask's.
    expect(stage.match(/fill="#fff"/g)).toHaveLength(1);
    expect([...stage.matchAll(/#[0-9a-f]{3,6}\b/gi)].map((m) => m[0])).toEqual(["#fff", "#000", "#000"]);
    expect(stage).not.toMatch(/--rb-stage|backgroundColor/);
    expect(stageCss).toMatch(/\.rb-body \{\s*fill: var\(--rb-ink\);/);
  });

  it("runs five lanes through the bridge, clipped to it by an upright clip, in a group skewed by 23 degrees", () => {
    expect(stage).toMatch(/<clipPath id="rb-bridge">\s*<rect \{\.\.\.CLIP\} \/>\s*<\/clipPath>/);
    // The clip is on the outer group, and the skew on the one inside it: the ends of the bridge stay upright.
    const outer = stage.indexOf('<g clipPath="url(#rb-bridge)">');
    const skewed = stage.indexOf('<g\n          className="rb-flow"\n          transform={SKEW_TRANSFORM}');
    expect(outer).toBeGreaterThan(0);
    expect(skewed).toBeGreaterThan(outer);
    expect(stage.match(/transform=/g)).toHaveLength(1);
    expect(stage.match(/clipPath=/g)).toHaveLength(1);
    expect(stage).toContain("strokeWidth={round(LANE_HEIGHT)}");
    expect(stage).toContain("{LANES.map((lane) => (");
    expect(stage.match(/<line\b/g)).toHaveLength(1);
    for (const piece of ["x1={LINE.x1}", "x2={LINE.x2}", "y1={lane.y}", "y2={lane.y}", "strokeDasharray={DASHARRAY}", "strokeDashoffset={FLOW.offset}"]) expect(stage).toContain(piece);
    expect(LANES).toHaveLength(5);
    expect(SKEW_TRANSFORM).toBe("skewX(-23)");
    // Particles are cut square, whichever way they lean.
    expect(stage).not.toMatch(/strokeLinecap/);
    expect(stage).toContain(
      'import { BRIDGE, CLIP, DASHARRAY, FLOW, FLOW_NAME, GAPS, LANES, LANE_HEIGHT, LINE, PAINT, SKEW_TRANSFORM, durationMs, ribbonCss, round } from "./ribbonGeometry";',
    );
  });

  it("draws the mark and the particles in one light ink, with square ends, and keeps every colour in a token on the stage", () => {
    // Four colours, written once, in the stage's token rule: the stage, the ink, and two light greys for the words.
    expect(token("stage")).toBe("#0b0c0e");
    expect(token("ink")).toBe("#f4f4f2");
    expect(token("text")).toBe("#d6d7da");
    expect(token("muted")).toBe("#a3a5ab");
    expect(token("focus")).toBe("var(--rb-ink)");
    expect([...tokenRule.matchAll(/--rb-[a-z]+:/g)].map((m) => m[0])).toEqual(["--rb-stage:", "--rb-ink:", "--rb-text:", "--rb-muted:", "--rb-focus:"]);
    // Everything else reads a token: no colour literal anywhere else in the stage's CSS, none of the page's light tokens.
    const rest = stageCss.replace(tokenRule, "").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(rest).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(|(?<![\w-])(?:white|black)(?![\w-])|--m-/i);
    expect(rest).toMatch(/\.rb-body \{\s*fill: var\(--rb-ink\);/);
    expect(rest).toMatch(/\.rb-line \{[^}]*fill: none;[^}]*stroke: var\(--rb-ink\);[^}]*stroke-linecap: butt;/);
    expect(rest).not.toMatch(/stroke-linecap: (round|square)/);
    // One colour: no ember, no accent, no second stroke.
    expect(rest).not.toMatch(/ember|accent|--rb-line--|\.rb-line--/i);
    expect(stage).not.toMatch(/ember|tone|accent/i);
    expect(stageCss.match(/\bstroke: /g)).toHaveLength(1);
  });

  it("is near-black, not black, and its words, button and focus ring are readable on it", () => {
    const stageColour = token("stage")!;
    expect(stageColour).not.toBe("#000");
    expect(luminance(stageColour)).toBeLessThan(0.01);
    expect(luminance(token("ink")!)).toBeGreaterThan(0.85);
    // WCAG AA for text is 4.5 to 1, and 3 to 1 for the focus ring.
    expect(contrast(token("text")!, stageColour)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("muted")!, stageColour)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("ink")!, stageColour)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("muted")!, stageColour)).toBeGreaterThanOrEqual(7);
    // The words are lighter greys than the mark, so the mark stays the brightest thing on the stage.
    expect(luminance(token("text")!)).toBeLessThan(luminance(token("ink")!));
    expect(luminance(token("muted")!)).toBeLessThan(luminance(token("text")!));
    // The meta line, the commands and the button are the muted grey; the names are the lighter one.
    expect(stageCss).toMatch(/\.rb-meta \{[^}]*color: var\(--rb-muted\);/);
    expect(stageCss).toMatch(/\.rb-label__cmd \{[^}]*color: var\(--rb-muted\);/);
    expect(stageCss).toMatch(/\.rb-label__name \{[^}]*color: var\(--rb-text\);/);
    expect(stageCss).toMatch(/\.rb-pause \{[^}]*color: var\(--rb-muted\);/);
    expect(stageCss).toMatch(/\.rb-pause:hover \{\s*color: var\(--rb-ink\);/);
    expect(stageCss).toMatch(/\.rb-pause:focus-visible \{\s*outline: 2px solid var\(--rb-focus\);/);
    expect(contrast(token("ink")!, stageColour)).toBeGreaterThanOrEqual(3);
  });

  it("reads the keyframes and duration from the generated timetable, set once on the group the lines are in", () => {
    expect(stage).toContain("<style>{CSS_KEYFRAMES}</style>");
    expect(stage).toContain("const CSS_KEYFRAMES = ribbonCss();");
    expect(stage.match(/"--run"/g)).toHaveLength(1);
    expect(stage).toContain('style={{ "--run": FLOW_NAME, "--dur": `${durationMs()}ms` } as CSSProperties}');
    expect(stageCss).toMatch(/\.rb-line \{[^}]*animation-name: var\(--run\);[^}]*animation-duration: var\(--dur\);[^}]*animation-timing-function: linear;[^}]*animation-iteration-count: infinite;/);
    // One duration, the period over the speed, and a steady conveyor: linear, never eased.
    expect(durationMs()).toBe(Math.round((periodOf(FLOW.pattern) / FLOW.speed) * 1000));
    expect(stageCss).not.toMatch(/cubic-bezier|steps\(|alternate|animation-delay|animation-fill-mode|animation-timing-function: (?!linear)/);
  });

  it("uses the keyframes it has and none it has not", () => {
    // The stage names its keyframes (--run), and the CSS names nothing else.
    for (const m of stageCss.matchAll(/animation(?:-name)?:\s*([^;]+);/g)) expect(m[1], m[0]).toBe("var(--run)");
    expect(ribbonCss().match(/@keyframes ([\w-]+)/g)).toEqual([`@keyframes ${FLOW_NAME}`]);
    expect(FLOW_NAME).toBe("rb-flow");
  });

  it("only moves one cheap thing: stroke-dashoffset, and it is one motion for all five lanes", () => {
    const props = [...ribbonCss().matchAll(/([a-z-]+): [^;]+;/g)].map((m) => m[1]);
    expect(props).toEqual(["stroke-dashoffset", "stroke-dashoffset"]);
    // From the offset to one period further on: the same motion on every lane, so the columns stay where they are.
    expect(offsetOf(ribbonCss()) - Number(/to \{ stroke-dashoffset: (-?[\d.]+); \}/.exec(ribbonCss())![1])).toBe(periodOf(FLOW.pattern));
    // Nothing else animates or transitions but the pause button's colour, and nothing is filtered, masked or blended in motion.
    expect(stageCss.match(/transition:/g)).toHaveLength(1);
    expect(stageCss).toMatch(/\.rb-pause \{[^}]*transition: color 200ms ease;/);
    expect(stageCss).not.toMatch(/backdrop-filter|mix-blend-mode|filter:|will-change/);
  });

  it("freezes every animation when it is off screen, in a background tab, paused, or with reduced motion", () => {
    expect(stage).toContain("const running = visible && pageVisible && !paused && !reducedMotion;");
    expect(stage).toContain('data-running={running ? "true" : "false"}');
    expect(stage).toContain('document.visibilityState !== "hidden"');
    expect(stage).toContain("new IntersectionObserver");
    expect(stage).toContain("observer.disconnect()");
    expect(stage).toContain('window.matchMedia("(prefers-reduced-motion: reduce)")');
    expect(stageCss).toMatch(/\.rb\[data-running="false"\] \.rb-line \{\s*animation-play-state: paused;/);
    expect(stageCss).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.rb \.rb-line \{\s*animation-play-state: paused;/);
    // The server's first frame is a stopped one, so no script and no motion means nothing moves.
    expect(stage).toContain("const [visible, setVisible] = useState(false);");
  });

  it("stands still by default (no script, reduced motion) at the first frame: every line at the offset, nothing hidden, no intro", () => {
    // A paused animation with no delay holds its first keyframe, which is the offset, which is the markup's.
    expect(offsetOf(ribbonCss())).toBe(FLOW.offset);
    expect(stage).toContain("strokeDashoffset={FLOW.offset}");
    expect(stageCss).not.toMatch(/animation-delay|data-intro|opacity|visibility/);
    expect(stage).not.toMatch(/data-intro|setSeen|\bseen\b/);
  });

  it("has a pause button, because the picture moves for longer than five seconds, and none where nothing moves", () => {
    expect(stage).toContain('className="rb-pause"');
    expect(stage).toContain('aria-label={paused ? "Play animation" : "Pause animation"}');
    expect(stage.match(/<button/g)).toHaveLength(1);
    expect(stage).toContain("{reducedMotion ? null : (");
    expect(stageCss).toMatch(/@media \(scripting: none\), \(prefers-reduced-motion: reduce\) \{\s*\.rb-pause \{\s*display: none;/);
    expect(stageCss).toMatch(/\.rb-pause \{[^}]*position: absolute;[^}]*min-width: 44px;[^}]*min-height: 44px;/);
    expect(stageCss).toMatch(/@container \(min-width: 640px\) \{\s*\.rb-pause \{\s*right: 20px;\s*bottom: 18px;/);
  });

  it("puts each agent's name and command under its block, and nothing under the bridge: the blocks' centres are 15.4% and 81.1% of the mark", () => {
    expect(stage).toContain('<Label side="from" name={FROM.name} command={FROM.save} />');
    expect(stage).toContain('<Label side="to" name={TO.name} command={TO.resume} />');
    expect(stage.match(/<Label /g)).toHaveLength(2);
    expect(stageCss).toMatch(/\.rb-label \{[^}]*grid-area: 1 \/ 1;[^}]*position: relative;[^}]*left: 15\.4%;[^}]*translate: -50% 0;/);
    expect(stageCss).toMatch(/\.rb-label--to \{\s*left: 81\.1%;/);
    expect(stageCss.match(/\.rb-label--[a-z]+ \{/g)).toEqual([".rb-label--to {"]);
    expect(stageCss).toMatch(/\.rb-labels \{[^}]*margin-top: max\(16px, calc\(var\(--rb-mark\) \* 0\.042\)\);/);
    // The blocks' own centres, in the mark's units: the left block is x 0 to 122, the right one runs 247 to about 395.
    expect(Math.abs(61 / MARK_BOX.width - 0.154)).toBeLessThan(0.001);
    expect(Math.abs(322 / MARK_BOX.width - 0.811)).toBeLessThan(0.002);
  });

  it("says everything in the site's own fonts: Geist in sans for the name, mono for the commands and the meta line", () => {
    expect(stageCss).toMatch(/\.rb-label__name \{[^}]*font-family: var\(--font-sans\);[^}]*font-size: var\(--rb-name\);[^}]*font-weight: 500;/);
    expect(stageCss).toMatch(/\.rb-label__cmd \{[^}]*font-family: var\(--font-mono\);[^}]*font-size: var\(--rb-cmd\);/);
    expect(stageCss).toMatch(/\.rb-meta \{[^}]*position: absolute;[^}]*left: 16px;[^}]*top: 16px;/);
    expect(stageCss).toMatch(/@container \(min-width: 640px\) \{\s*\.rb-meta \{\s*left: 28px;\s*top: 24px;/);
    for (const m of stageCss.matchAll(/font-family: ([^;]+);/g)) expect(m[1]).toMatch(/^var\(--font-(sans|mono)\)$/);
    expect(stage).not.toMatch(/next\/font|@import|<link/);
  });

  it("leaves none of the earlier demos behind: no Warp (photos, canvas, field), no Conduit, no phase machine, no step dots, no trails, no dither", () => {
    for (const gone of ["warpField", "warpCanvas", "conduitMotion", "conduitGeometry", "hypherMarkMorph", "handoffMotion", "lightTrails", "ditherDemo", "ditherDemoCanvas", "ditherMarks", "ditherMask", "ditherTimeline", "hypherMarkShape"]) {
      expect(() => read(`./${gone}.ts`), gone).toThrow();
      expect(() => read(`./${gone}.test.ts`), gone).toThrow();
    }
    expect(() => read("./WarpStill.tsx")).toThrow();
    for (const photo of ["field-left", "field-left-640", "field-right", "field-right-640"]) {
      expect(existsSync(path.resolve(__dirname, `../../../public/marketing/visuals/${photo}.webp`)), photo).toBe(false);
    }
    expect(stage).not.toMatch(/warp|WarpStill|field-left|field-right|conduit|HANDOFF_PHASE|handoffCaption|data-phase|data-dir|DemoPhase|handoff__|dither|DemoCanvas|MARK_CLIPS|AgentMark/i);
    expect(css).not.toMatch(/\.wp(\[|-|\s*\{)|Hero "Warp"|@keyframes wp-|--wp-/);
    expect(css).not.toMatch(/\.cd(\[|-|\s*\{)|@keyframes cd-|Hero "Conduit"|--orb-clip|--mark-clip/);
    expect(css).not.toMatch(/\.handoff(\[|__|\s*\{)|data-phase|ht-clip|ht-flash|@keyframes ht-|@keyframes caption-in|chip-dissolve|chip-reform|--dm-/);
    expect(read("./marketingHeroDemo.ts")).not.toMatch(/HANDOFF_PHASE|HandoffPhase|handoffCaption|CHIP_NEAR_PCT|CHIP_FAR_PCT|CHIP_PITCH_PX/);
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
