import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_MARK_NAMES } from "./agentLogos";
import { AMBIENT_PACE, ITEM_RUN, LOOP_MS, STAGGER_MS, ambientName, conduitKeyframes } from "./conduitMotion";
import { LAYOUTS } from "./conduitGeometry";
import { LANDING_DOORS, LANDING_HANDOFF, LANDING_HERO, LANDING_LOOP, LANDING_TRUST } from "./landingCopy";
import { MARK_CLIPS } from "./hypherMarkMorph";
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

const AMBIENT_SLOTS = [0, 1] as const;

const INTRO_QUERY = "@media (scripting: enabled) and (prefers-reduced-motion: no-preference) {";

describe("hero demo: Conduit", () => {
  const stage = read("./MarketingHeroStage.tsx");
  const stageStart = css.indexOf('/* Hero "Conduit".');
  const stageEnd = css.indexOf("/* Centered section intro */");
  const stageCss = css.slice(stageStart, stageEnd);
  const handKeyframes = stageCss.slice(stageCss.indexOf("@keyframes cd-morph"));
  const generated = conduitKeyframes();

  it("is one stage with a wide band and a vertical conduit, and the stage's own CSS is in one place", () => {
    expect(stageStart).toBeGreaterThan(0);
    expect(stageEnd).toBeGreaterThan(stageStart);
    expect(landingPage).toContain("<MarketingHeroStage />");
    expect(stage).toContain("Object.values(LAYOUTS)");
    expect(Object.keys(LAYOUTS)).toEqual(["wide", "tall"]);
    // The scenes are scaled as wholes from the canvas they are drawn on, and the narrow one takes over below 880px.
    expect(stageCss).toContain(`aspect-ratio: ${LAYOUTS.wide.width} / ${LAYOUTS.wide.height};`);
    expect(stageCss).toContain(`tan(atan2(100cqw, ${LAYOUTS.wide.width}px))`);
    expect(stageCss).toContain(`tan(atan2(100cqw, ${LAYOUTS.tall.width}px))`);
    expect(stageCss).toContain(`height: calc(${LAYOUTS.tall.height}px * var(--s));`);
    expect(stageCss).toMatch(/@container \(max-width: 879px\) \{\s*\.cd-scene\[data-layout="wide"\] \{\s*display: none;/);
    expect(stageCss).toMatch(/\.cd-scene\[data-layout="tall"\] \{\s*display: block;/);
  });

  it("is hidden from assistive technology and replaced by one static description, with nothing that talks", () => {
    expect(stage).toContain('<div className="cd-scenes" aria-hidden="true">');
    expect(stage).toContain('<p className="sr-only">{DESCRIPTION}</p>');
    expect(stage).toContain("const DESCRIPTION = heroIllustrationDescription(DIRECTION.from, DIRECTION.to);");
    expect(stage).not.toMatch(/aria-live|role="(status|log|alert)"/);
    expect(stage).not.toMatch(/<noscript|aria-current|<ol/);
    // The light never takes the pointer or the focus.
    for (const selector of [".cd-streams", ".cd-chips", ".cd-mark", ".cd-air"]) {
      expect(stageCss).toMatch(new RegExp(`${selector.replace(".", "\\.")} \\{[^}]*pointer-events: none;`));
    }
  });

  it("has no visible words of its own: the agents, the commands, the chips and the mark's name are the demo's sample data", () => {
    for (const piece of ["{item.kind}", "{item.text}", "FROM.name", "FROM.save", "TO.name", "TO.resume", 'name="Hypher"']) expect(stage).toContain(piece);
    expect(stage).toContain('import { AGENTS, DEMO_DIRECTIONS, heroIllustrationDescription } from "./marketingHeroDemo";');
    // No claim in any string: no figures, no results, no recordings.
    for (const literal of stage.match(/"[^"\n]{3,}"/g) ?? []) expect(literal).not.toMatch(/\d+ ?%|benchmark|faster|recorded|recording|users?\b|teams?\b/i);
    // The caption under the stage is the page's, and says what the picture is.
    expect(landingPage).toContain("{LANDING_HERO.demoCaption}");
    expect(LANDING_HERO.demoCaption).toBe("Illustration of an explicit handoff. Not a recording. No code leaves the machine.");
  });

  it("is CSS and SVG only: no canvas, no WebGL, no frame loop, no timer, no measuring, no styling from script", () => {
    expect(stage).not.toMatch(/<canvas|getContext|webgl|WebGL/i);
    expect(stage).not.toMatch(/requestAnimationFrame|cancelAnimationFrame|setTimeout|setInterval|performance\.now/);
    expect(stage).not.toMatch(/getBoundingClientRect|getComputedStyle|ResizeObserver|\.style\b|setProperty|innerHTML/);
  });

  it("is pale air with the long-exposure palette, a fine grain, and the owner's photograph far behind", () => {
    for (const hex of ["#101710", "#1d2920", "#335368", "#40779a", "#4783ac", "#567b9b", "#688fb3", "#9cc4d7", "#d6e5e9", "#f2f5f7", "#da6849"]) {
      expect(stageCss.toLowerCase()).toContain(hex);
    }
    expect(stageCss).toContain("--stage-top: #f7f9fa;");
    expect(stageCss).toMatch(/\.cd-air__grain \{[^}]*var\(--grain\)/);
    const photo = /\.cd-air__photo \{[^}]*url\("(\/marketing\/visuals\/[\w-]+\.webp)"\)[^}]*opacity: ([\d.]+);/.exec(stageCss);
    expect(photo).not.toBeNull();
    expect(existsSync(path.resolve(__dirname, "../../../public", photo![1].slice(1)))).toBe(true);
    expect(Number(photo![2])).toBeLessThanOrEqual(0.25);
    // The hairline frame is the page's (.marketing-aperture); the stage adds none of its own.
    const frameStart = css.indexOf("/* The demo sits in a calm hairline frame");
    const aperture = css.slice(frameStart, css.indexOf(".marketing-hero__caption {", frameStart));
    expect(frameStart).toBeGreaterThan(0);
    expect(aperture).toMatch(/border: 1px solid var\(--m-line-strong\)/);
    expect(aperture).not.toMatch(/gradient|filter: blur|::before/);
  });

  it("reads the timetable from custom properties set once on the stage, and from the generated keyframes", () => {
    expect(stage).toContain("<style>{CSS_KEYFRAMES}</style>");
    expect(stage).toContain("const CSS_KEYFRAMES = conduitCss();");
    for (const name of ["--orb-clip", "--mark-clip", "--cd-pose", "--cd-loop", "--cd-stagger", "--cd-swift", "--box-w", "--box-h"]) {
      expect(stage).toContain(`"${name}"`);
      expect(stageCss).toContain(`var(${name})`);
    }
    expect(stage).toContain('"--orb-clip": MARK_CLIPS.orb');
    expect(stage).toContain('"--mark-clip": MARK_CLIPS.mark');
    expect(stage).toContain("ms(LOOP_MS)");
    expect(stage).toContain("ms(STAGGER_MS)");
  });

  it("uses every keyframe it has and none it has not (the generated ones and the hand-written ones)", () => {
    const defined = new Set([...Object.keys(generated), ...[...handKeyframes.matchAll(/@keyframes ([\w-]+)/g)].map((m) => m[1])]);
    // The CSS names the hand-written ones; the stage names the comets' (as custom properties, from conduitMotion).
    const referenced = new Set<string>([ITEM_RUN.a, ITEM_RUN.b]);
    for (const side of ["a", "b"] as const) {
      for (const pace of ["swift", "drift"] as const) AMBIENT_SLOTS.forEach((slot) => referenced.add(ambientName(side, pace, slot)));
    }
    for (const name of [...referenced]) referenced.add(`${name}-tail`);
    for (const m of stageCss.matchAll(/(?:animation(?:-name)?):\s*([^;]+);/g)) {
      const name = /(?:^|\s)(cd-[\w-]+)/.exec(m[1]);
      if (name) referenced.add(name[1]);
    }
    for (const name of referenced) expect(defined.has(name), `${name} is used but not defined`).toBe(true);
    for (const name of defined) expect(referenced.has(name), `${name} is defined but not used`).toBe(true);
  });

  it("only moves cheap properties: opacity, transform (translate, rotate, scale) and clip-path", () => {
    const allowed = ["opacity", "transform", "translate", "rotate", "scale", "clip-path"];
    const props = new Set<string>();
    const blocks = [...handKeyframes.matchAll(/@keyframes ([\w-]+) \{\n([\s\S]*?)\n\}\n/g)];
    expect(blocks.length).toBeGreaterThanOrEqual(12);
    for (const [, , body] of blocks) for (const m of body.matchAll(/^\s+([a-z-]+):/gm)) props.add(m[1]);
    for (const sheet of Object.values(generated)) for (const m of sheet.matchAll(/([a-z-]+): [^;]+;/g)) if (m[1] !== "animation-timing-function") props.add(m[1]);
    for (const p of props) expect(allowed, p).toContain(p);
    // No filter, mask or blend is ever animated; the stage's few filters are static (blurs, set once).
    expect(stageCss).not.toMatch(/backdrop-filter|mix-blend-mode|will-change: (filter|clip-path)/);
    for (const m of stageCss.matchAll(/filter: ([^;]+);/g)) expect(m[1]).toMatch(/^blur\([\d.]+px\)$/);
  });

  it("freezes every animation when it is off screen, in a background tab, paused, or with reduced motion", () => {
    expect(stage).toContain("const running = visible && pageVisible && !paused && !reducedMotion;");
    expect(stage).toContain('data-running={running ? "true" : "false"}');
    expect(stage).toContain('document.visibilityState !== "hidden"');
    expect(stage).toContain("new IntersectionObserver");
    expect(stage).toContain("observer.disconnect()");
    expect(stageCss).toMatch(
      /\.cd\[data-running="false"\] \*,\s*\.cd\[data-running="false"\] \*::before,\s*\.cd\[data-running="false"\] \*::after \{\s*animation-play-state: paused !important;/,
    );
    expect(stageCss).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.cd \*,\s*\.cd \*::before,\s*\.cd \*::after \{\s*animation-play-state: paused !important;/);
    // The server's first frame is a stopped one, so no script and no motion means nothing moves.
    expect(stage).toContain('data-running={running ? "true" : "false"}');
    expect(stage).toContain("const [visible, setVisible] = useState(false);");
  });

  it("starts every loop at the pose: all of them have an inline delay, and none waits to start", () => {
    for (const piece of ["itemDelayMs(index)", "ambientDelayMs(comet.pace, comet.step)", 'sharedDelayMs("core")', '"nodeA"', '"nodeB"', 'sharedDelayMs("pulse")', 'sharedDelayMs("entry")', 'sharedDelayMs("exit")']) {
      expect(stage).toContain(piece);
    }
    // The CSS never spells out a delay: every one is the pose, plus a whole number of staggers, so that every animation
    // in the stage turns over at the same instants (and a negative one: a fixed offset into its loop, never a wait).
    const loops = [...stageCss.matchAll(/animation:[^;]*infinite[^;]*;/g)].map((m) => m[0]);
    expect(loops.length).toBeGreaterThanOrEqual(15);
    for (const decl of loops) {
      const outside = decl.replace(/\([^()]*(?:\([^()]*\)[^()]*)*\)/g, "");
      expect(outside.match(/-?\d+ms/g) ?? [], decl).toEqual([]);
    }
    const delays = [...stageCss.matchAll(/calc\(var\(--cd-pose\) \* -1(?: - (\d+)ms)?\)/g)];
    expect(delays.length).toBeGreaterThanOrEqual(15);
    for (const m of delays) expect(Number(m[1] ?? 0) % STAGGER_MS, m[0]).toBe(0);
    for (const m of stageCss.matchAll(/animation-delay: ([^;]+);/g)) expect(m[1] === "inherit" || m[1].startsWith("calc(var(--cd-pose) * -1"), m[1]).toBe(true);
  });

  it("repeats without a seam: every period in the CSS divides the loop", () => {
    const loop = LOOP_MS;
    for (const m of stageCss.matchAll(/calc\(var\(--cd-loop\) \/ (\d+)\)/g)) expect(loop % Number(m[1])).toBe(0);
    expect(LOOP_MS % STAGGER_MS).toBe(0);
    for (const { periodMs } of Object.values(AMBIENT_PACE)) expect(LOOP_MS % periodMs).toBe(0);
  });

  it("shows a still frame by default (no script, reduced motion): the finished mark, nothing hidden, no orb", () => {
    expect(stage).toContain("const [seen, setSeen] = useState(false);");
    // Everything that makes the mark an orb, or hides a layer until the intro has played, is inside one query.
    const still = withoutBlocks(withoutBlocks(stageCss, INTRO_QUERY), "@keyframes cd-morph");
    expect(still).not.toMatch(/data-intro/);
    expect(still).not.toMatch(/clip-path: var\(--orb-clip\)/);
    expect(still).toMatch(/\.cd-mark__clip \{[^}]*clip-path: var\(--mark-clip\);/);
    expect(still).toMatch(/\.cd-mark__glow::before \{[^}]*clip-path: var\(--mark-clip\);/);
    // And the query says scripting is on and motion is welcome.
    expect(stageCss).toContain(INTRO_QUERY);
    expect(stageCss).toMatch(/\.cd\[data-intro="wait"\] \.cd-mark__clip \{\s*clip-path: var\(--orb-clip\);/);
  });

  it("has a pause button, because the picture moves for longer than five seconds, and none where nothing moves", () => {
    expect(stage).toContain('className="cd-pause"');
    expect(stage).toContain('aria-label={paused ? "Play animation" : "Pause animation"}');
    expect(stage.match(/<button/g)).toHaveLength(1);
    expect(stage).toContain("{reducedMotion ? null : (");
    expect(stageCss).toMatch(/@media \(scripting: none\), \(prefers-reduced-motion: reduce\) \{\s*\.cd-pause \{\s*display: none;/);
    expect(stageCss).toMatch(/\.cd-pause:focus-visible \{\s*outline: 2px solid var\(--m-accent\);/);
    expect(stageCss).toMatch(/\.cd-pause \{[^}]*width: 30px;[^}]*height: 30px;/);
  });

  it("morphs the orb into the mark once, with a clip-path both paths of which have the mark's commands", () => {
    expect(handKeyframes).toMatch(/@keyframes cd-morph \{\s*from \{\s*clip-path: var\(--orb-clip\);\s*\}\s*to \{\s*clip-path: var\(--mark-clip\);\s*\}\s*\}/);
    expect(stageCss).toMatch(/\.cd\[data-intro="play"\] \.cd-mark__clip \{\s*animation: cd-morph 1250ms var\(--cd-io\) both;/);
    expect(MARK_CLIPS.orb).toMatch(/^path\("M[^"]+Z"\)$/);
    expect(MARK_CLIPS.mark).toMatch(/^path\("M[^"]+Z"\)$/);
    // It plays when the stage is first seen, then stays the mark: no loop, no repeat.
    expect(stage).toContain('data-intro={seen ? "play" : "wait"}');
    expect(stage).toContain("if (on) setSeen(true);");
    const morph = /cd-morph (\d+)ms/.exec(stageCss)![1];
    const flash = /\.cd-mark__flash \{\s*animation: cd-flash (\d+)ms ease-out (\d+)ms both;/.exec(stageCss)!;
    expect(stageCss).not.toMatch(/cd-morph [^;]*infinite/);
    // A white flash covers the middle of the morph, so a browser that cannot interpolate clip-path still reads as intentional.
    const peak = Number(flash[2]) + 0.3 * Number(flash[1]);
    expect(Math.abs(peak - Number(morph) / 2)).toBeLessThan(80);
    expect(handKeyframes).toMatch(/@keyframes cd-flash \{\s*0% \{\s*opacity: 0;\s*\}\s*30% \{\s*opacity: 0\.95;/);
  });

  it("lets a light run along its lane by transform alone: translate to follow the curve, rotate to lean along it", () => {
    for (const name of [ITEM_RUN.a, ITEM_RUN.b, ambientName("a", "swift", 0), ambientName("b", "drift", 1)]) {
      for (const m of generated[name].matchAll(/^\s+[\d.]+% \{ ([^}]*) \}/gm)) expect(m[1]).toMatch(/translate: calc\(.+rotate: atan2\(/);
    }
    expect(stageCss).toMatch(/\.cd-run \{[^}]*will-change: transform, opacity;/);
    expect(stageCss).toMatch(/\.cd-tail \{[^}]*animation-name: var\(--tail-run\);[^}]*animation-duration: inherit;[^}]*animation-delay: inherit;/);
    expect(stageCss).toMatch(/\.cd-run \{[^}]*animation-name: var\(--run\);[^}]*animation-duration: var\(--dur\);/);
  });

  it("is a bow-tie of ribbons that gather into the mark and fan out of it, from one set of paths per stream", () => {
    expect(stage).toContain("crescentPath(stream.curve, stream.length");
    expect(stage).toContain("RIBBONS.map");
    expect(stage).toContain("HAZE.map");
    expect(stage).toContain('className="cd-ribbons"');
    expect(stage).toContain('className="cd-haze"');
    // Static: nothing in the ribbons' own markup moves except the breathing of their opacity.
    expect(stageCss).toMatch(/\.cd-ribbons \{[^}]*animation: cd-breathe var\(--cd-swift\) linear calc\(var\(--cd-pose\) \* -1\) infinite both;/);
  });

  it("lights the mark with a fan converging on one point, a sweep, filaments and a hot core, and turns only the core on the tall layout", () => {
    for (const cls of ["cd-fill__fan", "cd-fill__ember", "cd-fill__sweep", "cd-fill__streak", "cd-core__hot", "cd-core__thread", "cd-core__fan"]) expect(stage).toContain(cls);
    expect(stageCss).toMatch(/\.cd-fill__fan \{[^}]*conic-gradient\(/);
    expect(stageCss).toMatch(/\.cd-core-frame \{[^}]*rotate: var\(--crot\);/);
    expect(LAYOUTS.wide.core.rotation).toBe(0);
    expect(LAYOUTS.tall.core.rotation).toBe(90);
    expect(stage).toContain('"--crot": `${layout.core.rotation}deg`');
    expect(generated["cd-core"]).toContain("var(--cu)");
  });

  it("leaves the pale, the dark and the hot where the photographs have them", () => {
    expect(stageCss).toMatch(/\.cd-core__hot \{[^}]*rgba\(218, 104, 73/);
    expect(stageCss).toMatch(/\.cd-fill__dark \{[^}]*rgba\(16, 23, 16/);
    expect(stageCss).toMatch(/\.cd-fill__base \{[^}]*#4684ae/);
  });

  it("uses the agents' own marks and Geist for everything it says", () => {
    expect(stage).toContain('import { AgentMark } from "./agentLogos";');
    expect(stage).toContain("<AgentMark name={name} className=\"cd-node__logo\" />");
    expect(stageCss).toMatch(/\.cd-label__cmd \{[^}]*font-family: var\(--font-mono\);/);
    expect(stageCss).toMatch(/\.cd-chip__kind \{[^}]*font-family: var\(--font-mono\);/);
    expect(stageCss).not.toMatch(/font-family: (?!var\(--font-mono\))/);
  });

  it("leaves none of the earlier demos behind: no phase machine, no step dots, no trails, no dither", () => {
    for (const gone of ["handoffMotion", "lightTrails", "ditherDemo", "ditherDemoCanvas", "ditherMarks", "ditherMask", "ditherTimeline", "hypherMarkShape"]) {
      expect(() => read(`./${gone}.ts`), gone).toThrow();
      expect(() => read(`./${gone}.test.ts`), gone).toThrow();
    }
    expect(stage).not.toMatch(/HANDOFF_PHASE|handoffCaption|data-phase|data-dir|DemoPhase|handoff__|dither|DemoCanvas/);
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
