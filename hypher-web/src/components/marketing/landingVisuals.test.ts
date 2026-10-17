import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { AGENT_MARK_NAMES } from "./agentLogos";
import { LANDING_DOORS, LANDING_HANDOFF, LANDING_HERO, LANDING_LOOP, LANDING_TRUST } from "./landingCopy";
import { MarketingHeroStage } from "./MarketingHeroStage";
import { compileDemoNote, DEMO_BEATS, DEMO_CARRIED, DEMO_DIRECTIONS, DEMO_TREE, heroIllustrationDescription } from "./marketingHeroDemo";
import { BRIDGE, GLOW_PASSES, MARK_BOX, MOUTH, PALETTE, PHOTOS, RGB, stillFrame } from "./warpField";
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

const [{ from: AGENT_FROM, to: AGENT_TO }] = DEMO_DIRECTIONS;

const read = (file: string) => readFileSync(path.resolve(__dirname, file), "utf8");

/** Width and height of a WebP, from its header. */
function webpSize(file: string): { width: number; height: number } {
  const b = readFileSync(file);
  expect(b.toString("ascii", 0, 4)).toBe("RIFF");
  expect(b.toString("ascii", 8, 12)).toBe("WEBP");
  const kind = b.toString("ascii", 12, 16);
  if (kind === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  if (kind === "VP8L") {
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (kind === "VP8X") return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
  throw new Error(`unknown WebP chunk ${kind}`);
}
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

describe("hero demo: Warp", () => {
  const stage = read("./MarketingHeroStage.tsx");
  const still = read("./WarpStill.tsx");
  const canvas = read("./warpCanvas.ts");
  const field = read("./warpField.ts");
  const stageStart = css.indexOf('/* Hero "Warp".');
  const stageEnd = css.indexOf("/* Centered section intro */");
  const stageCss = css.slice(stageStart, stageEnd);
  const html = renderToStaticMarkup(createElement(MarketingHeroStage));

  it("is one stage, and the stage's own CSS is in one place", () => {
    expect(stageStart).toBeGreaterThan(0);
    expect(stageEnd).toBeGreaterThan(stageStart);
    expect(landingPage).toContain("<MarketingHeroStage />");
    expect(stage.match(/export function MarketingHeroStage/g)).toHaveLength(1);
    expect(html.match(/class="wp"/g)).toHaveLength(1);
    expect(stageCss.match(/@keyframes/g)).toBeNull();
  });

  it("is a calm white stage that scales with its frame: up to 760px of mark where there is room, and taller on a phone", () => {
    expect(stageCss).toMatch(/\.wp \{[^}]*--wp-stage: #fff;[^}]*container-type: inline-size;[^}]*background: var\(--wp-stage\);/);
    // Phone first, then two steps up, by the stage's own width.
    expect(stageCss).toMatch(/\.wp-stage \{[^}]*--wp-mark: calc\(100cqw - 48px\);[^}]*aspect-ratio: 1;/);
    expect(stageCss).toMatch(/@container \(min-width: 480px\) \{\s*\.wp-stage \{[^}]*--wp-mark: 72cqw;[^}]*aspect-ratio: 4 \/ 3;/);
    expect(stageCss).toMatch(/@container \(min-width: 640px\) \{\s*\.wp-stage \{[^}]*--wp-mark: min\(760px, 58cqw\);[^}]*aspect-ratio: 1104 \/ 500;/);
    expect(stageCss).toMatch(/\.wp-figure \{\s*width: var\(--wp-mark\);/);
    // The picture's box is the mark's own: its viewBox is 397 by 84.
    expect(HYPHER_MARK_VIEWBOX).toBe("0 0 397 84");
    expect(stageCss).toMatch(/\.wp-mark \{[^}]*position: relative;[^}]*width: 100%;[^}]*aspect-ratio: 397 \/ 84;/);
    // The type steps down a size on a narrow stage, and one more on the narrowest.
    expect(stageCss).toMatch(/\.wp-stage \{[^}]*--wp-name: 15px;[^}]*--wp-cmd: 11px;[^}]*--wp-note: 10px;/);
    expect(stageCss).toMatch(/@container \(min-width: 480px\) \{\s*\.wp-stage \{[^}]*--wp-name: 16px;[^}]*--wp-cmd: 12px;[^}]*--wp-note: 11px;/);
    expect(stageCss).toMatch(/@container \(max-width: 339px\) \{\s*\.wp-stage \{[^}]*--wp-name: 13px;/);
    // The hairline frame is the page's (.marketing-aperture); the stage adds none of its own.
    const frameStart = css.indexOf("/* The demo sits in a calm hairline frame");
    const aperture = css.slice(frameStart, css.indexOf(".marketing-hero__caption {", frameStart));
    expect(frameStart).toBeGreaterThan(0);
    expect(aperture).toMatch(/border: 1px solid var\(--m-line-strong\)/);
    expect(aperture).not.toMatch(/gradient|filter: blur|::before/);
    expect(stageCss).not.toMatch(/gradient|box-shadow|border: [1-9]|filter:|backdrop-filter/);
  });

  it("is hidden from assistive technology and replaced by one static description, with nothing that talks", () => {
    expect(stage).toContain('<div className="wp-stage" aria-hidden="true">');
    expect(stage).toContain('<p className="sr-only">{DESCRIPTION}</p>');
    expect(stage).toContain("const DESCRIPTION = heroIllustrationDescription(DIRECTION.from, DIRECTION.to);");
    expect(stage.match(/aria-hidden/g)).toHaveLength(1);
    expect(stage.match(/className="sr-only"/g)).toHaveLength(1);
    // The canvas it builds is hidden too, and the still has no text of its own.
    expect(canvas.match(/setAttribute\("aria-hidden", "true"\)/g)).toHaveLength(1);
    expect(still).not.toMatch(/aria-|<title|<desc|<text|role=/);
    for (const source of [stage, still, canvas]) expect(source).not.toMatch(/aria-live|role="(status|log|alert)"|<noscript|aria-current/);
    // In the server's markup: the description once, then the stage, which is hidden.
    expect(html.match(/class="sr-only"/g)).toHaveLength(1);
    expect(html).toContain(heroIllustrationDescription(AGENT_FROM, AGENT_TO).replace(/'/g, "&#x27;"));
    expect(html.indexOf("sr-only")).toBeLessThan(html.indexOf('aria-hidden="true"'));
    expect(html.match(/aria-hidden/g)).toHaveLength(1);
  });

  it("has no visible words of its own: the agents, the commands, the branch and the note's kinds are the demo's sample data", () => {
    for (const piece of ["FROM.name", "FROM.save", "TO.name", "TO.resume", "DEMO_TREE.branch", "DEMO_TREE.commit", "DEMO_BEATS[1]", "DEMO_CARRIED.map((item) => item.kind)"]) expect(stage).toContain(piece);
    expect(stage).toContain('import { AGENTS, DEMO_BEATS, DEMO_CARRIED, DEMO_DIRECTIONS, DEMO_TREE, heroIllustrationDescription } from "./marketingHeroDemo";');
    expect(stage).toContain("const META = `Handoff · ${DEMO_TREE.branch} @ ${DEMO_TREE.commit}`;");
    expect(stage).toContain("const FROM = AGENTS[DIRECTION.from];");
    expect(stage).toContain("const TO = AGENTS[DIRECTION.to];");
    expect(DEMO_BEATS[1]).toBe("The note");
    // Upper case is the stylesheet's, so the sample data stays as it is written.
    expect(stageCss).toMatch(/\.wp-meta \{[^}]*font-family: var\(--font-mono\);[^}]*letter-spacing: 0\.14em;[^}]*text-transform: uppercase;/);
    expect(stageCss).toMatch(/\.wp-label__kinds \{[^}]*font-family: var\(--font-mono\);[^}]*text-transform: uppercase;/);
    // The only other words are the button's. No claim in any string: no figures, no results, no recordings.
    expect(stage.match(/\{paused \? "Play" : "Pause"\}/g)).toHaveLength(1);
    for (const source of [stage, still]) for (const literal of source.match(/"[^"\n]{3,}"/g) ?? []) expect(literal).not.toMatch(/\d+ ?%|benchmark|faster|recorded|recording|users?\b|teams?\b/i);
    // What a visitor can read in the server's markup is those words and nothing else.
    const text = html.replace(/<p class="sr-only">.*?<\/p>/, "").replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, "|").split("|").map((t) => t.trim()).filter(Boolean);
    expect(text).toEqual([
      `Handoff · ${DEMO_TREE.branch} @ ${DEMO_TREE.commit}`,
      "Claude Code",
      "/hypher-save",
      "The note",
      DEMO_CARRIED.map((item) => item.kind).join(" · "),
      "Codex CLI",
      "$hypher-resume",
      "Pause",
    ]);
    // The caption under the stage is the page's, and says what the picture is.
    expect(landingPage).toContain("{LANDING_HERO.demoCaption}");
    expect(LANDING_HERO.demoCaption).toBe("Illustration of an explicit handoff. Not a recording. No code leaves the machine.");
  });

  it("sends a composed still frame with the markup, of the real thing: the photos, the dark bridge, streaks in flight and specks", () => {
    expect(stage).toContain('import { WarpStill } from "./WarpStill";');
    expect(stage.match(/<WarpStill \/>/g)).toHaveLength(1);
    const svg = /<svg class="wp-still".*?<\/svg>/.exec(html)![0];
    expect(svg).toContain('viewBox="0 0 397 84"');
    // The supplied mark, once, as the clip of everything: nothing but its path draws an edge.
    expect(svg.split(HYPHER_MARK_PATH)).toHaveLength(2);
    expect(svg).toContain('<clipPath id="wp-mark">');
    expect(svg).toContain('clip-path="url(#wp-mark)"');
    // Both photos, small, each cut to its own block.
    expect(svg.match(/<image /g)).toHaveLength(2);
    expect(svg).toContain(`href="${PHOTOS.left.small}"`);
    expect(svg).toContain(`href="${PHOTOS.right.small}"`);
    expect(svg).toContain('clip-path="url(#wp-left)"');
    expect(svg).toContain('clip-path="url(#wp-right)"');
    // The tunnel, the streaks (each under its own gradient, light added up) and the specks.
    expect(svg).toContain('fill="url(#wp-tunnel)"');
    expect(svg).toContain(`stop-color="${PALETTE.tunnelEdge}"`);
    expect(svg).toContain(`stop-color="${PALETTE.tunnelMiddle}"`);
    const frame = stillFrame();
    const drawn = frame.streaks.filter((streak) => streak.length > 1);
    expect(svg.match(/class="wp-streak"/g)).toHaveLength(drawn.length);
    expect(drawn.length).toBeGreaterThanOrEqual(7);
    expect(svg.match(/<circle cx=[^>]*r="0\.6"/g)).toHaveLength(frame.specks.length);
    // One ember in the frame, as on the stage, and it is flying (it is a streak, not a speck).
    expect(svg.match(/data-tone="ember"/g)).toHaveLength(1);
    expect(frame.specks.filter((speck) => speck.tone === "ember")).toHaveLength(0);
    // Without script there is no canvas and nothing hides the still.
    expect(html).not.toContain("<canvas");
    expect(html).toContain('<div class="wp-live"></div>');
    expect(html).toContain('data-running="false"');
    expect(stageCss).toMatch(/\.wp-light path,\s*\.wp-light circle \{\s*mix-blend-mode: plus-lighter;/);
    // And what reduced motion sees is that frame: the canvas is not built, and the button is not there.
    expect(stage).toContain("if (!host || reducedMotion) return;");
    expect(stage).toContain("{reducedMotion ? null : (");
  });

  it("draws the supplied mark, not a copy: one path, the one clip of the still and the one mask of the canvas", () => {
    expect(still).toContain('import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";');
    expect(still).toContain("viewBox={HYPHER_MARK_VIEWBOX}");
    expect(still.match(/d=\{HYPHER_MARK_PATH\}/g)).toHaveLength(1);
    expect(canvas).toContain('import { HYPHER_MARK_PATH } from "../hypherMarkPath";');
    expect(canvas.match(/new Path2D\(HYPHER_MARK_PATH\)/g)).toHaveLength(1);
    for (const source of [stage, still, canvas, field]) expect(source).not.toMatch(/\bd="[MmLl]|new Path2D\("/);
    // The canvas paints everything as plain rectangles and then cuts it to the mark in one pass, so the outline is the
    // mark's and is anti-aliased once; the photos' edges sit on whole device pixels.
    expect(canvas.match(/"destination-in"/g)).toHaveLength(1);
    expect(canvas.match(/ctx\.fill\(mark\)/g)).toHaveLength(1);
    expect(canvas).toContain("Math.round(MOUTH.left * scale) / scale");
    expect(canvas).toContain("Math.round(MOUTH.right * scale) / scale");
    // The blocks are the mark cut at its two mouths: the bridge is x 122 to 247, y 24 to 64.
    expect(BRIDGE).toEqual({ x: 122, y: 24, width: 125, height: 40 });
    expect(still).toContain('<clipPath id="wp-left">');
    expect(still).toContain('<clipPath id="wp-right">');
  });

  it("is drawn in one canvas, with Canvas 2D: no WebGL, no blurred shadows, light that adds up, a frame cap and a capped pixel ratio", () => {
    expect(stage).not.toMatch(/<canvas|getContext|webgl|WebGL/i);
    expect(canvas.match(/document\.createElement\("canvas"\)/g)).toHaveLength(3); // the stage's canvas, the fields layer, the grain tile
    expect(canvas).toContain('element.getContext("2d")');
    expect(canvas).not.toMatch(/webgl|WebGL|shadowBlur|filter =|\.filter\b/);
    expect(canvas).toContain('ctx.globalCompositeOperation = "lighter";');
    expect(canvas).toContain("const MAX_DPR = 2;");
    expect(canvas).toContain("Math.min(window.devicePixelRatio || 1, MAX_DPR)");
    expect(canvas).toContain("const FRAME_MS = 1000 / 60;");
    expect(canvas).toContain("frameDue(now, lastFrame, FRAME_MS)");
    // A stalled frame never skips the clock ahead.
    expect(canvas).toContain("Math.min(MAX_STEP, (now - lastFrame) / 1000)");
    // Wide, low-alpha passes make the glow, from one list the still shares.
    expect(canvas).toContain("for (const pass of GLOW_PASSES)");
    expect(still).toContain("GLOW_PASSES.map((pass)");
    expect(GLOW_PASSES.length).toBeGreaterThanOrEqual(3);
    for (const pass of GLOW_PASSES) expect(pass.alpha).toBeLessThan(0.2);
    expect(stage).not.toMatch(/framer-motion|from "motion/);
  });

  it("is built after the page has painted, fresh on every mount, and falls back to the still on any failure", () => {
    // Like the long-exposure hero: the canvas is made in the effect, never on the server, and idle-scheduled.
    expect(canvas).toContain("window.requestIdleCallback(build, { timeout: 600 })");
    expect(canvas).toContain("window.setTimeout(build, 80)");
    expect(canvas).toContain("if (!context) return; // no 2D context: the still stays");
    expect(stage).toContain("const warp = startWarpCanvas(host);");
    expect(stage).toContain("warp.dispose();");
    // It decodes the photos before it draws anything, picks the small or the full photo by size and pixel ratio, and
    // never replaces a bigger photo with a smaller.
    expect(canvas).toContain("image.decode()");
    expect(canvas).toContain("const SMALL_PHOTO_PX = 640;");
    expect(canvas).toContain("spec.size * scale > SMALL_PHOTO_PX ? spec.src : spec.small");
    expect(canvas).toContain("have?.src === spec.src");
    expect(canvas).toContain("if (ready || disposed || !canvas || !laidOut || !photos.left || !photos.right) return;");
    // A failed photo leaves the still; the canvas fades in over it once its first frame is drawn, and then lets it go.
    expect(canvas).toContain('host.setAttribute("data-ready", "true");');
    expect(stageCss).toMatch(/\.wp-canvas \{[^}]*opacity: 0;[^}]*transition: opacity 700ms ease-out;/);
    expect(stageCss).toMatch(/\.wp-live\[data-ready="true"\] \.wp-canvas \{\s*opacity: 1;/);
    expect(stageCss).toMatch(/\.wp-live\[data-ready="true"\] ~ \.wp-still \{\s*opacity: 0;\s*transition: opacity 0s linear 760ms;/);
    expect(canvas).toContain('host.removeAttribute("data-ready");');
    // Only that fade and the pause button's colour move in CSS.
    expect(stageCss.match(/transition:/g)).toHaveLength(3);
    expect(stageCss).toMatch(/\.wp-pause \{[^}]*transition: color 200ms ease;/);
    expect(stageCss).not.toMatch(/animation|will-change|mix-blend-mode: (?!plus-lighter)/);
  });

  it("has its one frame loop in the canvas module, and nowhere else in the stage", () => {
    for (const source of [stage, still, field]) {
      expect(source).not.toMatch(/requestAnimationFrame|cancelAnimationFrame|setTimeout|setInterval|requestIdleCallback|performance\.now|Date\.now|Math\.random/);
      expect(source).not.toMatch(/getBoundingClientRect|getComputedStyle|ResizeObserver|\.style\b|setProperty|innerHTML|\.animate\(|getAnimations/);
    }
    expect(canvas.match(/raf = requestAnimationFrame\(/g)).toHaveLength(2); // the loop's first call, and the tick's next
    expect(canvas.match(/cancelAnimationFrame\(raf\)/g)).toHaveLength(2); // stopped by sync, and by dispose
    expect(canvas).not.toMatch(/Math\.random|setInterval|Date\.now/);
    expect(canvas.match(/performance\.now/g)).toBeNull();
  });

  it("runs the loop only when the stage is on screen, the tab is visible, the visitor has not paused it and motion is allowed", () => {
    expect(stage).toContain("const running = visible && pageVisible && !paused && !reducedMotion;");
    expect(stage).toContain('data-running={running ? "true" : "false"}');
    expect(stage).toContain('document.visibilityState !== "hidden"');
    expect(stage).toContain("new IntersectionObserver");
    expect(stage).toContain("observer.disconnect()");
    expect(stage).toContain('window.matchMedia("(prefers-reduced-motion: reduce)")');
    expect(stage).toContain("warpRef.current?.setRunning(running);");
    // The server's first frame is a stopped one.
    expect(stage).toContain("const [visible, setVisible] = useState(false);");
    // In the canvas module the loop is switched on and off in one place, and off means stopped completely.
    expect(canvas).toContain("const run = ready && wanted && !disposed;");
    expect(canvas).toContain("if (run && !raf) {");
    expect(canvas).toContain("} else if (!run && raf) {");
    expect(canvas).toContain("setRunning(running: boolean) {");
    // The clock moves only while frames run, and picks up where it left off: no catching up.
    expect(canvas).toContain("lastFrame = 0;\n      raf = requestAnimationFrame(tick);");
    expect(canvas).toContain("const dt = lastFrame === 0 ? 0 :");
  });

  it("keeps the simulation in one pure module: seeded, with no clock, no DOM and nothing from the page", () => {
    expect(field).not.toMatch(/document|window|navigator|performance|Date|Math\.random|import .* from "react"/);
    expect(field).toContain("export function seeded(seed: number)");
    expect(field).toContain("export function createWarpField(");
    expect(field).toContain("export function stillFrame(");
    expect(still).toContain("const FRAME = stillFrame();");
    // The canvas starts from the very frame the still stands at.
    expect(canvas).toContain("const field = createWarpField();");
    expect(canvas).toContain("photoRect(side, time)");
    expect(still).toContain("photoRect(side, FRAME.time)");
  });

  it("paints the bridge as a dark tunnel in the brand's ink, with pale cerulean light and one ember", () => {
    expect(PALETTE).toEqual({ tunnelEdge: "#0b1018", tunnelMiddle: "#141a24", halo: "#9abde1", ember: "#d46a3e", ink: "#0b1018", ring: "#1b2f55" });
    expect(RGB.halo).toEqual([154, 189, 225]);
    expect(RGB.ember).toEqual([212, 106, 62]);
    // Each source writes its colours from the palette, not as literals of its own: only the mask's black is one.
    expect([...canvas.matchAll(/#[0-9a-f]{3,6}\b/gi)].map((m) => m[0])).toEqual(["#000"]);
    expect([...still.matchAll(/#[0-9a-f]{3,6}\b/gi)].map((m) => m[0])).toEqual([]);
    expect(still).toContain('stopColor={PALETTE.tunnelEdge}');
    // The stylesheet's only colours: the white stage, the milk the photographs are made of, the muted grey and black.
    expect([...stageCss.matchAll(/#[0-9a-f]{3,6}\b/gi)].map((m) => m[0].toLowerCase()).filter((hex) => !["#fff", "#e8ecf2", "#777169", "#000"].includes(hex))).toEqual([]);
    // Ember: one warm tone, one at a time, and a small share of what is on screen.
    expect([...field.matchAll(/#d46a3e/gi)]).toHaveLength(1);
  });

  it("has two photos drifting slowly on a closed loop, small files, both sizes", () => {
    expect(PHOTOS.left.src).toBe("/marketing/visuals/field-left.webp");
    expect(PHOTOS.left.small).toBe("/marketing/visuals/field-left-640.webp");
    expect(PHOTOS.right.src).toBe("/marketing/visuals/field-right.webp");
    expect(PHOTOS.right.small).toBe("/marketing/visuals/field-right-640.webp");
    for (const side of ["left", "right"] as const) {
      const photo = PHOTOS[side];
      for (const [url, width, max] of [[photo.src, 1040, 150_000], [photo.small, 640, 60_000]] as const) {
        const file = path.resolve(__dirname, "../../../public", url.slice(1));
        expect(webpSize(file), url).toEqual({ width, height: width });
        expect(statSync(file).size, url).toBeLessThan(max);
      }
    }
    // The photos are drawn at about two to three times the block's height, so there is a lot of picture to drift over.
    expect(PHOTOS.left.size).toBeGreaterThan(2 * 84);
    expect(canvas).toContain("const FIELDS_PER_SECOND = 12;");
  });

  it("has a pause button, because the picture moves for longer than five seconds, and none where nothing moves", () => {
    expect(stage).toContain('className="wp-pause"');
    expect(stage).toContain('aria-label={paused ? "Play animation" : "Pause animation"}');
    expect(stage.match(/<button/g)).toHaveLength(1);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(stageCss).toMatch(/@media \(scripting: none\), \(prefers-reduced-motion: reduce\) \{\s*\.wp-pause \{\s*display: none;/);
    expect(stageCss).toMatch(/\.wp-pause:focus-visible \{\s*outline: 2px solid var\(--m-accent\);/);
    expect(stageCss).toMatch(/\.wp-pause \{[^}]*position: absolute;[^}]*min-width: 44px;[^}]*min-height: 44px;/);
    expect(stageCss).toMatch(/@container \(min-width: 640px\) \{\s*\.wp-pause \{\s*right: 20px;\s*bottom: 18px;/);
  });

  it("puts each agent's name and command under its block, and the note under the bridge: the blocks' centres are 15.4% and 81.1% of the mark", () => {
    expect(stage).toContain('<Label side="from" name={FROM.name} command={FROM.save} />');
    expect(stage).toContain('<Label side="to" name={TO.name} command={TO.resume} />');
    expect(stage).toContain('<div className="wp-label wp-label--note">');
    expect(stageCss).toMatch(/\.wp-label \{[^}]*grid-area: 1 \/ 1;[^}]*position: relative;[^}]*left: 15\.4%;[^}]*translate: -50% 0;/);
    expect(stageCss).toMatch(/\.wp-label--note \{\s*left: 46\.9%;/);
    expect(stageCss).toMatch(/\.wp-label--to \{\s*left: 81\.1%;/);
    expect(stageCss).toMatch(/\.wp-labels \{[^}]*margin-top: max\(16px, calc\(var\(--wp-mark\) \* 0\.042\)\);/);
    // The blocks' own centres, in the mark's units: the left block is x 0 to 122, the right one runs 247 to about 395.
    expect(Math.abs(61 / MARK_BOX.width - 0.154)).toBeLessThan(0.001);
    expect(Math.abs(322 / MARK_BOX.width - 0.811)).toBeLessThan(0.002);
    // The note's label sits at 46.9%, within two pixels of the bridge's own centre (46.5%) on the widest mark.
    expect(Math.abs((MOUTH.left + MOUTH.right) / 2 / MARK_BOX.width - 0.469)).toBeLessThan(0.005);
    // The kinds the note carries are shown only where they clear the two labels: a stage 1200px wide or more.
    expect(stageCss).toMatch(/\.wp-label__kinds \{\s*display: none;/);
    expect(stageCss).toMatch(/@container \(min-width: 1200px\) \{\s*\.wp-label__kinds \{\s*display: block;/);
  });

  it("says everything in the site's own fonts and tokens: Geist in sans for the name, mono for the commands and the meta line", () => {
    expect(stageCss).toMatch(/\.wp-label__name \{[^}]*font-family: var\(--font-sans\);[^}]*font-size: var\(--wp-name\);[^}]*font-weight: 500;/);
    expect(stageCss).toMatch(/\.wp-label__cmd \{[^}]*font-family: var\(--font-mono\);[^}]*font-size: var\(--wp-cmd\);[^}]*color: var\(--wp-muted\);/);
    expect(stageCss).toMatch(/\.wp-meta \{[^}]*position: absolute;[^}]*left: 16px;[^}]*top: 16px;/);
    expect(stageCss).toMatch(/@container \(min-width: 640px\) \{\s*\.wp-meta \{\s*left: 28px;\s*top: 24px;/);
    expect(stageCss).toMatch(/--wp-muted: var\(--m-muted, #777169\);/);
    for (const m of stageCss.matchAll(/font-family: ([^;]+);/g)) expect(m[1]).toMatch(/^var\(--font-(sans|mono)\)$/);
    expect(stage).not.toMatch(/next\/font|@import|<link/);
  });

  it("leaves none of the earlier demos behind: no Ribbon, no Conduit, no phase machine, no step dots, no trails, no dither", () => {
    for (const gone of ["ribbonGeometry", "conduitMotion", "conduitGeometry", "hypherMarkMorph", "handoffMotion", "lightTrails", "ditherDemo", "ditherDemoCanvas", "ditherMarks", "ditherMask", "ditherTimeline", "hypherMarkShape"]) {
      expect(() => read(`./${gone}.ts`), gone).toThrow();
      expect(() => read(`./${gone}.test.ts`), gone).toThrow();
    }
    for (const source of [stage, still, canvas, field]) expect(source).not.toMatch(/ribbon|conduit|HANDOFF_PHASE|handoffCaption|data-phase|data-dir|DemoPhase|handoff__|dither|DemoCanvas|MARK_CLIPS|AgentMark/i);
    expect(css).not.toMatch(/\.rb(\[|-|\s*\{)|@keyframes rb-|Hero "Ribbon"|--rb-/);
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
