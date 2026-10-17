import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { AGENT_MARK_NAMES } from "./agentLogos";
import { LANDING_DOORS, LANDING_HANDOFF, LANDING_HERO, LANDING_LOOP, LANDING_TRUST } from "./landingCopy";
import { MarketingHeroStage } from "./MarketingHeroStage";
import { compileDemoNote, DEMO_DIRECTIONS, DEMO_TREE, heroIllustrationDescription } from "./marketingHeroDemo";
import { BRIDGE, EDGE, FIELD, FILLET, MARK_BOX, stillStars, STREAK, TAIL_STOPS } from "./warpStars";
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

describe("hero demo: Warp stars, in one colour", () => {
  const stage = read("./MarketingHeroStage.tsx");
  const canvas = read("./warpCanvas.ts");
  const stars = read("./warpStars.ts");
  const stageStart = css.indexOf('/* Hero "Warp stars".');
  const stageEnd = css.indexOf("/* Centered section intro */");
  const stageCss = css.slice(stageStart, stageEnd);
  const html = renderToStaticMarkup(createElement(MarketingHeroStage));
  const svg = /<svg class="ws-svg".*?<\/svg>/.exec(html)![0];
  const [DIRECTION] = DEMO_DIRECTIONS;
  /** A source file's code, without its comments: what it does, not what it says. */
  const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  /** The stage's tokens: the one rule where a colour is written down. */
  const tokenRule = /\n\.ws \{([^}]*)\}/.exec(stageCss)![1];
  const token = (name: string) => new RegExp(`--ws-${name}: ([^;]+);`).exec(tokenRule)?.[1];

  it("is one stage, and the stage's own CSS is in one place", () => {
    expect(stageStart).toBeGreaterThan(0);
    expect(stageEnd).toBeGreaterThan(stageStart);
    expect(landingPage).toContain("<MarketingHeroStage />");
    expect(stage.match(/export function MarketingHeroStage/g)).toHaveLength(1);
    expect(html.match(/class="ws"/g)).toHaveLength(1);
    expect(stageCss.match(/@keyframes/g)).toBeNull();
    expect(stageCss).not.toMatch(/animation/);
  });

  it("is a calm dark stage that scales with its frame: up to 760px of mark where there is room, and taller on a phone", () => {
    expect(stageCss).toMatch(/\.ws \{[^}]*--ws-stage: #0b0c0e;[^}]*container-type: inline-size;[^}]*background: var\(--ws-stage\);/);
    // Phone first, then two steps up, by the stage's own width.
    expect(stageCss).toMatch(/\.ws-stage \{[^}]*--ws-mark: calc\(100cqw - 48px\);[^}]*aspect-ratio: 1;/);
    expect(stageCss).toMatch(/@container \(min-width: 480px\) \{\s*\.ws-stage \{[^}]*--ws-mark: 72cqw;[^}]*aspect-ratio: 4 \/ 3;/);
    expect(stageCss).toMatch(/@container \(min-width: 640px\) \{\s*\.ws-stage \{[^}]*--ws-mark: min\(760px, 58cqw\);[^}]*aspect-ratio: 1104 \/ 500;/);
    expect(stageCss).toMatch(/\.ws-figure \{\s*width: var\(--ws-mark\);/);
    // The picture's box is the mark's own: its viewBox is 397 by 84.
    expect(HYPHER_MARK_VIEWBOX).toBe("0 0 397 84");
    expect(stageCss).toMatch(/\.ws-mark \{[^}]*position: relative;[^}]*width: 100%;[^}]*aspect-ratio: 397 \/ 84;/);
    // The type steps down a size on a narrow stage.
    expect(stageCss).toMatch(/\.ws-stage \{[^}]*--ws-name: 15px;[^}]*--ws-cmd: 11px;[^}]*--ws-note: 10px;/);
    expect(stageCss).toMatch(/@container \(min-width: 480px\) \{\s*\.ws-stage \{[^}]*--ws-name: 16px;[^}]*--ws-cmd: 12px;[^}]*--ws-note: 11px;/);
    // The hairline frame and its rounded clip are the page's (.marketing-aperture); the stage adds none of its own.
    const frameStart = css.indexOf("/* The demo sits in a calm hairline frame");
    const aperture = css.slice(frameStart, css.indexOf(".marketing-hero__caption {", frameStart));
    expect(frameStart).toBeGreaterThan(0);
    expect(aperture).toMatch(/overflow: hidden;/);
    expect(aperture).toMatch(/border: 1px solid var\(--m-line-strong\)/);
    expect(aperture).toMatch(/border-radius: 26px;/);
    expect(aperture).not.toMatch(/gradient|filter: blur|::before/);
    expect(stageCss).not.toMatch(/gradient|box-shadow|border: [1-9]|filter:|backdrop-filter|mix-blend-mode|will-change/);
  });

  it("is hidden from assistive technology and replaced by one static description, with nothing that talks", () => {
    expect(stage).toContain('<div className="ws-stage" aria-hidden="true">');
    expect(stage).toContain('<p className="sr-only">{DESCRIPTION}</p>');
    expect(stage).toContain("const DESCRIPTION = heroIllustrationDescription(DIRECTION.from, DIRECTION.to);");
    expect(stage.match(/aria-hidden/g)).toHaveLength(1);
    expect(stage.match(/className="sr-only"/g)).toHaveLength(1);
    // The canvas it builds is hidden too, and the picture's SVG has no text of its own.
    expect(canvas.match(/setAttribute\("aria-hidden", "true"\)/g)).toHaveLength(1);
    for (const source of [stage, canvas, stars]) expect(source).not.toMatch(/aria-live|role="(status|log|alert)"|<noscript|aria-current|<ol|<title|<desc|<text|aria-label="[^"{]/);
    // In the server's markup: the description once, then the stage, which is hidden.
    expect(html.match(/class="sr-only"/g)).toHaveLength(1);
    expect(html).toContain(heroIllustrationDescription(DIRECTION.from, DIRECTION.to).replace(/'/g, "&#x27;"));
    expect(html.indexOf("sr-only")).toBeLessThan(html.indexOf('aria-hidden="true"'));
    expect(html.match(/aria-hidden/g)).toHaveLength(1);
    // The description is the page's own words, and the stage adds none.
    expect(html).toContain(`<p class="sr-only">${heroIllustrationDescription(DIRECTION.from, DIRECTION.to).replace(/'/g, "&#x27;")}</p>`);
  });

  it("has no visible words of its own: the agents, the commands and the branch are the demo's sample data", () => {
    for (const piece of ["FROM.name", "FROM.save", "TO.name", "TO.resume", "DEMO_TREE.branch", "DEMO_TREE.commit"]) expect(stage).toContain(piece);
    expect(stage).toContain('import { AGENTS, DEMO_DIRECTIONS, DEMO_TREE, heroIllustrationDescription } from "./marketingHeroDemo";');
    expect(stage).toContain("const META = `Handoff · ${DEMO_TREE.branch} @ ${DEMO_TREE.commit}`;");
    expect(stage).toContain("const FROM = AGENTS[DIRECTION.from];");
    expect(stage).toContain("const TO = AGENTS[DIRECTION.to];");
    // Upper case is the stylesheet's, so the sample data stays as it is written.
    expect(stageCss).toMatch(/\.ws-meta \{[^}]*font-family: var\(--font-mono\);[^}]*letter-spacing: 0\.14em;[^}]*text-transform: uppercase;/);
    // The only other words are the button's. No claim in any string: no figures, no results, no recordings.
    expect(stage.match(/\{paused \? "Play" : "Pause"\}/g)).toHaveLength(1);
    for (const source of [stage, canvas]) for (const literal of source.match(/"[^"\n]{3,}"/g) ?? []) expect(literal).not.toMatch(/\d+ ?%|benchmark|faster|recorded|recording|users?\b|teams?\b/i);
    // What a visitor can read in the server's markup is those words and nothing else.
    const text = html
      .replace(/<p class="sr-only">.*?<\/p>/, "")
      .replace(/<svg.*?<\/svg>/g, "")
      .replace(/<[^>]+>/g, "|")
      .split("|")
      .map((t) => t.trim())
      .filter(Boolean);
    expect(text).toEqual([`Handoff · ${DEMO_TREE.branch} @ ${DEMO_TREE.commit}`, "Claude Code", "/hypher-save", "Codex CLI", "$hypher-resume", "Pause"]);
    // The caption under the stage is the page's, and says what the picture is.
    expect(landingPage).toContain("{LANDING_HERO.demoCaption}");
    expect(LANDING_HERO.demoCaption).toBe("Illustration of an explicit handoff. Not a recording. No code leaves the machine.");
  });

  it("sends a composed still frame with the markup: the blocks, the bridge's faint fill and the stars of one fixed moment", () => {
    expect(stage).toContain("const STILL = stillStars();");
    expect(svg).toContain('viewBox="0 0 397 84"');
    // The supplied mark, once: the blocks' mask and the bridge's clip both use it, so nothing but its path draws an edge.
    expect(svg.split(HYPHER_MARK_PATH)).toHaveLength(2);
    expect(svg).toContain('<path id="ws-outline"');
    expect(svg.match(/<use href="#ws-outline"/g)).toHaveLength(2);
    expect(svg).toContain('<clipPath id="ws-bridge">');
    expect(svg).toContain('<g clip-path="url(#ws-bridge)">');
    // The faint fill of the bridge, under the stars, and the stars, cut to the bridge's box, each in its own box.
    expect(svg).toContain('<rect class="ws-fill" x="122" y="22" width="125" height="44"></rect>');
    expect(svg).toContain('<clipPath id="ws-box"><rect x="122" y="22" width="125" height="44"></rect></clipPath>');
    expect(svg).toContain('<g class="ws-stars" clip-path="url(#ws-box)" fill="url(#ws-tail)">');
    expect(svg.indexOf('class="ws-fill"')).toBeLessThan(svg.indexOf('class="ws-stars"'));
    const still = stillStars();
    const glows = still.filter((star) => star.glow).length;
    const starsMarkup = /<g class="ws-stars".*<\/g>/.exec(svg)![0];
    expect(starsMarkup.match(/<rect /g)).toHaveLength(still.length + glows);
    expect(still.length).toBeGreaterThanOrEqual(200);
    // One gradient for all of them, nothing at the tail and the ink at the head.
    expect(svg.match(/<linearGradient /g)).toHaveLength(1);
    expect(svg.match(/<stop /g)).toHaveLength(TAIL_STOPS.length);
    expect(svg).not.toContain("stop-color=");
    expect(stageCss).toMatch(/\.ws-tail stop \{\s*stop-color: var\(--ws-ink\);/);
    // Every star is a level rectangle inside the bridge, at the size the field says.
    const rects = [...starsMarkup.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" opacity="([\d.]+)"><\/rect>/g)];
    expect(rects).toHaveLength(still.length + glows);
    for (const m of rects) {
      const [x, y, width, height, opacity] = m.slice(1).map(Number);
      expect(x + width).toBeGreaterThan(EDGE.left);
      expect(x).toBeLessThan(EDGE.right);
      expect(y).toBeGreaterThanOrEqual(BRIDGE.y - 2);
      expect(y + height).toBeLessThanOrEqual(BRIDGE.y + BRIDGE.height + 2);
      expect(width).toBeGreaterThanOrEqual(STREAK.min);
      expect(width).toBeLessThanOrEqual(STREAK.max);
      expect(opacity).toBeGreaterThan(0);
      expect(opacity).toBeLessThanOrEqual(1);
    }
    // Without script there is no canvas and nothing hides the still; the loop's first state is a stopped one.
    expect(html).not.toContain("<canvas");
    expect(html).toContain('<div class="ws-live"></div>');
    expect(html).toContain('data-running="false"');
    // And what reduced motion sees is that frame: the canvas is not built, and the button is not there.
    expect(stage).toContain("if (!host || reducedMotion) return;");
    expect(stage).toContain("{reducedMotion ? null : (");
    // The canvas starts from the very frame the still stands at.
    expect(canvas).toContain("let clock = STILL_TIME;");
    expect(canvas).toContain("const field = createStarField();");
  });

  it("draws the supplied mark, not a copy, and cuts the bridge and its fillets out with a mask, so the stage shows through", () => {
    expect(stage).toContain('import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";');
    expect(stage).toContain("viewBox={HYPHER_MARK_VIEWBOX}");
    expect(stage.match(/d=\{HYPHER_MARK_PATH\}/g)).toHaveLength(1);
    for (const source of [stage, canvas, stars]) expect(source).not.toMatch(/\bd="[MmLl]|new Path2D\("/);
    // The mark in white, then the bridge's box in black: what the mask hides is transparent. The box is the bridge and its
    // four 2-unit fillets, which is exactly where the fill and the stars are.
    const mask = /<mask id="ws-cut"[^>]*>([\s\S]*?)<\/mask>/.exec(stage)![1];
    expect(mask.indexOf("ws-outline")).toBeLessThan(mask.indexOf("FIELD"));
    expect(mask).toContain('<use href="#ws-outline" fill="#fff" />');
    expect(mask).toContain('<rect {...FIELD} fill="#000" />');
    expect(stage).toContain('<rect className="ws-body" {...PAINT} mask="url(#ws-cut)" />');
    expect(stage).toContain('<mask id="ws-cut" maskUnits="userSpaceOnUse" {...PAINT}>');
    expect(svg).toContain('<mask id="ws-cut" maskUnits="userSpaceOnUse" x="-1" y="-1" width="399" height="86">');
    expect(FIELD).toEqual({ x: BRIDGE.x, y: BRIDGE.y - FILLET, width: BRIDGE.width, height: BRIDGE.height + 2 * FILLET });
    // Nothing is painted in the stage's colour to look like a cut-out: the only colours in the markup are the mask's.
    expect([...stage.matchAll(/#[0-9a-f]{3,6}\b/gi)].map((m) => m[0])).toEqual(["#fff", "#000"]);
    expect(stage).not.toMatch(/--ws-stage|backgroundColor|stopColor|stroke/);
    expect(stageCss).toMatch(/\.ws-body \{\s*fill: var\(--ws-ink\);/);
  });

  it("draws the mark, the bridge's fill and the stars in one light ink, and keeps every colour in a token on the stage", () => {
    // Colours written once, in the stage's token rule: the stage, the ink, and two light greys for the words; and the one
    // number, how much of the ink the bridge is filled with.
    expect(token("stage")).toBe("#0b0c0e");
    expect(token("ink")).toBe("#f4f4f2");
    expect(token("text")).toBe("#d6d7da");
    expect(token("muted")).toBe("#a3a5ab");
    expect(token("focus")).toBe("var(--ws-ink)");
    expect([...tokenRule.matchAll(/--ws-[a-z]+:/g)].map((m) => m[0])).toEqual(["--ws-stage:", "--ws-ink:", "--ws-fill:", "--ws-text:", "--ws-muted:", "--ws-focus:"]);
    // Everything else reads a token: no colour literal anywhere else in the stage's CSS, none of the page's light tokens.
    const rest = stageCss.replace(tokenRule, "").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(rest).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(|(?<![\w-])(?:white|black)(?![\w-])|--m-/i);
    expect(rest).toMatch(/\.ws-body \{\s*fill: var\(--ws-ink\);/);
    expect(rest).toMatch(/\.ws-fill \{\s*fill: var\(--ws-ink\);\s*fill-opacity: var\(--ws-fill\);/);
    expect(rest).toMatch(/\.ws-tail stop \{\s*stop-color: var\(--ws-ink\);/);
    expect(rest).toMatch(/\.ws-live \{[^}]*color: var\(--ws-ink\);/);
    // The base fill is very faint: 6 to 10 per cent of the ink. The stars bring the rest.
    const fill = Number(token("fill"));
    expect(fill).toBeGreaterThanOrEqual(0.06);
    expect(fill).toBeLessThanOrEqual(0.1);
    // One colour: no ember, no accent, no blue, no second stroke or fill.
    expect(rest).not.toMatch(/ember|accent|stroke/i);
    expect(stage).not.toMatch(/ember|tone|accent/i);
    expect(code(stars)).not.toMatch(/ember|tone|accent|#[0-9a-f]{3,6}\b|rgb/i);
    // The canvas has no colour of its own either: it reads the ink from the page, and the mask's black is the only literal.
    expect([...canvas.matchAll(/#[0-9a-f]{3,6}\b/gi)].map((m) => m[0])).toEqual(["#000"]);
    expect(canvas).toContain("getComputedStyle(host).color");
    expect(canvas).toContain("`rgba(${red}, ${green}, ${blue}, ${opacity})`");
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
    expect(stageCss).toMatch(/\.ws-meta \{[^}]*color: var\(--ws-muted\);/);
    expect(stageCss).toMatch(/\.ws-label__cmd \{[^}]*color: var\(--ws-muted\);/);
    expect(stageCss).toMatch(/\.ws-label__name \{[^}]*color: var\(--ws-text\);/);
    expect(stageCss).toMatch(/\.ws-pause \{[^}]*color: var\(--ws-muted\);/);
    expect(stageCss).toMatch(/\.ws-pause:hover \{\s*color: var\(--ws-ink\);/);
    expect(stageCss).toMatch(/\.ws-pause:focus-visible \{\s*outline: 2px solid var\(--ws-focus\);/);
    expect(contrast(token("ink")!, stageColour)).toBeGreaterThanOrEqual(3);
  });

  it("puts one small canvas exactly over the bridge: its box is the bridge and its fillets, as shares of the mark's own", () => {
    // x 122 to 247 and y 22 to 66 of the mark's 397 by 84, written as the fractions they are.
    expect(stageCss).toMatch(
      /\.ws-live \{[^}]*position: absolute;[^}]*left: calc\(122 \/ 397 \* 100%\);[^}]*top: calc\(22 \/ 84 \* 100%\);[^}]*width: calc\(125 \/ 397 \* 100%\);[^}]*height: calc\(44 \/ 84 \* 100%\);[^}]*pointer-events: none;/,
    );
    expect(FIELD.x).toBe(122);
    expect(FIELD.y).toBe(22);
    expect(FIELD.width).toBe(125);
    expect(FIELD.height).toBe(44);
    // It is in the picture's box, in front of the SVG, and the SVG is the box's other layer.
    expect(stage).toContain('<div ref={liveRef} className="ws-live" />');
    expect(stage.indexOf('className="ws-live"')).toBeLessThan(stage.indexOf("<Mark />"));
    expect(stageCss).toMatch(/\.ws-svg \{[^}]*position: absolute;[^}]*inset: 0;[^}]*z-index: 0;/);
    expect(stageCss).toMatch(/\.ws-live \{[^}]*z-index: 1;/);
  });

  it("is drawn in one canvas, with Canvas 2D: no WebGL, no blurred shadows, light that adds up, a frame cap and a capped pixel ratio", () => {
    expect(stage).not.toMatch(/<canvas|getContext|webgl|WebGL/i);
    expect(canvas.match(/document\.createElement\("canvas"\)/g)).toHaveLength(1);
    expect(canvas).toContain('element.getContext("2d")');
    expect(canvas).not.toMatch(/webgl|WebGL|shadowBlur|filter =|\.filter\b/);
    expect(canvas).toContain('ctx.globalCompositeOperation = "lighter";');
    expect(canvas).toContain("const MAX_DPR = 2;");
    expect(canvas).toContain("Math.min(window.devicePixelRatio || 1, MAX_DPR)");
    expect(canvas).toContain("const FRAME_MS = 1000 / 60;");
    expect(canvas).toContain("frameDue(now, lastFrame, FRAME_MS)");
    // A stalled frame never skips the clock ahead.
    expect(canvas).toContain("Math.min(MAX_STEP, (now - lastFrame) / 1000)");
    // One gradient, made once, in a unit box; each star is a transform of it, so a frame makes no gradient and no path.
    expect(canvas.match(/createLinearGradient\(/g)).toHaveLength(1);
    expect(canvas).toContain("createLinearGradient(0, 0, 1, 0)");
    expect(canvas).toContain("for (const [offset, opacity] of TAIL_STOPS) tail.addColorStop(");
    expect(canvas).toContain("ctx.fillRect(0, 0, 1, 1);");
    expect(canvas).not.toMatch(/beginPath|arc\(|moveTo|lineTo|stroke\(/);
    // The canvas is the bridge's box, so the mark is cut to it in one pass, which makes the edge the mark's own.
    expect(canvas).toContain('import { HYPHER_MARK_PATH } from "../hypherMarkPath";');
    expect(canvas.match(/new Path2D\(HYPHER_MARK_PATH\)/g)).toHaveLength(1);
    expect(canvas.match(/"destination-in"/g)).toHaveLength(1);
    expect(canvas.match(/ctx\.fill\(mark\)/g)).toHaveLength(1);
    expect(canvas).toContain("ctx.setTransform(scaleX, 0, 0, scaleY, -FIELD.x * scaleX, -FIELD.y * scaleY);");
    // Only what shows is drawn, and a near star's faint glow comes from the list the still shares.
    expect(canvas).toContain("if (!isShown(star)) continue;");
    expect(canvas).toContain("star.alpha * GLOW.alpha");
    expect(stage).toContain("star.alpha * GLOW.alpha");
    expect(stage).not.toMatch(/framer-motion|from "motion/);
  });

  it("is built after the page has painted, fresh on every mount, and falls back to the still on any failure", () => {
    // Like the long-exposure hero: the canvas is made in the effect, never on the server, and idle-scheduled.
    expect(canvas).toContain("window.requestIdleCallback(build, { timeout: 600 })");
    expect(canvas).toContain("window.setTimeout(build, 80)");
    expect(canvas).toContain("if (!context) return; // no 2D context: the still stays");
    expect(stage).toContain("const warp = startWarpCanvas(host);");
    expect(stage).toContain("warp.dispose();");
    // It draws its first frame as soon as it has a size, never a half-made one, and a stage that is not laid out waits.
    expect(canvas).toContain("if (cssWidth < 1 || cssHeight < 1) return false;");
    expect(canvas).toContain("if (ready || disposed || !canvas || canvas.width < 2) return;");
    // The canvas fades in over the still's stars once its first frame is drawn, and they step aside as it does.
    expect(canvas).toContain('host.setAttribute("data-ready", "true");');
    expect(canvas).toContain('host.removeAttribute("data-ready");');
    expect(stageCss).toMatch(/\.ws-canvas \{[^}]*opacity: 0;[^}]*transition: opacity 500ms ease-out;/);
    expect(stageCss).toMatch(/\.ws-live\[data-ready="true"\] \.ws-canvas \{\s*opacity: 1;/);
    expect(stageCss).toMatch(/\.ws-stars \{\s*transition: opacity 500ms ease-out;/);
    expect(stageCss).toMatch(/\.ws-live\[data-ready="true"\] ~ \.ws-svg \.ws-stars \{\s*opacity: 0;/);
    // Only those fades and the pause button's colour move in CSS.
    expect(stageCss.match(/transition:/g)).toHaveLength(3);
    expect(stageCss).toMatch(/\.ws-pause \{[^}]*transition: color 200ms ease;/);
    // The base fill and the blocks are the SVG's and stay put: only the stars of the still go.
    expect(stageCss).not.toMatch(/\.ws-(fill|body)[^{]*\{[^}]*(transition|[^-]opacity:)/);
  });

  it("has its one frame loop in the canvas module, and nowhere else in the stage", () => {
    for (const source of [stage, stars]) {
      expect(source).not.toMatch(/requestAnimationFrame|cancelAnimationFrame|setTimeout|setInterval|requestIdleCallback|performance\.now|Date\.now|Math\.random/);
      expect(source).not.toMatch(/getBoundingClientRect|getComputedStyle|ResizeObserver|\.style\b|setProperty|innerHTML|\.animate\(|getAnimations/);
    }
    expect(canvas.match(/raf = requestAnimationFrame\(/g)).toHaveLength(2); // the loop's first call, and the tick's next
    expect(canvas.match(/cancelAnimationFrame\(raf\)/g)).toHaveLength(2); // stopped by sync, and by dispose
    expect(canvas).not.toMatch(/Math\.random|setInterval|Date\.now|performance\.now/);
    // The module that decides what happens has no clock of its own and nothing from the page.
    expect(stars).not.toMatch(/document|window|navigator|performance|Date|import .* from "react"/);
    expect(stars).toContain("export function createStarField(");
    expect(stars).toContain("export function seeded(seed: number)");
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
    expect(canvas).toContain("clock += dt;");
  });

  it("has a pause button, because the picture moves for longer than five seconds, and none where nothing moves", () => {
    expect(stage).toContain('className="ws-pause"');
    expect(stage).toContain('aria-label={paused ? "Play animation" : "Pause animation"}');
    expect(stage.match(/<button/g)).toHaveLength(1);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(stage).toContain("{reducedMotion ? null : (");
    expect(stageCss).toMatch(/@media \(scripting: none\), \(prefers-reduced-motion: reduce\) \{\s*\.ws-pause \{\s*display: none;/);
    expect(stageCss).toMatch(/\.ws-pause \{[^}]*position: absolute;[^}]*min-width: 44px;[^}]*min-height: 44px;/);
    expect(stageCss).toMatch(/@container \(min-width: 640px\) \{\s*\.ws-pause \{\s*right: 20px;\s*bottom: 18px;/);
  });

  it("puts each agent's name and command under its block, and nothing under the bridge: the blocks' centres are 15.4% and 81.1% of the mark", () => {
    expect(stage).toContain('<Label side="from" name={FROM.name} command={FROM.save} />');
    expect(stage).toContain('<Label side="to" name={TO.name} command={TO.resume} />');
    expect(stage.match(/<Label /g)).toHaveLength(2);
    expect(stageCss).toMatch(/\.ws-label \{[^}]*grid-area: 1 \/ 1;[^}]*position: relative;[^}]*left: 15\.4%;[^}]*translate: -50% 0;/);
    expect(stageCss).toMatch(/\.ws-label--to \{\s*left: 81\.1%;/);
    expect(stageCss.match(/\.ws-label--[a-z]+ \{/g)).toEqual([".ws-label--to {"]);
    expect(stageCss).toMatch(/\.ws-labels \{[^}]*margin-top: max\(16px, calc\(var\(--ws-mark\) \* 0\.042\)\);/);
    // The blocks' own centres, in the mark's units: the left block is x 0 to 122, the right one runs 247 to about 395.
    expect(Math.abs(61 / MARK_BOX.width - 0.154)).toBeLessThan(0.001);
    expect(Math.abs(322 / MARK_BOX.width - 0.811)).toBeLessThan(0.002);
  });

  it("says everything in the site's own fonts: Geist in sans for the name, mono for the commands and the meta line", () => {
    expect(stageCss).toMatch(/\.ws-label__name \{[^}]*font-family: var\(--font-sans\);[^}]*font-size: var\(--ws-name\);[^}]*font-weight: 500;/);
    expect(stageCss).toMatch(/\.ws-label__cmd \{[^}]*font-family: var\(--font-mono\);[^}]*font-size: var\(--ws-cmd\);/);
    expect(stageCss).toMatch(/\.ws-meta \{[^}]*position: absolute;[^}]*left: 16px;[^}]*top: 16px;/);
    expect(stageCss).toMatch(/@container \(min-width: 640px\) \{\s*\.ws-meta \{\s*left: 28px;\s*top: 24px;/);
    for (const m of stageCss.matchAll(/font-family: ([^;]+);/g)) expect(m[1]).toMatch(/^var\(--font-(sans|mono)\)$/);
    expect(stage).not.toMatch(/next\/font|@import|<link/);
  });

  it("leaves none of the earlier demos behind: no Ribbon (lanes, slant, dashes), no photos, no Conduit, no phase machine, no dither", () => {
    for (const gone of ["ribbonGeometry", "warpField", "conduitMotion", "conduitGeometry", "hypherMarkMorph", "handoffMotion", "lightTrails", "ditherDemo", "ditherDemoCanvas", "ditherMarks", "ditherMask", "ditherTimeline", "hypherMarkShape"]) {
      expect(() => read(`./${gone}.ts`), gone).toThrow();
      expect(() => read(`./${gone}.test.ts`), gone).toThrow();
    }
    expect(() => read("./WarpStill.tsx")).toThrow();
    for (const photo of ["field-left", "field-left-640", "field-right", "field-right-640"]) {
      expect(existsSync(path.resolve(__dirname, `../../../public/marketing/visuals/${photo}.webp`)), photo).toBe(false);
    }
    for (const source of [stage, canvas, stars].map(code)) {
      expect(source).not.toMatch(/ribbon|lane|skew|SLANT|dasharray|dashoffset|LANES|GAPS|conduit|photo|PHOTOS|WarpStill|warpField|HANDOFF_PHASE|handoffCaption|data-phase|data-dir|DemoPhase|handoff__|dither|DemoCanvas|MARK_CLIPS|AgentMark/i);
    }
    expect(css).not.toMatch(/\.rb(\[|-|\s*\{)|@keyframes rb-|Hero "Ribbon"|--rb-|rb-line|rb-flow/);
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
