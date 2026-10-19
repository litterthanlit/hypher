import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { AGENT_MARK_NAMES } from "./agentLogos";
import {
  LANDING_CTA,
  LANDING_DOORS,
  LANDING_FAQ,
  LANDING_HANDOFF,
  LANDING_HERO,
  LANDING_LOOP,
  LANDING_SUPPORT,
  LANDING_SWITCH,
  LANDING_TRUST,
} from "./landingCopy";
import { BriefMock } from "./LandingVisuals";
import { MarketingHeader } from "./MarketingChrome";
import { heroButton, MarketingHeroStage } from "./MarketingHeroStage";
import { compileDemoNote, DEMO_DIRECTIONS, DEMO_TREE, heroIllustrationDescription } from "./marketingHeroDemo";
import { BRIDGE, createStarField, CYCLE, EDGE, FIELD, FILLET, GLOW_NAMES, glowAt, glowRegion, GLOWS, HALO, isShown, LIVE, MARK_BOX, speedAt, TIMES } from "./warpStars";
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
/** The most the stage's server markup may weigh, in bytes: the blocks, four glows, the mask, two labels, the button and the words. It is about 3.9 KB (the supplied mark's path is the largest part of it, and is 340 bytes longer than the mark before it); the 750-star still it had made it 37.9 KB. */
const BUDGET = 4_300;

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

describe("hero demo: Warp stars, in one colour and one accent", () => {
  const stage = read("./MarketingHeroStage.tsx");
  const canvas = read("./warpCanvas.ts");
  const stars = read("./warpStars.ts");
  const stageStart = css.indexOf('/* Hero "Warp stars".');
  const stageEnd = css.indexOf("/* Centered section intro */");
  const stageCss = css.slice(stageStart, stageEnd);
  /** The stage's CSS without its comments: what it does, not what it says. */
  const plainCss = stageCss.replace(/\/\*[\s\S]*?\*\//g, "");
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
    // Nothing in the stylesheet is animated or transitioned: the story's clock sets the opacity of the glows from the one
    // frame loop, and the button (which only appears on keyboard focus) fades in and out of nothing.
    expect(plainCss).not.toMatch(/@keyframes|animation|infinite|transition/);
  });

  it("is a calm dark stage that scales with its frame: up to 760px of mark where there is room, and taller on a phone", () => {
    expect(stageCss).toMatch(/\.ws \{[^}]*--ws-stage: #0b0c0e;[^}]*container-type: inline-size;[^}]*background: var\(--ws-stage\);/);
    // Phone first, then two steps up, by the stage's own width.
    expect(stageCss).toMatch(/\.ws-stage \{[^}]*--ws-mark: calc\(100cqw - 48px\);[^}]*aspect-ratio: 1;/);
    expect(stageCss).toMatch(/@container \(min-width: 480px\) \{\s*\.ws-stage \{[^}]*--ws-mark: 72cqw;[^}]*aspect-ratio: 4 \/ 3;/);
    expect(stageCss).toMatch(/@container \(min-width: 640px\) \{\s*\.ws-stage \{[^}]*--ws-mark: min\(760px, 58cqw\);[^}]*aspect-ratio: 1104 \/ 500;/);
    expect(stageCss).toMatch(/\.ws-figure \{\s*width: var\(--ws-mark\);/);
    // The picture's box is the mark's own: its viewBox is 446 by 94.
    expect(HYPHER_MARK_VIEWBOX).toBe("0 0 446 94");
    expect(stageCss).toMatch(/\.ws-mark \{[^}]*position: relative;[^}]*width: 100%;[^}]*aspect-ratio: 446 \/ 94;/);
    expect(stageCss).toContain(`aspect-ratio: ${MARK_BOX.width} / ${MARK_BOX.height};`);
    // The type steps down a size on a narrow stage. The meta line is all caps, so it sits a size under the commands, which stay in lower case.
    expect(stageCss).toMatch(/\.ws-stage \{[^}]*--ws-name: 15px;[^}]*--ws-cmd: 11px;[^}]*--ws-note: 10px;/);
    expect(stageCss).toMatch(/@container \(min-width: 480px\) \{\s*\.ws-stage \{[^}]*--ws-name: 16px;[^}]*--ws-cmd: 12px;[^}]*--ws-note: 10px;/);
    // The rounded clip is the demo card's (.marketing-aperture, a plain card in the page); the stage and the pieces in it add none of their
    // own, and the stage's own CSS has no radius or overflow (the card's own test is below).
    for (const selector of [".ws", ".ws-stage", ".ws-figure", ".ws-mark"]) {
      expect(new RegExp(`(?:^|\\n)\\${selector} \\{([^}]*)\\}`).exec(plainCss)?.[1], selector).not.toMatch(/border-radius|overflow/);
    }
    const apertureStart = css.indexOf('/* "The handoff": the demo in a section of its own');
    const aperture = css.slice(apertureStart, css.indexOf(".marketing-switch__caption {", apertureStart)).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(apertureStart).toBeGreaterThan(0);
    expect(aperture).toMatch(/\.marketing-aperture \{\s*position: relative;\s*overflow: hidden;\s*margin-top: 40px;\s*border-radius: 16px;\s*\}/);
    // The stage paints the whole card: the card has no border, fill, shadow or filter of its own.
    expect(aperture).not.toMatch(/border:|border-width|background|gradient|box-shadow|filter|::before|padding/);
    expect(stageCss).not.toMatch(/gradient|box-shadow|border: [1-9]|filter:|backdrop-filter|mix-blend-mode|will-change/);
  });

  it("is hidden from assistive technology and replaced by one static description, with nothing that talks", () => {
    expect(stage).toContain('<div className="ws-stage" aria-hidden="true">');
    expect(stage).toContain('<p className="sr-only">{DESCRIPTION}</p>');
    expect(stage).toContain("const DESCRIPTION = heroIllustrationDescription(DIRECTION.from, DIRECTION.to);");
    // The stage, and each glow layer (one component, used four times) says so itself too, though it is inside the hidden stage.
    expect(stage.match(/aria-hidden/g)).toHaveLength(2);
    expect(stage.match(/className="sr-only"/g)).toHaveLength(1);
    // The canvas it builds is hidden too, and the picture's SVG has no text of its own.
    expect(canvas.match(/setAttribute\("aria-hidden", "true"\)/g)).toHaveLength(1);
    // The one thing a visitor can act on is the button, and its words are the label's: no live region, no alert, no title.
    for (const source of [stage, canvas, stars]) expect(source).not.toMatch(/aria-live|role="(status|log|alert)"|<noscript|aria-current|<ol|<title|<desc|<text|aria-label="[^"{]/);
    // In the server's markup: the description once, then the stage, which is hidden.
    expect(html.match(/class="sr-only"/g)).toHaveLength(1);
    expect(html).toContain(heroIllustrationDescription(DIRECTION.from, DIRECTION.to).replace(/'/g, "&#x27;"));
    expect(html.indexOf("sr-only")).toBeLessThan(html.indexOf('aria-hidden="true"'));
    expect(html.match(/aria-hidden/g)).toHaveLength(5);
    expect(html.match(/<svg class="ws-glow[^>]*aria-hidden="true"/g)).toHaveLength(4);
    // The description is the page's own words, and the stage adds none.
    expect(html).toContain(`<p class="sr-only">${heroIllustrationDescription(DIRECTION.from, DIRECTION.to).replace(/'/g, "&#x27;")}</p>`);
  });

  it("has no visible words of its own: the agents, the commands and the branch are the demo's sample data", () => {
    for (const piece of ["FROM.name", "FROM.save", "TO.name", "TO.resume", "DEMO_TREE.branch", "DEMO_TREE.commit"]) expect(stage).toContain(piece);
    expect(stage).toContain('import { AGENTS, DEMO_DIRECTIONS, DEMO_TREE, heroIllustrationDescription } from "./marketingHeroDemo";');
    expect(stage).toContain("const META = `Handoff · ${DEMO_TREE.branch} @ ${DEMO_TREE.commit}`;");
    expect(stage).toContain("const FROM = AGENTS[DIRECTION.from];");
    expect(stage).toContain("const TO = AGENTS[DIRECTION.to];");
    // Upper case is the stylesheet's, so the sample data stays as it is written. The meta line is crisp label type: all
    // caps, tracked tight. The commands stay in lower case, as they are typed.
    expect(stageCss).toMatch(/\.ws-meta \{[^}]*font-family: var\(--font-mono\);[^}]*letter-spacing: 0\.05em;[^}]*text-transform: uppercase;/);
    expect(stageCss).toMatch(/\.ws-label__cmd \{[^}]*font-family: var\(--font-mono\);[^}]*letter-spacing: 0;/);
    expect(stageCss).not.toMatch(/\.ws-label__cmd \{[^}]*text-transform/);
    expect(stageCss).not.toMatch(/letter-spacing: 0\.14em/);
    // The only other words are the button's. No claim in any string: no figures, no results, no recordings.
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
    expect(landingPage).toContain("{LANDING_SWITCH.caption}");
    expect(LANDING_SWITCH.caption).toBe("Illustration of an explicit handoff. Not a recording. No code leaves the machine.");
  });

  it("sends the calm frame with the markup: the two blocks, an empty dark bridge and no glow, and nothing of the 1,600 stars", () => {
    expect(svg).toContain('viewBox="0 0 446 94"');
    // The supplied mark, once: the picture is cut from it, and the glows use it by reference, so nothing but its path draws an edge.
    expect(svg.split(HYPHER_MARK_PATH)).toHaveLength(2);
    expect(html.split(HYPHER_MARK_PATH)).toHaveLength(2);
    expect(svg).toContain('<path id="ws-outline"');
    expect(svg).toContain('<use class="ws-body" href="#ws-outline" mask="url(#ws-cut)"></use>');
    // The bridge is cut open by the mask, in black, and nothing fills it: no seal to fade, no fill, no lock, at any moment.
    expect(svg).toContain(`<rect x="${FIELD.x}" y="${FIELD.y}" width="${FIELD.width}" height="${FIELD.height}" fill="#000"></rect>`);
    expect(svg).not.toMatch(/ opacity=|style=/);
    expect(svg).not.toMatch(/ws-fill|ws-seal/);
    // No stars in the markup: no gradient, no streak, no brightness groups, no canvas. Between the blocks is the stage.
    expect(html).not.toMatch(/<canvas|linearGradient|<stop |fill-opacity|ws-stars|ws-tail|ws-bridge|ws-box/);
    expect(html.match(/<path /g)).toHaveLength(1);
    for (const gone of ["stillStars", "stillGroups", "streakPath", "compact(", "STILL_", "TAIL_STOPS }", "const STILL"]) expect(code(stage), gone).not.toContain(gone);
    expect(stars).not.toMatch(/stillStars|stillGroups|streakPath|STILL_STEP|STILL_TIME|export function compact/);
    // Nothing runs until the stage is on screen: the loop's first state is a stopped one, the canvas empty.
    expect(html).toContain('<div class="ws-live"></div>');
    expect(html).toContain('data-running="false"');
    expect(html).toContain('data-ended="false"');
    // The glows are at nothing and have nothing written on them.
    for (const [markup] of glowSvgs) expect(markup).not.toMatch(/opacity|style=/);
    // And what reduced motion sees is the end frame, not this one: the canvas is not built, and the button is not there.
    expect(stage).toContain("if (!host || reducedMotion) return;");
    expect(stage).toContain("{reducedMotion || unavailable ? null : (");
  });

  it("draws the supplied mark, not a copy, through a mask that cuts the bridge and its fillets open, so the stage shows through", () => {
    expect(stage).toContain('import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";');
    expect(stage).toContain("viewBox={HYPHER_MARK_VIEWBOX}");
    expect(stage.match(/d=\{HYPHER_MARK_PATH\}/g)).toHaveLength(1);
    for (const source of [stage, canvas, stars]) expect(source).not.toMatch(/\bd="[MmLl]|new Path2D\("/);
    // White over the whole box, then the bridge's box in black over it: what the mask hides is transparent, at every moment.
    // The box is the bridge and its 4-unit fillets, which is exactly where the stars run.
    const mask = /<mask id="ws-cut"[^>]*>([\s\S]*?)<\/mask>/.exec(stage)![1];
    expect(mask.indexOf("PAINT")).toBeLessThan(mask.indexOf("FIELD"));
    expect(mask).toContain('<rect {...PAINT} fill="#fff" />');
    expect(mask).toContain('<rect {...FIELD} fill="#000" />');
    expect(code(stage)).not.toMatch(/sealRef|ws-seal|fillAt|\block\b/i);
    expect(stage).toContain('<use className="ws-body" href="#ws-outline" mask="url(#ws-cut)" />');
    expect(stage).toContain('<mask id="ws-cut" maskUnits="userSpaceOnUse" {...PAINT}>');
    expect(svg).toContain('<mask id="ws-cut" maskUnits="userSpaceOnUse" x="-1" y="-1" width="448" height="96">');
    expect(svg).toContain('<rect x="-1" y="-1" width="448" height="96" fill="#fff"></rect>');
    expect(FIELD.y).toBe(BRIDGE.y - FILLET);
    expect(FIELD.width).toBe(BRIDGE.width);
    expect(FIELD.height).toBeCloseTo(BRIDGE.height + 2 * FILLET, 9);
    expect(FIELD.x).toBe(BRIDGE.x);
    // Nothing is painted in the stage's colour to look like a cut-out: the only colours in the markup are the mask's.
    expect([...stage.matchAll(/#[0-9a-f]{3,6}\b/gi)].map((m) => m[0])).toEqual(["#fff", "#000"]);
    expect(stage).not.toMatch(/--ws-stage|backgroundColor|stopColor|stroke/);
    expect(stageCss).toMatch(/\.ws-body \{\s*fill: var\(--ws-ink\);/);
  });

  /** What the end frame shows: the painted elements of the markup (outside the defs), with the stylesheet's end-frame rules applied. */
  function endFrame() {
    const painted = svg.replace(/<svg[^>]*>/, "").replace(/<defs>[\s\S]*<\/defs>/, "").replace(/<\/svg>$/, "");
    const use = /^<use class="ws-body" href="#(ws-outline)" mask="url\(#ws-cut\)"><\/use>$/.exec(painted);
    const d = /<path id="ws-outline" d="([^"]+)"/.exec(svg)![1];
    // The end frame's rules: the mask comes off wherever there is no story to tell.
    const ended = /\.ws\[data-ended="true"\] \.ws-body \{\s*mask: none;\s*\}/.test(plainCss);
    const noStory = /@media \(scripting: none\), \(prefers-reduced-motion: reduce\) \{[^@]*\.ws-body \{\s*mask: none;\s*\}/.test(plainCss);
    return { painted, shapes: use ? [{ d, fill: token("ink"), mask: ended && noStory ? "none" : "url(#ws-cut)" }] : [], viewBox: /viewBox="([^"]+)"/.exec(svg)![1] };
  }

  it("ends on the supplied mark and nothing else: the end frame is the plain path, in the ink, with no mask, no stars and no glow", () => {
    const supplied = readFileSync(path.resolve(__dirname, "../../../public/hypher-logo.svg"), "utf8");
    const suppliedPath = /<path d="([^"]+)"/.exec(supplied)![1];
    const suppliedBox = /viewBox="([^"]+)"/.exec(supplied)![1];
    expect(suppliedPath).toBe(HYPHER_MARK_PATH);
    expect(suppliedBox).toBe(HYPHER_MARK_VIEWBOX);
    const end = endFrame();
    // One painted element: the mark. It is the supplied path, whole, in the stage's one ink, and the mask that cut the bridge is off.
    expect(end.shapes).toEqual([{ d: suppliedPath, fill: "#f4f4f2", mask: "none" }]);
    expect(end.viewBox).toBe(suppliedBox);
    expect(end.painted).toBe('<use class="ws-body" href="#ws-outline" mask="url(#ws-cut)"></use>');
    // Where the mask is dropped: with no story to tell (data-ended), with no script and with reduced motion. Nowhere else is it, and the
    // default (what the server sends, and Apart) is the mask in force.
    expect(plainCss.match(/mask: none;/g)).toHaveLength(2);
    expect(rule(".ws-body")!.trim()).toBe("fill: var(--ws-ink);");
    expect(plainCss).not.toMatch(/\.ws-seal/);
    // Nothing else shows in it: no glow (at nothing in the stylesheet), no stars (the canvas is empty and not even built here).
    expect(plainCss).toMatch(/\.ws-glow \{[^}]*opacity: 0;/);
    expect(html).not.toContain("<canvas");
    // The story has no end frame of its own, only the wrap: at the wrap every glow is at nothing, the bridge is empty and the
    // stars are as slow as they get, so a visitor never sees a pop and the stage's calm frame is the story's first.
    for (const name of GLOW_NAMES) expect(glowAt(name, CYCLE)).toBe(0);
    expect(speedAt(CYCLE)).toBe(speedAt(0));
    expect(createStarField().frame(CYCLE - 1e-6).some((star) => isShown(star))).toBe(false);
    // And the canvas draws only what shows: nothing that is not let out, not yet out from under the left block or past the right.
    expect(canvas).toContain("if (star.alpha <= 0 || star.length < MIN_STREAK || !isShown(star)) continue;");
    expect(canvas).toContain("if (star.alpha <= 0 || star.point < MIN_STREAK || !isShown(star)) continue;");
  });

  it("shows that end frame with no script and with reduced motion, and no button there; Apart for everyone else", () => {
    // The stylesheet does it, so there is no flash of the other frame, and it needs no script to do it.
    expect(stageCss).toMatch(/@media \(scripting: none\), \(prefers-reduced-motion: reduce\) \{\s*\.ws-pause \{\s*display: none;\s*\}\s*\.ws-body \{\s*mask: none;\s*\}\s*\}/);
    // Reduced motion: the canvas is never built, so no star is drawn, the pulses never run and the end frame stays as it is.
    expect(stage).toContain("if (!host || reducedMotion) return;");
    expect(stage).toContain("const running = visible && pageVisible && !paused && !reducedMotion;");
    expect(stage).toContain('window.matchMedia("(prefers-reduced-motion: reduce)")');
    expect(stage).toContain("{reducedMotion || unavailable ? null : (");
    // A stage with scripting on and motion allowed is in Apart until the story runs, and its button is the Pause the server sent.
    expect(html).toContain('data-ended="false"');
    expect(html).toContain('<button type="button" class="ws-pause" aria-label="Pause animation">Pause</button>');
    // A stage that cannot play (no 2D context) shows the whole mark too, and has no button.
    expect(stage).toContain("onUnavailable: () => setUnavailable(true)");
    expect(stage).toContain("const whole = unavailable;");
    expect(stage).toContain('data-ended={whole ? "true" : "false"}');
  });

  it("draws the stars in one light ink, and keeps every colour in a token on the stage", () => {
    // Colours written once, in the stage's token rule: the stage, the ink, two light greys for the words, and the one accent.
    expect(token("stage")).toBe("#0b0c0e");
    expect(token("ink")).toBe("#f4f4f2");
    expect(token("text")).toBe("#d6d7da");
    expect(token("muted")).toBe("#a3a5ab");
    expect(token("focus")).toBe("var(--ws-ink)");
    expect(token("accent")).toBe("#f7823f");
    expect([...tokenRule.matchAll(/--ws-[a-z]+:/g)].map((m) => m[0])).toEqual(["--ws-stage:", "--ws-ink:", "--ws-text:", "--ws-muted:", "--ws-focus:", "--ws-accent:"]);
    // Everything else reads a token: no colour literal anywhere else in the stage's CSS, none of the page's light tokens.
    const rest = stageCss.replace(tokenRule, "").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(rest).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(|(?<![\w-])(?:white|black)(?![\w-])|--m-/i);
    expect(rest).toMatch(/\.ws-body \{\s*fill: var\(--ws-ink\);/);
    expect(rest).toMatch(/\.ws-glow \{[^}]*fill: var\(--ws-ink\);/);
    expect(rest).toMatch(/\.ws-live \{[^}]*color: var\(--ws-ink\);/);
    // No base fill: between the stars the bridge is the stage itself, always.
    expect(stageCss).not.toMatch(/ws-fill|fill-opacity/);
    // The drawing is one colour: the accent is read once, by the two command labels, and by nothing that draws (no mark, star, glow
    // or canvas), and there is no blue, no second stroke or fill.
    expect(rest.match(/--ws-accent/g)).toHaveLength(1);
    expect(/\.ws-label__cmd \{[^}]*color: var\(--ws-accent\);/.test(rest)).toBe(true);
    expect(rest.replace(/var\(--ws-accent\)/, "")).not.toMatch(/ember|accent|stroke/i);
    expect(stage).not.toMatch(/ember|tone|accent/i);
    expect(code(stars)).not.toMatch(/ember|tone|accent|#[0-9a-f]{3,6}\b|rgb/i);
    // The canvas has no colour of its own either: it reads the ink from the page, and the mask's black is the only literal.
    expect([...canvas.matchAll(/#[0-9a-f]{3,6}\b/gi)].map((m) => m[0])).toEqual(["#000"]);
    expect(canvas).toContain("getComputedStyle(host).color");
    // One gradient, the streak's, and the points' solid ink: all of that one colour. The bloom is the stars' own light, drawn again.
    expect(canvas.match(/`rgba\(\$\{red\}, \$\{green\}, \$\{blue\}, \$\{opacity\}\)`/g)).toHaveLength(1);
    expect(canvas).toContain("ink = `rgb(${channels[0]}, ${channels[1]}, ${channels[2]})`;");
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
    // The accent is the commands' colour, and it passes AA for small text too (about 7.6 to 1).
    expect(contrast(token("accent")!, stageColour)).toBeGreaterThanOrEqual(4.5);
    // The words are lighter greys than the mark, so the mark stays the brightest thing on the stage.
    expect(luminance(token("text")!)).toBeLessThan(luminance(token("ink")!));
    expect(luminance(token("muted")!)).toBeLessThan(luminance(token("text")!));
    // The meta line and the button are the muted grey, the names are the lighter one, and the commands are the accent.
    expect(stageCss).toMatch(/\.ws-meta \{[^}]*color: var\(--ws-muted\);/);
    expect(stageCss).toMatch(/\.ws-label__cmd \{[^}]*color: var\(--ws-accent\);/);
    expect(stageCss).toMatch(/\.ws-label__name \{[^}]*color: var\(--ws-text\);/);
    expect(stageCss).toMatch(/\.ws-pause \{[^}]*color: var\(--ws-muted\);/);
    expect(plainCss).toMatch(/\.ws-pause:focus-visible \{[^}]*color: var\(--ws-text\);[^}]*outline: 2px solid var\(--ws-focus\);/);
    expect(contrast(token("ink")!, stageColour)).toBeGreaterThanOrEqual(3);
  });

  it("puts one canvas over the bridge and a margin round it: the bridge's width and the mark's whole height and 6 units more all round, as shares of the mark's own", () => {
    // x 131.02 to 284.158 and y -6 to 100 of the mark's 446 by 94, written as the fractions they are: the bloom spills onto the stage here.
    expect(stageCss).toMatch(
      /\.ws-live \{[^}]*position: absolute;[^}]*left: calc\(131\.02 \/ 446 \* 100%\);[^}]*top: calc\(-6 \/ 94 \* 100%\);[^}]*width: calc\(153\.138 \/ 446 \* 100%\);[^}]*height: calc\(106 \/ 94 \* 100%\);[^}]*pointer-events: none;/,
    );
    expect(LIVE).toEqual({ x: 131.02, y: -6, width: 153.138, height: 106 });
    // The same numbers, from the constants and not from the page: the stylesheet is held to them.
    const fraction = (n: number, of: number) => `calc(${n} / ${of} * 100%)`;
    for (const declaration of [
      `left: ${fraction(LIVE.x, MARK_BOX.width)};`,
      `top: ${fraction(LIVE.y, MARK_BOX.height)};`,
      `width: ${fraction(LIVE.width, MARK_BOX.width)};`,
      `height: ${fraction(LIVE.height, MARK_BOX.height)};`,
    ]) {
      expect(stageCss).toContain(declaration);
    }
    // It holds the bridge and its fillets whole (which the mark is cut open at), and the mark's box from top to bottom.
    expect(FIELD).toEqual({ x: 137.02, y: 21.608, width: 141.138, height: 55.7807 });
    expect(LIVE.x).toBeLessThan(FIELD.x);
    expect(LIVE.x + LIVE.width).toBeGreaterThan(FIELD.x + FIELD.width);
    expect(LIVE.y).toBeLessThan(0);
    expect(LIVE.y + LIVE.height).toBeGreaterThan(MARK_BOX.height);
    // It is in the picture's box, in front of the SVG, and the SVG is the box's other layer.
    expect(stage).toContain('<div ref={liveRef} className="ws-live" />');
    expect(stage.indexOf('className="ws-live"')).toBeLessThan(stage.indexOf("<Mark "));
    expect(stageCss).toMatch(/\.ws-svg \{[^}]*position: absolute;[^}]*inset: 0;[^}]*z-index: 0;/);
    expect(stageCss).toMatch(/\.ws-live \{[^}]*z-index: 1;/);
  });

  it("is drawn in one canvas, with Canvas 2D: no WebGL, no blurred shadows, no filter, light that adds up, a frame cap and a capped pixel ratio", () => {
    expect(stage).not.toMatch(/<canvas|getContext|webgl|WebGL/i);
    // The visible canvas, and the offscreen ones the bloom is made of (one helper makes them): nothing else is made.
    expect(canvas.match(/document\.createElement\("canvas"\)/g)).toHaveLength(2);
    expect(canvas.match(/\.getContext\("2d"\)/g)).toHaveLength(2);
    expect(canvas).toContain('element.getContext("2d")');
    expect(code(canvas)).not.toMatch(/webgl|WebGL|shadowBlur|\bfilter\b|OffscreenCanvas|ImageData|getImageData/);
    expect(canvas).toContain('g.globalCompositeOperation = "lighter";');
    expect(canvas).toContain('soft.ctx.globalCompositeOperation = "lighter";');
    // The ink never goes past itself: after the stars add up, every pixel is the ink again (keeping its alpha), and the bloom is laid over them as plain light of the same ink, not added.
    expect(canvas.match(/"source-in"/g)).toHaveLength(1);
    expect(canvas).toContain("g.fillStyle = ink;\n    g.fillRect(0, 0, target.width, target.height);");
    expect(canvas.match(/"lighter"/g)).toHaveLength(2);
    expect(canvas).toContain("const MAX_DPR = 2;");
    expect(canvas).toContain("Math.min(window.devicePixelRatio || 1, MAX_DPR)");
    expect(canvas).toContain("const FRAME_MS = 1000 / 60;");
    expect(canvas).toContain("frameDue(now, lastFrame, FRAME_MS)");
    // A stalled frame never skips the clock ahead.
    expect(canvas).toContain("Math.min(MAX_STEP, (now - lastFrame) / 1000)");
    // The one gradient is made once, in a unit box (the streak's); each star is a transform of it, so a frame makes no gradient
    // and no path. The bloom has none: it is the stars' own light, drawn again.
    expect(canvas.match(/createLinearGradient\(/g)).toHaveLength(1);
    expect(canvas).not.toMatch(/createRadialGradient|createPattern/);
    expect(canvas).toContain("createLinearGradient(0, 0, 1, 0)");
    expect(canvas).toContain("for (const [offset, opacity] of TAIL_STOPS) tail.addColorStop(");
    expect(canvas).toContain("g.fillRect(0, 0, 1, 1);");
    expect(canvas).not.toMatch(/beginPath|arc\(|moveTo|lineTo|stroke\(/);
    // The crisp stars are cut to the supplied path in one pass, on the star layer only, which makes their edge the mark's own;
    // the bloom is not cut, so it spills past the bridge's top and bottom edges.
    expect(canvas).toContain('import { HYPHER_MARK_PATH } from "../hypherMarkPath";');
    expect(canvas.match(/new Path2D\(HYPHER_MARK_PATH\)/g)).toHaveLength(1);
    expect(canvas.match(/"destination-in"/g)).toHaveLength(1);
    expect(canvas.match(/\.fill\(mark\)/g)).toHaveLength(1);
    expect(canvas).toContain("g.fill(mark);");
    // The crisp stars are painted on the bridge's box only (a clip, so nothing is painted on a block), and the bloom is not clipped.
    expect(canvas).toContain("bridge.rect(FIELD.x - SEAM, FIELD.y, FIELD.width + 2 * SEAM, FIELD.height);");
    expect(canvas).toContain("const SEAM = 1;");
    expect(canvas.match(/\.clip\(/g)).toHaveLength(1);
    expect(canvas).toContain("g.clip(bridge);");
    expect(canvas).toContain("g.setTransform(scaleX, 0, 0, scaleY, -LIVE.x * scaleX, -LIVE.y * scaleY);");
    // Only what shows is drawn, and a near star's faint glow comes from the one constant.
    expect(canvas.match(/!isShown\(star\)\) continue;/g)).toHaveLength(2);
    expect(canvas).toContain("star.alpha * GLOW.alpha");
    // The bloom: the star layer halved step by step (a plain average of two by two pixels each time, so a copy never shimmers),
    // the copies added into one small canvas, and that drawn up over the stars once, added.
    expect(canvas).toContain("step.ctx.drawImage(from.canvas, 0, 0, from.width, from.height, 0, 0, step.width, step.height);");
    expect(canvas).toContain("size = { width: Math.max(1, Math.ceil(size.width / 2)), height: Math.max(1, Math.ceil(size.height / 2)) };");
    expect(canvas).toContain("copies = BLOOM.map((pass) => Math.max(1, Math.round(Math.log2(pass.divisor * dpr))) - 1);");
    expect(canvas).toContain("ctx.drawImage(soft.canvas, 0, 0, soft.width, soft.height, 0, 0, canvas.width, canvas.height);");
    expect(canvas).toContain("if (blooming) bloomUp();");
    expect(canvas.match(/\.drawImage\(/g)).toHaveLength(4);
    expect(stage).not.toMatch(/framer-motion|from "motion/);
  });

  it("is built after the page has painted, fresh on every mount, and shows the whole mark if it cannot be built", () => {
    // Like the long-exposure hero: the canvas is made in the effect, never on the server, and idle-scheduled.
    expect(canvas).toContain("window.requestIdleCallback(build, { timeout: 600 })");
    expect(canvas).toContain("window.setTimeout(build, 80)");
    expect(canvas).toContain("hooks.onUnavailable(); // no 2D context: no story, and the stage shows the whole mark");
    expect(stage).toContain("const warp = startWarpCanvas(");
    expect(stage).toContain("warp.dispose();");
    // It draws its first frame, the first turn's start (START_OFFSET, into the build), as soon as it has a size, never a half-made one, and a stage that is not laid out waits.
    expect(canvas).toContain("if (cssWidth < 1 || cssHeight < 1) return false;");
    expect(canvas).toContain("if (ready || disposed || !canvas || canvas.width < 2) return;");
    expect(canvas).toContain('host.setAttribute("data-ready", "true");');
    expect(canvas).toContain('host.removeAttribute("data-ready");');
    // There is no still to cross-fade from, so nothing fades: the canvas is empty in the calm, and the stage has no transition at all.
    expect(plainCss).not.toMatch(/\.ws-canvas \{[^}]*(opacity|transition)/);
    expect(plainCss).not.toMatch(/data-ready/);
    expect(plainCss).not.toMatch(/transition/);
    // Dispose gives the server's stage back: the glows at nothing. A canvas that cannot make its second canvas gives up the same way.
    expect(canvas).toContain('for (const name of GLOW_NAMES) parts.glows[name]?.style.removeProperty("opacity");');
    expect(canvas).toContain("abandon(); // a second canvas could not be made: no story, and the stage shows the whole mark");
  });

  it("has its one frame loop in the canvas module, and nowhere else in the stage", () => {
    for (const source of [stage, stars]) {
      expect(source).not.toMatch(/requestAnimationFrame|cancelAnimationFrame|setTimeout|setInterval|requestIdleCallback|performance\.now|Date\.now|Math\.random/);
      expect(source).not.toMatch(/getBoundingClientRect|getComputedStyle|ResizeObserver|\.style\b|setProperty|innerHTML|\.animate\(|getAnimations/);
    }
    expect(canvas.match(/raf = requestAnimationFrame\(/g)).toHaveLength(2); // the loop's first call, and the tick's next
    expect(canvas.match(/cancelAnimationFrame\(raf\)/g)).toHaveLength(3); // stopped by sync, by dispose, and by giving up
    expect(canvas).not.toMatch(/Math\.random|setInterval|Date\.now|performance\.now/);
    // The module that decides what happens has no clock of its own and nothing from the page.
    expect(code(stars)).not.toMatch(/document|window|navigator|performance|Date|import .* from "react"/);
    expect(stars).toContain("export function createStarField(");
    expect(stars).toContain("export function seeded(seed: number)");
    // The story is one clock: the timeline, the intensity, the density, the exposure, the bloom and the glows are all functions of it, read in the one loop.
    expect(stars).toContain("export function intensityAt(time: number): number");
    expect(stars).toContain("export function speedAt(time: number): number");
    expect(stars).toContain("export function warpClock(time: number): number");
    expect(stars).toContain("export function densityAt(time: number): number");
    expect(stars).toContain("export function glowAt(name: GlowName, time: number): number");
    expect(stars).toContain("export const bloomAt = (time: number)");
    expect(code(stars)).not.toMatch(/fillAt|pulseAt|starLightAt|LOCK|PULSE|DURATION/);
    expect(code(canvas).match(/\bclock\b/g)!.length).toBeGreaterThan(8);
  });

  it("runs the loop only when the stage is mostly on screen, the tab is visible, the visitor has not paused it and motion is allowed", () => {
    expect(stage).toContain("const running = visible && pageVisible && !paused && !reducedMotion;");
    expect(stage).toContain('data-running={running ? "true" : "false"}');
    expect(stage).toContain('document.visibilityState !== "hidden"');
    expect(stage).toContain("new IntersectionObserver");
    expect(stage).toContain("observer.disconnect()");
    expect(stage).toContain('window.matchMedia("(prefers-reduced-motion: reduce)")');
    expect(stage).toContain("warpRef.current?.setRunning(running);");
    // It starts once at least 40 per cent of the stage is on screen: the threshold, and the test of the ratio it reports.
    expect(stage).toContain("const ON_SCREEN = 0.4;");
    expect(stage).toContain("{ threshold: ON_SCREEN }");
    expect(stage).toContain("setVisible(entry.intersectionRatio >= ON_SCREEN)");
    // The server's first frame is a stopped one, and the story does not start before the stage is seen.
    expect(stage).toContain("const [visible, setVisible] = useState(false);");
    // In the canvas module the loop is switched on and off in one place, and off means stopped completely.
    expect(canvas).toContain("const run = ready && wanted && !disposed;");
    expect(canvas).toContain("if (run && !raf) {");
    expect(canvas).toContain("} else if (!run && raf) {");
    expect(canvas).toContain("setRunning(running: boolean) {");
    // The clock moves only while frames run, and picks up where it left off: no catching up.
    expect(canvas).toContain("lastFrame = 0;\n      raf = requestAnimationFrame(tick);");
    expect(canvas).toContain("const dt = lastFrame === 0 ? 0 :");
    expect(canvas).toContain("clock = (clock + dt) % CYCLE;");
    // The first turn of a mount starts at the offset and every later one at 0: the clock begins there and the wrap above is the only way round.
    expect(canvas).toContain("let clock = turnTime(START_OFFSET);");
    expect(stars).toMatch(/export const START_OFFSET = 2\.[5-9]\d*;|export const START_OFFSET = 3(\.0)?;/);
    expect(code(canvas).match(/START_OFFSET/g)).toHaveLength(2); // the import and the clock's start: the wrap does not use it
  });

  it("loops: the clock goes round one turn of about 8.4 seconds, with no hold, no lock and no stop, and paints nothing in the rest at the end", () => {
    expect(stars).toContain("export const CYCLE = 8.4;");
    expect(canvas).toContain("clock = (clock + dt) % CYCLE;");
    expect(canvas).toContain("const resting = (t: number) => t >= TIMES.dark;");
    expect(canvas).toContain("if (!(resting(before) && resting(clock))) draw();");
    // There is no hold, no release, no fill and no lock left, and no end to tell the stage about, and nothing to replay.
    for (const source of [canvas, stars, stage]) expect(code(source)).not.toMatch(/holding|\bLOOP\b|DURATION|release|fillAt|\block\b|\bseal|onEnd|replay|finished|setEnded/i);
    // (How many frames it draws is proved by running the loop, in warpCanvas.test.ts.)
  });

  it("has a button that is Pause and Play, hidden until keyboard focus, and none where nothing moves", () => {
    // The two states, with the words and the labels a visitor and a screen reader get.
    expect(heroButton({ paused: false })).toEqual({ text: "Pause", label: "Pause animation" });
    expect(heroButton({ paused: true })).toEqual({ text: "Play", label: "Play animation" });
    expect(stage).toContain("aria-label={button.label}");
    expect(stage).toContain("{button.text}");
    expect(stage).toContain("const button = heroButton({ paused });");
    expect(stage).toContain('className="ws-pause"');
    expect(stage.match(/<button/g)).toHaveLength(1);
    expect(html.match(/<button/g)).toHaveLength(1);
    // Pause and Play toggle.
    expect(stage).toContain("setPaused((value) => !value)");
    // It is in the DOM (so a keyboard and a screen reader reach it) but, by default, clipped to nothing: no one else sees it or can hit it.
    const hidden = rule(".ws-pause")!;
    expect(hidden).toMatch(/position: absolute;/);
    expect(hidden).toMatch(/width: 1px;[^}]*height: 1px;[^}]*margin: -1px;[^}]*padding: 0;[^}]*overflow: hidden;[^}]*clip-path: inset\(50%\);[^}]*white-space: nowrap;/);
    expect(hidden).not.toMatch(/display: none|visibility|opacity|min-width|min-height|pointer-events/);
    // On keyboard focus it appears in the stage's bottom-right, like a skip link: a 44px target with the focus ring.
    const shown = rule(".ws-pause:focus-visible")!;
    expect(shown).toMatch(/width: auto;[^}]*height: auto;[^}]*min-width: 44px;[^}]*min-height: 44px;/);
    expect(shown).toMatch(/overflow: visible;[^}]*clip-path: none;/);
    expect(shown).toMatch(/outline: 2px solid var\(--ws-focus\);[^}]*outline-offset: 2px;/);
    expect(hidden).toMatch(/right: 12px;[^}]*bottom: 12px;/);
    expect(plainCss).toMatch(/@container \(min-width: 640px\) \{\s*\.ws-pause \{\s*right: 20px;\s*bottom: 18px;/);
    // Not on hover and not on plain focus: a mouse and a finger never see it. And it is gone where nothing moves.
    expect(plainCss).not.toMatch(/\.ws-pause:(hover|focus|active)\b(?!-visible)/);
    expect(plainCss).toMatch(/@media \(scripting: none\), \(prefers-reduced-motion: reduce\) \{\s*\.ws-pause \{\s*display: none;/);
  });

  it("puts each agent's name and command under its block, and nothing under the bridge: the blocks' centres are 15.4% and 81.2% of the mark", () => {
    expect(stage).toContain('<Label side="from" name={FROM.name} command={FROM.save} />');
    expect(stage).toContain('<Label side="to" name={TO.name} command={TO.resume} />');
    expect(stage.match(/<Label /g)).toHaveLength(2);
    expect(stageCss).toMatch(/\.ws-label \{[^}]*grid-area: 1 \/ 1;[^}]*position: relative;[^}]*left: 15\.4%;[^}]*translate: -50% 0;/);
    expect(stageCss).toMatch(/\.ws-label--to \{\s*left: 81\.2%;/);
    expect(stageCss.match(/\.ws-label--[a-z]+ \{/g)).toEqual([".ws-label--to {"]);
    expect(stageCss).toMatch(/\.ws-labels \{[^}]*margin-top: max\(16px, calc\(var\(--ws-mark\) \* 0\.042\)\);/);
    // The blocks' own centres, in the mark's units: the left block is x 0 to 137.02, the right one runs 278.158 to the box's edge, 446.
    const centres = { from: EDGE.left / 2 / MARK_BOX.width, to: (EDGE.right + MARK_BOX.width) / 2 / MARK_BOX.width };
    expect(Math.abs(68.51 / MARK_BOX.width - 0.154)).toBeLessThan(0.001);
    expect(Math.abs(362.079 / MARK_BOX.width - 0.812)).toBeLessThan(0.001);
    // And the stylesheet's percentages are those centres, to a tenth of a per cent.
    expect(stageCss).toContain(`left: ${(centres.from * 100).toFixed(1)}%;`);
    expect(stageCss).toMatch(new RegExp(`\\.ws-label--to \\{\\s*left: ${(centres.to * 100).toFixed(1).replace(".", "\\.")}%;`));
  });

  it("says everything in the site's own fonts: Geist in sans for the name, mono for the commands and the meta line", () => {
    expect(stageCss).toMatch(/\.ws-label__name \{[^}]*font-family: var\(--font-sans\);[^}]*font-size: var\(--ws-name\);[^}]*font-weight: 500;/);
    expect(stageCss).toMatch(/\.ws-label__cmd \{[^}]*font-family: var\(--font-mono\);[^}]*font-size: var\(--ws-cmd\);/);
    expect(stageCss).toMatch(/\.ws-meta \{[^}]*position: absolute;[^}]*left: 16px;[^}]*top: 16px;/);
    expect(stageCss).toMatch(/@container \(min-width: 640px\) \{\s*\.ws-meta \{\s*left: 28px;\s*top: 24px;/);
    for (const m of stageCss.matchAll(/font-family: ([^;]+);/g)) expect(m[1]).toMatch(/^var\(--font-(sans|mono)\)$/);
    expect(stage).not.toMatch(/next\/font|@import|<link/);
  });

  // ── The blocks' pulses ─────────────────────────────────────────────────────────────────────────
  const glowSvgs = [...html.matchAll(/<svg class="ws-glow ws-glow--(fromBloom|from|toBloom|to)".*?<\/svg>/g)];
  /** The rule for a selector, as its declarations: the first rule that starts with it. */
  const rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.[\]()*+?^$|]/g, "\\$&")} \\{([^}]*)\\}`).exec(plainCss)?.[1];

  it("has a tight glow and a wider bloom behind each block: an svg of the mark's own size for each, the supplied path cut at the bridge's edge and blurred once, hidden", () => {
    expect(glowSvgs.map((m) => m[1])).toEqual([...GLOW_NAMES]);
    expect(glowSvgs.map((m) => m[1])).toEqual(["fromBloom", "from", "toBloom", "to"]);
    expect(stage.match(/<Glow /g)).toHaveLength(1);
    expect(stage).toContain("{GLOW_NAMES.map((name) => (");
    expect(stage).toContain("<Glow key={name} name={name} glowRef={(node) => void (glowRefs.current[name] = node)} />");
    for (const [markup, name] of glowSvgs as unknown as [string, (typeof GLOW_NAMES)[number]][]) {
      const { side, blur } = GLOWS[name];
      expect(markup).toContain('viewBox="0 0 446 94"');
      expect(markup).toContain('aria-hidden="true"');
      expect(markup).toContain('focusable="false"');
      // The supplied mark by reference, never copied: its path is in the markup once, in the mark's own svg.
      expect(markup).not.toContain(HYPHER_MARK_PATH);
      expect(markup).not.toContain("<path");
      expect(markup).toContain(`<use href="#ws-outline" clip-path="url(#ws-block-${side})"></use>`);
      // Cut at the bridge's edge: the left block is the mark up to x 137.02, the right block from x 278.158. The tight glow makes the
      // cut and the bloom of the same block uses it, so the cut is written twice, once for each block, and not four times.
      const box = HALO[side];
      const clip = `<clipPath id="ws-block-${side}"><rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}"></rect></clipPath>`;
      if (name === side) expect(markup).toContain(clip);
      else expect(markup).not.toContain("<clipPath");
      // One blur, written into the svg and static; wide enough that it is never cut short.
      expect(markup.match(/<feGaussianBlur /g)).toHaveLength(1);
      expect(markup).toContain(`<feGaussianBlur stdDeviation="${blur}"></feGaussianBlur>`);
      const region = glowRegion(name);
      expect(markup).toContain(`<filter id="ws-halo-${name}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB" x="${region.x}" y="${region.y}" width="${region.width}" height="${region.height}">`);
      expect(markup).toContain(`<g filter="url(#ws-halo-${name})">`);
      // Nothing in it moves or has a colour of its own.
      expect(markup).not.toMatch(/<animate|<set|<style|style=|fill=|opacity|transform/);
    }
    expect(html.match(/<clipPath /g)).toHaveLength(2);
    expect(html.match(/<feGaussianBlur /g)).toHaveLength(4);
    expect(HALO.from.x + HALO.from.width).toBe(EDGE.left);
    expect(HALO.to.x).toBe(EDGE.right);
    // Behind the mark: in the picture's box before the canvas and the mark's own svg, the wide bloom behind its tight glow.
    const at = (needle: string) => html.indexOf(needle);
    expect(at('<div class="ws-mark">')).toBeLessThan(at('<svg class="ws-glow ws-glow--fromBloom"'));
    expect(at('<svg class="ws-glow ws-glow--fromBloom"')).toBeLessThan(at('<svg class="ws-glow ws-glow--from"'));
    expect(at('<svg class="ws-glow ws-glow--from"')).toBeLessThan(at('<svg class="ws-glow ws-glow--toBloom"'));
    expect(at('<svg class="ws-glow ws-glow--toBloom"')).toBeLessThan(at('<svg class="ws-glow ws-glow--to"'));
    expect(at('<svg class="ws-glow ws-glow--to"')).toBeLessThan(at('<div class="ws-live"'));
    expect(at('<div class="ws-live"')).toBeLessThan(at('<svg class="ws-svg"'));
    expect(rule(".ws-glow")).toMatch(/z-index: 0;/);
    expect(rule(".ws-svg")).toMatch(/z-index: 0;/);
    expect(rule(".ws-live")).toMatch(/z-index: 1;/);
    // The same box as the mark, in the mark's one colour, and it may reach past the box: nothing around it clips.
    expect(rule(".ws-glow")).toMatch(/position: absolute;[^}]*inset: 0;[^}]*width: 100%;[^}]*height: 100%;[^}]*overflow: visible;[^}]*fill: var\(--ws-ink\);/);
    for (const selector of [".ws", ".ws-stage", ".ws-figure", ".ws-mark"]) expect(rule(selector), selector).not.toMatch(/overflow|clip|contain:/);
  });

  it("animates opacity and nothing else, and only the glows': the bloom layers too, with no filter, transform, stroke or geometry written, and nothing in CSS", () => {
    // The only thing the frame loop writes to the page besides the canvas: each glow's opacity, tight and bloom alike.
    const writes = code(canvas)
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /opacity/.test(line) && /style|setAttribute|removeAttribute/.test(line));
    expect(writes.sort()).toEqual(['for (const name of GLOW_NAMES) parts.glows[name]?.style.removeProperty("opacity");', "glow.style.opacity = opacity;"].sort());
    expect([...code(canvas).matchAll(/\.style\b/g)]).toHaveLength(2);
    expect(code(canvas)).not.toMatch(/style\.(?!opacity|removeProperty)|setProperty|\.animate\(|getAnimations|animationPlayState|classList|transform =/);
    // Every glow is written, and each from its own curve on the one clock.
    expect(canvas).toContain("for (const name of GLOW_NAMES) {");
    expect(canvas).toContain("const opacity = glowOpacity(name, clock).toFixed(3);");
    // Not a line of the stage's script touches them: no timers, no animations made from script, no style written.
    for (const source of [stage, stars]) expect(code(source)).not.toMatch(/animationPlayState|\.animate\(|getAnimations|setTimeout|setInterval|\.style\b|setProperty/);
    // The glows and the blocks keep what they are made of: nothing in the stylesheet touches them in a transition or an animation,
    // and the blur is in the svg (which is painted once), never a CSS filter.
    expect(rule(".ws-glow")).not.toMatch(/transition|animation|filter|transform|will-change|stroke/);
    expect(plainCss).not.toMatch(/animation|infinite|@keyframes|filter:/);
    expect(rule(".ws-glow")).toMatch(/opacity: 0;/);
  });

  it("takes every glow from the story's own clock, never from a loop of its own: the left block's builds first and the right block's flares as the stream is delivered", () => {
    // The timing is the story's (warpStars.ts, GLOWS), not the stylesheet's: no cycle, no delay, no repeat.
    expect(plainCss).not.toMatch(/infinite|animation-delay|animation-duration|--ws-beat|--ws-lag|--ws-peak/);
    expect(stars).not.toContain("infinite");
    expect(canvas).not.toMatch(/infinite|setInterval|iterationCount|iterations/);
    expect(glowAt("from", 3)).toBeGreaterThan(glowAt("to", 3));
    expect(glowAt("to", TIMES.flare)).toBe(GLOWS.to.peak);
    expect(glowAt("to", TIMES.flare)).toBeGreaterThan(glowAt("from", TIMES.flare));
    // The glows are painted from the one frame loop's clock, in the same frame as the stars.
    expect(canvas).toContain("const opacity = glowOpacity(name, clock).toFixed(3);");
    // Strong, with bloom: the tight glow is at 0.6 to 0.75 at the flare, and the bloom is wider and fainter.
    expect(GLOWS.to.peak).toBeGreaterThanOrEqual(0.6);
    for (const name of GLOW_NAMES) expect(GLOWS[name].peak).toBeLessThanOrEqual(0.75);
  });

  it("has no script, no animation and no timer for the glows: they sit at nothing until the story's clock lifts them, and are at nothing at the end", () => {
    expect(rule(".ws-glow")).toMatch(/opacity: 0;/);
    expect(html).toContain('<div class="ws" data-running="false" data-ended="false">');
    // The first state is a stopped one, and the glows are at nothing in it: nothing on them but their classes and their box.
    expect(glowSvgs).toHaveLength(4);
    for (const [markup] of glowSvgs) expect(markup).not.toMatch(/data-running|opacity|style=/);
    // Nothing in the stylesheet reaches them in a media query either: with no script or with reduced motion they are at rest, as they are.
    expect(plainCss).not.toMatch(/@media[^{]*\{[^}]*\.ws-glow/);
    expect(plainCss).not.toMatch(/animation/);
    expect(code(canvas)).not.toMatch(/ws-glow|ws-pulse|halo/i);
    expect(code(stage)).not.toMatch(/ws-pulse/);
  });

  it("keeps the server's markup for the stage small: the 750-star still is gone, and what is left is the blocks, four glows and the labels", () => {
    const bytes = Buffer.byteLength(html);
    expect(bytes).toBeLessThanOrEqual(BUDGET);
    // What it was: a path of about 40 bytes for each of 750 stars made it 37.9 KB. Now it is the mark's path once, four
    // glows that use it by reference (a bloom shares its block's cut), a mask, two labels, the button and the words.
    expect(Buffer.byteLength(svg)).toBeLessThan(1_300);
    expect(bytes).toBeLessThan(4_100);
    expect(html.match(/<path /g)).toHaveLength(1);
    expect(html.match(/<rect /g)!.length).toBeLessThanOrEqual(8);
    // And it is the same markup every time the server writes it.
    expect(renderToStaticMarkup(createElement(MarketingHeroStage))).toBe(html);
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
      expect(source).not.toMatch(/ribbon|\blanes?\b|skew|SLANT|dasharray|dashoffset|LANES|GAPS|conduit|photo|PHOTOS|WarpStill|warpField|HANDOFF_PHASE|handoffCaption|data-phase|data-dir|DemoPhase|handoff__|dither|DemoCanvas|MARK_CLIPS|AgentMark/i);
    }
    expect(css).not.toMatch(/\.rb(\[|-|\s*\{)|@keyframes rb-|Hero "Ribbon"|--rb-|rb-line|rb-flow/);
    expect(css).not.toMatch(/\.wp(\[|-|\s*\{)|Hero "Warp"|@keyframes wp-|--wp-/);
    expect(css).not.toMatch(/\.cd(\[|-|\s*\{)|@keyframes cd-|Hero "Conduit"|--orb-clip|--mark-clip/);
    expect(css).not.toMatch(/\.handoff(\[|__|\s*\{)|data-phase|ht-clip|ht-flash|@keyframes ht-|@keyframes caption-in|chip-dissolve|chip-reform|--dm-/);
    expect(read("./marketingHeroDemo.ts")).not.toMatch(/HANDOFF_PHASE|HandoffPhase|handoffCaption|CHIP_NEAR_PCT|CHIP_FAR_PCT|CHIP_PITCH_PX/);
    // Nor of the endless loop this story replaced: no 4 s beat, no still frame, no ws-pulse keyframes.
    expect(css).not.toMatch(/@keyframes ws-pulse|--ws-beat|--ws-lag|--ws-peak|\.ws-stars|\.ws-tail/);
  });
});

describe("section eyebrows", () => {
  it("are crisp mono labels, all caps and tracked tight, set by the one class they share", () => {
    // The class has an earlier, plainer rule; the last one is what wins, and it is where the labels are set.
    const rules = [...css.matchAll(/(?:^|\n)\.marketing-eyebrow \{([^}]*)\}/g)].map((m) => m[1]);
    expect(rules.length).toBeGreaterThan(0);
    const last = rules[rules.length - 1];
    expect(last).toMatch(/font-family: var\(--font-mono\);/);
    expect(last).toMatch(/font-size: 11px;/);
    expect(last).toMatch(/letter-spacing: 0\.05em;/);
    expect(last).toMatch(/text-transform: uppercase;/);
    // Small text: its colour passes AA on the page (--m-muted, 4.7:1), not the fainter grey it had.
    expect(last).toMatch(/color: var\(--m-muted\);/);
    // Every section intro, and the closing card, use that class and no eyebrow class of their own.
    expect(landingPage.match(/className="marketing-eyebrow"/g)).toHaveLength(2);
    expect(landingPage.match(/eyebrow"/g)).toHaveLength(2);
    // The longer mono sentence under the demo stays in sentence case.
    expect(css).not.toMatch(/\.marketing-switch__caption \{[^}]*text-transform/);
  });
});

describe("door marks", () => {
  it("has a mark for every door, drawn in ink and hidden from assistive tech, with the name shown as text beside it", () => {
    for (const door of LANDING_DOORS.items) expect(AGENT_MARK_NAMES).toContain(door.name);
    expect(LANDING_DOORS.items.map((door) => door.name)).toEqual(["Cursor", "Claude Code", "Codex CLI", "Any other agent"]);
    expect(landingPage).toContain('<AgentMark name={door.name} className="marketing-door__mark" />');
    // The name is visible, once: no visually hidden copy for a screen reader to read a second time.
    expect(landingPage).toContain('<span className="marketing-door__name">{door.name}</span>');
    expect(landingPage).not.toContain('<span className="sr-only">{door.name}</span>');
    const doorsStart = landingPage.indexOf('<div className="marketing-doors">');
    const doorsEnd = landingPage.indexOf("</section>", doorsStart);
    expect(landingPage.slice(doorsStart, doorsEnd)).not.toContain("sr-only");
    expect(read("./agentLogos.tsx")).toContain('aria-hidden="true"');
    expect(read("./agentLogos.tsx")).toContain('fill="currentColor"');
    expect(css).toMatch(/\.marketing-door__mark \{[^}]*width: 30px;[^}]*height: 30px;[^}]*color: var\(--m-ink\);/);
    // The name is a short sans label in ink: 15px, weight 500. The status pill stays on the right of the head.
    expect(css).toMatch(/\.marketing-door h3 \{[^}]*display: flex;[^}]*align-items: center;[^}]*font-family: var\(--font-sans\);[^}]*font-size: 15px;[^}]*font-weight: 500;[^}]*color: var\(--m-ink\);/);
    expect(css).toMatch(/\.marketing-door__head \{[^}]*justify-content: space-between;/);
  });

  it("has a plug for any other agent, in whole units on the 24 grid, in ink, and no cloud", () => {
    const logos = read("./agentLogos.tsx");
    expect(AGENT_MARK_NAMES).toEqual(["Cursor", "Claude Code", "Codex CLI", "Any other agent"]);
    expect(logos).toContain('"Any other agent": PlugGlyph,');
    expect(logos).toContain("export function PlugGlyph");
    expect(logos).toContain('shapeRendering="crispEdges"');
    expect(logos).not.toMatch(/cloud/i);
    const rects = [...logos.matchAll(/^ {2}\[(\d+), (\d+), (\d+), (\d+)\],$/gm)].map((m) => m.slice(1).map(Number));
    // Two prongs, a body of scan-line bars and a cord: all whole units, all inside the 24 grid, all centred on x 12.
    expect(rects).toHaveLength(7);
    const [leftProng, rightProng, ...centred] = rects;
    for (const [x, y, w, h] of rects) {
      expect(x + w).toBeLessThanOrEqual(24);
      expect(y + h).toBeLessThanOrEqual(24);
    }
    for (const [x, , w] of centred) expect(x + w / 2).toBe(12);
    expect(leftProng[0] + leftProng[2] / 2 + (rightProng[0] + rightProng[2] / 2)).toBe(24);
  });

  it("no longer says the marks are unmounted", () => {
    expect(read("./agentLogos.tsx")).not.toMatch(/not mounted|unused|not used/i);
  });
});

// ── The page's colours ─────────────────────────────────────────────────────────────────────────
// One accent, a bright orange (the hero demo's own), for what is current, changed or needs the human. Plain status and labels are
// neutral, green stays for "supported" and "automatic", and the periwinkle blue the page used to have is gone.

const rgbOf = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
const hexOf = ([r, g, b]: number[]) => `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;
/** `colour` at `alpha`, laid over the opaque `base`: what a visitor's eye gets. */
const over = (colour: string, alpha: number, base: string) => hexOf(rgbOf(colour).map((c, i) => c * alpha + rgbOf(base)[i] * (1 - alpha)));
/** The hue (0 to 360), saturation and lightness (0 to 1) of an rgb colour. */
function hsl(r: number, g: number, b: number): [number, number, number] {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const max = Math.max(x, y, z);
  const min = Math.min(x, y, z);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === x ? (y - z) / d + (y < z ? 6 : 0) : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
  return [h * 60, s, l];
}

describe("the page's colours: one orange accent, neutral labels, green kept, no blue", () => {
  /** The marketing CSS: the token rule the marketing pages set their colours in, and the marketing block from its first rule to its last. */
  const tokenStart = css.indexOf("body:has(.marketing-root) {");
  const tokenRuleText = css.slice(tokenStart, css.indexOf("\n}\n", tokenStart) + 3);
  const marketingStart = css.indexOf("/* Public marketing — light paper.");
  const marketingEnd = css.indexOf(".capture-home {\n  position: relative;");
  const marketingCss = tokenRuleText + css.slice(marketingStart, marketingEnd);
  /** What the marketing CSS does, not what it says. */
  const marketingCode = marketingCss.replace(/\/\*[\s\S]*?\*\//g, "");
  const tokenCode = tokenRuleText.replace(/\/\*[\s\S]*?\*\//g, "");
  const mToken = (name: string) => new RegExp(`--${name}: ([^;]+);`).exec(tokenCode)?.[1];
  /** The declarations of every rule for a selector, in order (a media query's too). */
  const rules = (selector: string) =>
    [...marketingCode.matchAll(new RegExp(`(?:^|\\n)[ \\t]*${selector.replace(/[.[\]()*+?^$|]/g, "\\$&")} \\{([^}]*)\\}`, "g"))].map((m) => m[1]);
  const lastRule = (selector: string) => rules(selector).at(-1);
  const wsAccent = /--ws-accent: ([^;]+);/.exec(css)![1];

  it("has the demo's orange as its one accent, and no blue one", () => {
    expect(marketingStart).toBeGreaterThan(0);
    expect(marketingEnd).toBeGreaterThan(marketingStart);
    expect(mToken("m-accent")).toBe("#f7823f");
    expect(mToken("m-accent")).toBe(wsAccent);
    expect(mToken("m-accent-deep")).toBeUndefined();
    expect(marketingCss).not.toMatch(/--m-accent-deep|--vc-accent|--t-indigo/);
    for (const name of ["m-accent", "m-accent-ink", "m-accent-soft", "m-chip-fill", "m-chip-ink"]) expect(mToken(name), name).toBeTruthy();
    // The shared accent, as the marketing pages' own components see it, is the text-safe ink: it never fills with the bright orange.
    expect(mToken("accent")).toBe(mToken("m-accent-ink"));
    // The app's own tokens are not here: they are in their own rules, which this change did not touch.
    expect(css.slice(0, tokenStart)).not.toMatch(/--m-accent/);
  });

  it("has an orange ink for text that passes AA (4.5 to 1) on white, on the page and on the soft orange it sits on", () => {
    const ink = mToken("m-accent-ink")!;
    const accent = mToken("m-accent")!;
    const soft = /rgba\(247, 130, 63, ([\d.]+)\)/.exec(mToken("m-accent-soft")!)!;
    expect(ink).toMatch(/^#[0-9a-f]{6}$/);
    expect(ink).toBe("#b34809");
    // The bright orange is not for small text on a light field: that is what the ink is for.
    expect(contrast(accent, "#ffffff")).toBeLessThan(3);
    expect(contrast(accent, "#fdfcfc")).toBeLessThan(3);
    // The ink is the same hue, darker.
    const [accentHue] = hsl(...rgbOf(accent));
    const [inkHue, , inkLight] = hsl(...rgbOf(ink));
    expect(Math.abs(inkHue - accentHue)).toBeLessThan(3);
    expect(inkLight).toBeLessThan(hsl(...rgbOf(accent))[2]);
    expect(contrast(ink, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ink, "#fdfcfc")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ink, "#ffffff")).toBeCloseTo(5.46, 1);
    expect(contrast(ink, "#fdfcfc")).toBeCloseTo(5.33, 1);
    // On a chip: the soft orange over white (a mock-up card) and over the page.
    for (const base of ["#ffffff", "#fdfcfc"]) expect(contrast(ink, over(accent, Number(soft[1]), base)), base).toBeGreaterThanOrEqual(4.5);
    // On the dark stage and the dark card the bright orange itself is fine: it is the demo's own, and it passes there.
    expect(contrast(accent, "#0b0c0e")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(accent, "#0a0a0a")).toBeGreaterThanOrEqual(4.5);
    // The text colours the page sets are the ink, never the bright orange.
    expect(marketingCode).not.toMatch(/(?<![\w-])(color|fill|stroke): var\(--m-accent\)/);
    expect(marketingCode).not.toMatch(/(?<![\w-])color: #f7823f/i);
    // Its focus ring (3 to 1 is all it needs, and the bright orange is 2.5) is the ink too.
    expect(lastRule(".marketing-cta:focus-visible,\n.marketing-nav-link:focus-visible,\n.marketing-door:focus-within")).toMatch(/outline: 2px solid var\(--m-accent-ink\);/);
  });

  it("has neutral chips: ink on a light grey, with AA to spare", () => {
    const [fill, ink] = [mToken("m-chip-fill")!, mToken("m-chip-ink")!];
    expect(contrast(ink, fill)).toBeGreaterThanOrEqual(7);
    expect(contrast(ink, "#ffffff")).toBeGreaterThanOrEqual(7);
    // The fill is a light grey, and it is not tinted: nothing blue, nothing orange, nothing green in it.
    const [, saturation, light] = hsl(...rgbOf(fill));
    expect(light).toBeGreaterThan(0.9);
    expect(saturation).toBeLessThan(0.2);
  });

  it("sets plain status and labels in them: the pilot pills, the brief's tags, the trust tile's badges", () => {
    for (const selector of [".marketing-status--pilot", ".vm-section__tag"]) {
      const rule = lastRule(selector)!;
      expect(rule, selector).toMatch(/background: var\(--m-chip-fill\);/);
      expect(rule, selector).toMatch(/color: var\(--m-chip-ink\);/);
    }
    expect(lastRule(".vm-badge--stays,\n.vm-badge--leaves")).toMatch(/background: var\(--m-chip-fill\);[^}]*color: var\(--m-chip-ink\);/);
    expect(lastRule(".vm-chip__kind")).toMatch(/color: var\(--vc-muted\);/);
    expect(lastRule(".vm-arrive")).toMatch(/border-color: rgba\(17, 17, 17, 0\.14\);/);
    // The pilot pills are on the doors that say "Pilot" and "MCP or CLI"; "Supported" is the green one.
    expect(LANDING_DOORS.items.map((door) => [door.status, door.tone])).toEqual([
      ["Supported", "live"],
      ["Pilot", "pilot"],
      ["Pilot", "pilot"],
      ["MCP or CLI", "pilot"],
    ]);
    expect(landingPage).toContain("marketing-status marketing-status--${door.tone}");
  });

  it("keeps green for supported and automatic", () => {
    expect(lastRule(".marketing-status--live")).toMatch(/background: rgba\(47, 158, 110, 0\.12\);[^}]*color: #1f7a53;/);
    expect(lastRule(".marketing-support__cell--auto .marketing-support__glyph")).toMatch(/background: #2f9e6e;/);
    expect(contrast("#1f7a53", over("#2f9e6e", 0.12, "#ffffff"))).toBeGreaterThanOrEqual(4.5);
  });

  it("sets orange only where something is current, changed or needs the human", () => {
    // Needs the human: the dots in the table's "You, one pin" cells.
    expect(lastRule(".marketing-support__cell--human .marketing-support__glyph")).toMatch(/background: var\(--m-accent\);/);
    const approve = LANDING_SUPPORT.rows.find((row) => row.step === "Approve a changed decision")!;
    expect(approve.cells.map((cell) => [cell.label, cell.mode])).toEqual([["You, one pin", "human"], ["You, one pin", "human"], ["You, one pin", "human"]]);
    // Changed and approved: the "Pinned" chips, in the note and in the brief, and the new decision line in the writeback.
    for (const selector of [".vm-pin", ".vm-stub__new", ".vm-section__tag--pinned"]) {
      const rule = lastRule(selector)!;
      expect(rule, selector).toMatch(/background: var\(--m-accent-soft\);/);
      expect(rule, selector).toMatch(/color: var\(--m-accent-ink\);/);
    }
    // Current: the caret that is typing, and the list's numeral that lights as its brief section is written (in the ink, being text).
    expect(lastRule(".vm-type__caret")).toMatch(/background: var\(--m-accent\);/);
    expect(marketingCode).toMatch(/@keyframes vm-lit \{\s*30% \{\s*color: var\(--m-accent-ink\);\s*\}\s*\}/);
    // And nowhere else: every rule in the marketing CSS that has any of the orange in it.
    const withOrange = [...marketingCode.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => /--m-accent|--accent|#f7823f|247, 130, 63/i.test(m[2]))
      .map((m) => m[1].trim().replace(/\s+/g, " "));
    expect(withOrange.sort()).toEqual(
      [
        "30%", // vm-lit: the list's numeral, in the ink
        ".marketing-cta:focus-visible, .marketing-nav-link:focus-visible, .marketing-door:focus-within",
        ".marketing-support__cell--human .marketing-support__glyph",
        ".marketing-vcard.is-revealed .vm-row--decision::after",
        ".vm-pin",
        ".vm-section__tag--pinned",
        ".vm-stub__new",
        ".vm-type__caret",
        ".ws", // the demo's own token for the same orange (on its dark stage)
        "body:has(.marketing-root)", // the page's tokens
      ].sort(),
    );
    // The bright orange itself is only ever a fill: the dots and the caret. The ink and the soft fill are the rest.
    expect(marketingCode.match(/var\(--m-accent\)/g)).toHaveLength(2);
  });

  it("labels only the pinned line of the brief as orange: the tag that is not a plain label", () => {
    const html = renderToStaticMarkup(createElement(BriefMock));
    const tags = [...html.matchAll(/<span class="(vm-section__tag[^"]*)">([^<]*)<\/span>/g)].map((m) => [m[2], m[1]]);
    expect(tags).toEqual([
      ["Pinned", "vm-section__tag vm-section__tag--pinned"],
      ["Agent report", "vm-section__tag"],
      ["Unverified", "vm-section__tag"],
    ]);
    // A line is pinned in the data, as a note's decision row is, and a report is never set in the accent whatever its words.
    expect(BRIEF_MOCK.sections.flatMap((section) => section.lines).filter((line) => line.pinned).map((line) => line.tag)).toEqual(["Pinned"]);
  });

  it("has no blue left: none of the old accents, in any spelling, in the marketing CSS or in the marketing components", () => {
    const retired = /#5d79df|#4056ce|#3447b8|#c4cdff|#f4f6ff|\b93, 121, 223\b|\b64, 86, 206\b|\b52, 71, 184\b|--m-accent-deep|--vc-accent|--t-indigo/i;
    expect(marketingCss).not.toMatch(retired);
    // The app's own tokens keep what they are (the app's UI is not this page's): that is the only place the old values may still be.
    const sources = readdirSyncMarketing().filter((file) => !/\.test\.ts$/.test(file));
    expect(sources.length).toBeGreaterThan(10);
    for (const file of sources) expect(read(`./${file}`), file).not.toMatch(retired);
    // And no other blue by another name: no colour in the marketing CSS or components with a blue hue and the saturation of an accent.
    // (Two files hold colours that are not the page's: Codex's own mark, in its brand's violet-to-blue, and the mattes behind the photos.)
    const literals = (source: string) => {
      const out: [string, number, number, number][] = [];
      for (const m of source.matchAll(/#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
        const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
        out.push([m[0], parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]);
      }
      for (const m of source.matchAll(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/g)) out.push([m[0], Number(m[1]), Number(m[2]), Number(m[3])]);
      return out;
    };
    const blue = (source: string) =>
      literals(source)
        .filter(([, r, g, b]) => {
          const [hue, saturation, light] = hsl(r, g, b);
          return hue >= 180 && hue <= 270 && saturation >= 0.25 && light >= 0.12 && light <= 0.995;
        })
        .map(([literal]) => literal);
    expect(literals(marketingCode).length).toBeGreaterThan(100); // the scan reads something
    expect(blue(marketingCode)).toEqual([]);
    for (const file of sources.filter((f) => !["agentLogos.tsx", "marketingPhotos.ts"].includes(f))) {
      expect(blue(read(`./${file}`).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")), file).toEqual([]);
    }
    // The scan finds what it is for.
    expect(blue("a { color: #5d79df; } b { color: rgba(64, 86, 206, 0.1); } c { color: #c4cdff; } d { color: #f4f6ff; }")).toHaveLength(4);
    expect(blue("a { color: #f7823f; } b { color: #b34809; } c { color: #0b0c0e; } d { color: rgba(8, 12, 20, 0.5); } e { color: #fff; }")).toEqual([]);
  });
});

/** The marketing components' own files. */
function readdirSyncMarketing(): string[] {
  return readdirSync(__dirname).filter((file) => /\.(ts|tsx)$/.test(file));
}

describe("label type: the table's column heads are set like the section eyebrows", () => {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  /** The last rule for a selector in the stylesheet: the one that wins. */
  const lastRule = (selector: string) => {
    const found = [...plain.matchAll(new RegExp(`(?:^|\\n)${selector.replace(/[.[\]()*+?^$|>]/g, "\\$&")} \\{([^}]*)\\}`, "g"))].map((m) => m[1]);
    return found.at(-1);
  };
  const decl = (rule: string | undefined, property: string) => new RegExp(`(?:^|[;\\s])${property}: ([^;]+);`).exec(rule ?? "")?.[1];
  const eyebrow = lastRule(".marketing-eyebrow");

  it("sets the support table's column heads in caps mono: 11px, 0.05em, --m-muted, as an eyebrow is", () => {
    const head = lastRule(".marketing-support thead th")!;
    expect(head).toBeTruthy();
    for (const property of ["font-family", "font-size", "letter-spacing", "text-transform", "color"]) {
      expect(decl(head, property), property).toBe(decl(eyebrow, property));
    }
    expect(head).toMatch(/font-family: var\(--font-mono\);/);
    expect(head).toMatch(/font-size: 11px;/);
    expect(head).toMatch(/letter-spacing: 0\.05em;/);
    expect(head).toMatch(/text-transform: uppercase;/);
    expect(head).toMatch(/color: var\(--m-muted\);/);
    // Small text: --m-muted is 4.7:1 on the page, where the faint grey the heads had was 2.6:1.
    expect(contrast("#777169", "#fdfcfc")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#a59f97", "#fdfcfc")).toBeLessThan(3);
    // The heads' words are the page's own, and upper case is the stylesheet's: they are written as before.
    expect(LANDING_SUPPORT.columns).toEqual(["Cursor", "Claude Code", "Codex CLI"]);
    expect(landingPage).toContain('<th scope="col">Step</th>');
    expect(landingPage).toContain("{column}");
    expect(landingPage).not.toMatch(/toUpperCase|\.toLocaleUpperCase/);
    // Only the heads of that table: the row heads are plain.
    expect(css).not.toMatch(/\.marketing-support tbody th \{[^}]*text-transform/);
  });
});

describe("the trust section's colours: neutral on the dark panel", () => {
  const start = css.indexOf("/* Trust: a dark panel floating over a photo.");
  const end = css.indexOf("/* Doors */\n.marketing-door {", start);
  const trust = css.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.[\]()*+?^$|>]/g, "\\$&")} \\{([^}]*)\\}`).exec(trust)?.[1];

  it("sets both column headings alike, in the eyebrow's label type and a light grey that passes AA on the panel", () => {
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const heading = rule(".marketing-trust__col h3")!;
    expect(heading).toMatch(/font-family: var\(--font-mono\);/);
    expect(heading).toMatch(/font-size: 11px;/);
    expect(heading).toMatch(/letter-spacing: 0\.05em;/);
    expect(heading).toMatch(/text-transform: uppercase;/);
    expect(heading).toMatch(/color: rgba\(255, 255, 255, 0\.7\);/);
    // One colour for both: no second rule tints the "Never leaves" heading, and the markup has no modifier for it.
    expect(trust).not.toMatch(/marketing-trust__col--stays/);
    expect(landingPage).not.toContain("marketing-trust__col--stays");
    expect(landingPage).toContain('<div key={column.title} className="marketing-trust__col" data-reveal style={delay(index + 1)}>');
    // On the panel at its lightest (90% of #090a0c over the brightest photo, which is white) and the column's own white 4.5% on that.
    const panel = over("#090a0c", 0.9, "#ffffff");
    const column = over("#ffffff", 0.045, panel);
    expect(contrast(over("#ffffff", 0.7, column), column)).toBeGreaterThanOrEqual(4.5);
    // The section's other text: the eyebrow is the same grey, and the lists are lighter.
    expect(trust).toMatch(/\.marketing-trust \.marketing-section__intro--split \.marketing-eyebrow,[^}]*color: rgba\(255, 255, 255, 0\.7\);/);
  });

  it("has no tint in the panel: nothing blue, nothing green, just white, black and grey", () => {
    for (const [literal, r, g, b] of [...trust.matchAll(/#([0-9a-f]{6})\b/gi)].map((m) => [m[0], ...rgbOf(m[0])] as const)) {
      const [hue, saturation, light] = hsl(r, g, b);
      const tinted = saturation >= 0.25 && light >= 0.12 && light <= 0.995 && hue >= 90 && hue <= 270;
      expect(tinted, literal).toBe(false);
    }
    expect(trust).not.toMatch(/#c4cdff|#9bf0c8/i);
  });

  it("has neutral chips in its illustration: ink on a light grey at both ends of the line, and no coloured badge", () => {
    expect(css).toMatch(/\.vm-badge--stays,\s*\.vm-badge--leaves \{\s*background: var\(--m-chip-fill\);\s*color: var\(--m-chip-ink\);\s*\}/);
    expect(css).not.toMatch(/\.vm-badge--(stays|leaves) \{[^}]*(rgba\((47|64)|#1c704c|var\(--vc-accent\))/);
    expect(css).not.toMatch(/\.vm-arrive \{[^}]*rgba\(64/);
    // The copy is the page's own: the badges say what the section says.
    expect(TRUST_MOCK.leavesTitle).toBe("Leaves the machine");
    expect(TRUST_MOCK.staysTitle).toBe("Never leaves");
  });
});

describe("the top of the page: a full-bleed, full-screen dark hero under the floating header, then the demo in a light section of its own", () => {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.[\]()*+?^$|>]/g, "\\$&")} \\{([^}]*)\\}`).exec(plain)?.[1];
  /** The last rule for a selector: the one that wins. */
  const lastRule = (selector: string) =>
    [...plain.matchAll(new RegExp(`(?:^|\\n)${selector.replace(/[.[\]()*+?^$|>]/g, "\\$&")} \\{([^}]*)\\}`, "g"))].map((m) => m[1]).at(-1);
  const decl = (text: string | undefined, property: string) => new RegExp(`(?:^|[;\\s])${property}: ([^;]+);`).exec(text ?? "")?.[1];
  /** The card's own 768px block: its height and its scrim. */
  const wideStart = plain.indexOf("@media (min-width: 768px) {\n  .marketing-hero__card {\n    height:");
  const wideBlock = plain.slice(wideStart, plain.indexOf("\n}\n", wideStart));
  /** The hero's markup, and the demo section's, cut out of the page. */
  const heroStart = landingPage.indexOf('<section className="marketing-hero"');
  const heroEnd = landingPage.indexOf("</section>", heroStart) + "</section>".length;
  const hero = landingPage.slice(heroStart, heroEnd);
  const switchStart = landingPage.indexOf('<section id="handoff"');
  const switchSection = landingPage.slice(switchStart, landingPage.indexOf("</section>", switchStart) + "</section>".length);
  /** The header's height, once: a 64px row and the 1px under it. */
  const HEADER = 65;

  it("is full bleed: no corner, no side inset, no gap around the card, and none of the tokens or padding that made the inset card", () => {
    // The corner token and every rule that read it are gone, with the gap token before it.
    expect(css).not.toContain("--m-hero-radius");
    expect(css).not.toContain("--m-hero-gap");
    expect(landingPage).not.toContain("--m-hero-gap");
    const card = rule(".marketing-hero__card")!;
    expect(card).not.toMatch(/border-radius|margin/);
    expect(plain).not.toMatch(/\.marketing-hero__card \{[^}]*border-radius/);
    // Nothing pads the section any more: not the 72, 88, 96 or 112px it had at the top, nor the 16px above and below the card.
    expect(plain).not.toMatch(/\.marketing-hero \{[^}]*padding/);
    expect(plain).not.toMatch(/section\.marketing-hero \{[^}]*padding/);
    expect(plain).not.toMatch(/@media[^{]*\{\s*(?:section)?\.marketing-hero \{/);
    expect(rule("section.marketing-hero")).not.toMatch(/padding|border-radius|margin-inline|margin-block|margin-bottom/);
    // The card has no side padding of its own: its padding is the copy's top (clearing the header) and, stacked, 200px of open water.
    expect(decl(card, "padding")).toBe("var(--lx-top) 0 200px");
    expect(wideBlock).toMatch(/\.marketing-hero__card \{\s*height: var\(--lx-h\);\s*min-height: 0;\s*padding-bottom: 0;\s*\}/);
    // The card is the section's only child, directly: there is no page-width wrap around it any more.
    expect(hero).toMatch(/^<section className="marketing-hero" aria-labelledby="hero-heading" data-header-overlay>\s*<div className="marketing-hero__card">/);
  });

  it("starts at the very top, behind the header, and is the whole first screen: 100svh, never under 560px, with no cap", () => {
    // The header's height is one custom property, and the header and its row are built from it: 64px of row and 1px under it.
    expect(css.match(/--m-header-h: /g)).toHaveLength(1);
    expect(/:root \{\s*--m-header-h: (\d+)px;\s*\}/.exec(plain)?.[1]).toBe(String(HEADER));
    const header = rule(".marketing-header")!;
    expect(decl(header, "height")).toBe("var(--m-header-h)");
    expect(decl(header, "padding-bottom")).toBe("1px");
    expect(decl(rule(".marketing-header__row"), "min-height")).toBe("calc(var(--m-header-h) - 1px)");
    expect(HEADER).toBe(64 + 1);
    // The hero is pulled up under the sticky header by exactly that much, and it is the only thing that is.
    expect(decl(rule("section.marketing-hero"), "margin-top")).toBe("calc(var(--m-header-h) * -1)");
    expect(plain.match(/margin-top: calc\(var\(--m-header-h\) \* -1\);/g)).toHaveLength(1);
    expect(decl(header, "position")).toBe("sticky");
    // The card is one screen tall, at least 560px, and svh, not vh: the phone's URL bar does not make it jump.
    const card = rule(".marketing-hero__card")!;
    expect(decl(card, "--lx-h")).toBe("max(560px, 100svh)");
    expect(decl(card, "--lx-h")).not.toMatch(/\dvh|calc/);
    // Wide, the card is exactly that tall. Stacked, it is at least that tall and the water fills what the copy leaves.
    expect(decl(card, "min-height")).toBe("var(--lx-h)");
    expect(decl(card, "box-sizing")).toBe("border-box");
    // No cap: nothing bounds the card's height from above but the screen's.
    const heroCss = plain.slice(plain.indexOf("section.marketing-hero {"), plain.indexOf(".marketing-aperture {"));
    expect(heroCss).not.toMatch(/860px|clamp\(620px|max-height/);
    // The sums, as the browser does them: the hero is pulled up to the top and is one screen tall, so the next section starts at the bottom of the window.
    const heroTop = HEADER - HEADER;
    const cardAt = (screen: number) => Math.max(560, screen);
    expect([heroTop, heroTop + cardAt(900)]).toEqual([0, 900]);
    expect(cardAt(1080)).toBe(1080);
    expect(cardAt(2160)).toBe(2160);
    expect(cardAt(500)).toBe(560);
    // The pricing page and the other pages have no hero: nothing there is pulled up.
    expect(read("../../app/pricing/page.tsx")).not.toMatch(/className="marketing-hero"|data-header-overlay/);
  });

  it("starts the copy below the header and keeps the headline where it was, about 135 to 160px from the top on a laptop", () => {
    const card = rule(".marketing-hero__card")!;
    expect(decl(card, "--lx-top")).toBe("calc(var(--m-header-h) + clamp(48px, 9svh, 96px))");
    expect(decl(card, "padding")).toMatch(/^var\(--lx-top\) /);
    const top = (screen: number) => HEADER + Math.min(96, Math.max(48, 0.09 * screen));
    expect(top(900)).toBeCloseTo(146, 0); // 1440 by 900
    expect(top(844)).toBeCloseTo(141, 0); // a phone
    expect(top(800)).toBeGreaterThanOrEqual(135);
    expect(top(1080)).toBeLessThanOrEqual(161);
    expect(top(500)).toBe(HEADER + 48);
  });

  it("sets the copy on the site's grid, so the logo, the headline and the buttons share one left edge", () => {
    // The copy is in a .marketing-wrap in the card: the same class, with the same width and gutters, as the header's row.
    expect(hero).toMatch(/<div className="marketing-hero__card">\s*<LongExposureField \/>\s*<div className="marketing-wrap">\s*<div className="marketing-hero__copy">/);
    expect(read("./MarketingChrome.tsx")).toContain('<div className="marketing-wrap marketing-header__row">');
    // Nothing in the hero changes that wrap's width, margins or padding, or insets the copy from it.
    expect(plain).not.toMatch(/\.marketing-hero[^{}]*\.marketing-wrap/);
    const copy = lastRule(".marketing-hero__copy")!;
    const insets = /(?:^|[\s;])(?:margin[a-z-]*|padding[a-z-]*|left|inset[a-z-]*|translate|transform):/;
    expect(copy).not.toMatch(insets);
    expect(rule(".marketing-hero__card .marketing-hero__copy")).not.toMatch(insets);
    expect(rule(".marketing-wrap")).toMatch(/width: min\(81\.5rem, calc\(100% - 32px\)\);\s*margin-inline: auto;/);
    expect(plain).toMatch(/@media \(min-width: 1024px\) \{\s*\.marketing-wrap \{\s*width: min\(81\.5rem, calc\(100% - 64px\)\);\s*\}\s*\}/);
  });

  it("keeps the water a direct child of the card, which measures the copy through the wrap by layout offsets", () => {
    const field = read("./LongExposureField.tsx");
    // The field takes its parent as the card, finds the copy anywhere inside it, and sums offsets up the offsetParent chain to the card.
    expect(field).toContain("const card = wrap.parentElement ?? wrap;");
    expect(field).toContain("card.querySelector<HTMLElement>(copySelector)");
    expect(field).toContain("node = node.offsetParent as HTMLElement | null;");
    // So the card is positioned (it is the root of that chain) and the copy is positioned (a static .marketing-wrap in between is skipped).
    expect(decl(rule(".marketing-hero__card"), "position")).toBe("relative");
    expect(decl(rule(".marketing-hero__card .marketing-hero__copy"), "position")).toBe("relative");
    expect(decl(rule(".marketing-wrap"), "position")).toBeUndefined();
    // The canvas fills the card, which is the whole screen, and was drawn at a ratio and a pixel count that are capped.
    expect(rule(".marketing-lx")).toMatch(/position: absolute;\s*inset: 0;/);
    expect(read("./longExposureShader.ts")).toMatch(/maxDpr: 1\.5,\s*pixelBudget: 2_400_000,\s*maxFps: 30,/);
  });

  it("is one dark card with the still frame of the water, a veil over the top and a scrim behind the copy, and no second panel, poster or dissolve", () => {
    const card = rule(".marketing-hero__card")!;
    expect(decl(card, "--lx-bg")).toBe("#0a0a0a");
    expect(card).toMatch(/position: relative;/);
    expect(card).toMatch(/isolation: isolate;/);
    expect(card).toMatch(/overflow: hidden;/);
    expect(card).toMatch(/background-color: var\(--lx-bg\);/);
    expect(card).toMatch(/background-image: url\("\/marketing\/long-exposure-hero\.webp"\);/);
    expect(card).toMatch(/background-position: 30% 50%;/);
    expect(card).toMatch(/background-size: cover;/);
    // The scrim is the card's ::after, over the water: first the veil behind the header (var(--lx-top-scrim)), then the copy's own.
    const after = rule(".marketing-hero__card::after")!;
    expect(after).toMatch(/position: absolute;[^}]*inset: 0;[^}]*pointer-events: none;[^}]*background:\s*var\(--lx-top-scrim\),\s*linear-gradient\(\s*180deg,\s*rgba\(10, 10, 10, 0\.8\) 0%/);
    expect(wideBlock).toMatch(/\.marketing-hero__card::after \{\s*background:\s*var\(--lx-top-scrim\),\s*radial-gradient\(\s*ellipse 58% 78% at 0% 0%,\s*rgba\(10, 10, 10, 0\.8\) 0%/);
    // One black: the veil, the scrim and the CTAs' text read the card's own #0a0a0a.
    const veil = decl(card, "--lx-top-scrim")!;
    expect([...(veil + after).matchAll(/rgba\((\d+), (\d+), (\d+),/g)].every((m) => m[1] === "10" && m[2] === "10" && m[3] === "10")).toBe(true);
    // What the earlier compositions had is gone: the poster and its dissolve, the demo's overrides in the card, the shorter stage.
    for (const gone of ["marketing-hero__poster", "--lx-dissolve", "--lx-scrim:", "--lx-poster-h", "--lx-pad", ".marketing-hero__card .ws", "1104 / 420"]) {
      expect(css, gone).not.toContain(gone);
    }
    expect(landingPage).not.toContain("marketing-hero__poster");
  });

  it("veils the top 160px, strongly enough that the clear header's white links pass AA over the brightest water", () => {
    const veil = decl(rule(".marketing-hero__card"), "--lx-top-scrim")!;
    const stops = [...veil.matchAll(/rgba\(10, 10, 10, ([\d.]+)\) (\d+)(?:px)?/g)].map((m) => ({ alpha: Number(m[1]), at: Number(m[2]) }));
    // From about half strength at the top, held across the header's own height, to nothing at 160px.
    expect(veil).toMatch(/^linear-gradient\(180deg, /);
    expect(stops[0]).toEqual({ alpha: stops[0].alpha, at: 0 });
    expect(stops[0].alpha).toBeGreaterThanOrEqual(0.55);
    expect(stops[0].alpha).toBeLessThanOrEqual(0.7);
    expect(stops.at(-1)).toEqual({ alpha: 0, at: 160 });
    const alphaAt = (y: number) => {
      const next = stops.findIndex((s) => s.at >= y);
      if (next <= 0) return stops[Math.max(0, next)].alpha;
      const [from, to] = [stops[next - 1], stops[next]];
      return from.alpha + ((to.alpha - from.alpha) * (y - from.at)) / (to.at - from.at);
    };
    // The nav text sits between 23 and 39px down. Measured on the still frame and on the moving water, the brightest pixel behind a
    // link was a raw water value of 180 before the veil; taken at the veil's weakest point behind the text (39px) and at 190, the
    // links' 80% white over it is still above 4.5:1, which a plain 0.55 fade to nothing at 160px was not on the live water.
    const water = 190;
    const behind = water * (1 - alphaAt(39)) + 10 * alphaAt(39);
    const ink = 0.8 * 255 + 0.2 * behind;
    const lin = (c: number) => ((c / 255 <= 0.03928) ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
    const lum = (c: number) => lin(c);
    expect((lum(ink) + 0.05) / (lum(behind) + 0.05)).toBeGreaterThanOrEqual(4.5);
    const plainFade = 190 * (1 - 0.55 * (1 - 39 / 160)) + 10 * 0.55 * (1 - 39 / 160);
    expect((lum(0.8 * 255 + 0.2 * plainFade) + 0.05) / (lum(plainFade) + 0.05)).toBeLessThan(4.5);
  });

  it("holds the water and the copy, and nothing else: the headline, the lede and the two buttons, with no label pill and no hint", () => {
    // The water is a direct child of the card (LongExposureField measures its parent), and the copy, on the site's wrap, follows it.
    expect(hero).toMatch(
      /<div className="marketing-hero__card">\s*<LongExposureField \/>\s*<div className="marketing-wrap">\s*<div className="marketing-hero__copy">\s*<h1 id="hero-heading"[^>]*>[\s\S]*?<\/h1>\s*<p className="marketing-hero__lede[^"]*"[^>]*>[\s\S]*?<\/p>\s*<div className="marketing-hero__actions[^"]*"[^>]*>[\s\S]*?<\/div>\s*<\/div>\s*<\/div>\s*<\/div>\s*<\/section>$/,
    );
    expect(hero.match(/<h1/g)).toHaveLength(1);
    expect(hero.match(/<p /g)).toHaveLength(1);
    expect(hero.match(/<MarketingCta /g)).toHaveLength(2);
    for (const gone of ["marketing-pill", "marketing-hero__hint", "LANDING_HERO.eyebrow", "LANDING_HERO.hint", "MarketingHeroStage", "marketing-aperture", "caption"]) {
      expect(hero, gone).not.toContain(gone);
    }
    // The entrance stays in order, from 0: the headline, the lede, the buttons.
    expect([...hero.matchAll(/marketing-intro" style=\{delay\((\d+)\)\}/g)].map((m) => m[1])).toEqual(["0", "1", "2"]);
    expect(hero).toMatch(/<h1 id="hero-heading" className="tw-text-balance marketing-intro" style=\{delay\(0\)\}>\s*\{LANDING_HERO\.headline\}/);
    expect(hero).toMatch(/<p className="marketing-hero__lede tw-text-pretty marketing-intro" style=\{delay\(1\)\}>\s*\{LANDING_HERO\.lede\}/);
    expect(hero).toMatch(/<div className="marketing-hero__actions marketing-intro" style=\{delay\(2\)\}>/);
    expect(landingPage.match(/marketing-intro/g)).toHaveLength(3);
    // The copy has no label and no hint, and the stylesheet has no rule left for either (the closing card's own buttons keep theirs).
    expect(Object.keys(LANDING_HERO)).toEqual(["headline", "lede", "primaryCta", "secondaryCta"]);
    expect(css).not.toMatch(/marketing-pill|marketing-hero__hint|--lx-label/);
    expect(landingPage).not.toContain("marketing-pill");
    expect(landingPage).not.toContain("marketing-hero__hint");
  });

  it("puts the demo in a section of its own, right after the hero: #handoff, the section intro, then the card with the stage, then the caption", () => {
    // The next thing after the hero's section is the demo's, and the stage is nowhere else on the page.
    expect(landingPage.slice(heroEnd).trimStart().startsWith('<section id="handoff" className="marketing-section" aria-labelledby="switch-heading">')).toBe(true);
    expect(switchSection).toMatch(
      /^<section id="handoff" className="marketing-section" aria-labelledby="switch-heading">\s*<div className="marketing-wrap">\s*<SectionIntro\s+id="switch-heading"\s+eyebrow=\{LANDING_SWITCH\.eyebrow\}\s+heading=\{LANDING_SWITCH\.heading\}\s+lede=\{LANDING_SWITCH\.lede\}\s+split\s+softFrom="Resume in Codex\."\s*\/>\s*<div className="marketing-aperture" data-reveal>\s*<MarketingHeroStage \/>\s*<\/div>\s*<p className="marketing-switch__caption" data-reveal>\s*\{LANDING_SWITCH\.caption\}\s*<\/p>\s*<\/div>\s*<\/section>$/,
    );
    expect(landingPage.match(/<MarketingHeroStage \/>/g)).toHaveLength(1);
    expect(landingPage.match(/<LongExposureField \/>/g)).toHaveLength(1);
    expect(landingPage.indexOf("<MarketingHeroStage />")).toBeGreaterThan(landingPage.indexOf("<LongExposureField />"));
    // It comes in as the other sections do: the intro reveals itself (it is the shared component's), and so do the card and the caption.
    expect(landingPage).toMatch(/className=\{`marketing-section__intro[^`]*`\}\s*data-reveal/);
    expect(landingPage).toContain('<div className="marketing-support" role="region" aria-label="Support table" tabIndex={0} data-reveal>');
    // The page, in order: the hero, the demo, then the sections it already had, with the brief where "The handoff" used to be.
    const ids = [...landingPage.matchAll(/<section\s+(?:id="([^"]+)"\s+)?className="marketing-(?:hero|section)/g)].map((m) => m[1] ?? "(hero)");
    expect(ids).toEqual(["(hero)", "handoff", "support", "the-loop", "brief", "trust", "doors", "faq", "pilot"]);
  });

  it("makes the demo card a plain visual card: the tiles' corner and the tiles' space under the intro, and no border or fill of its own", () => {
    const aperture = rule(".marketing-aperture")!;
    expect(aperture).toMatch(/position: relative;/);
    expect(aperture).toMatch(/overflow: hidden;/);
    // The same 16px corner as the tiles in "How it works", and as the support table and the doors: there is no shared token, they are all 16px.
    expect(decl(aperture, "border-radius")).toBe("16px");
    expect(decl(aperture, "border-radius")).toBe(decl(rule(".marketing-vtile"), "border-radius"));
    expect(decl(aperture, "border-radius")).toBe(decl(rule(".marketing-support"), "border-radius"));
    expect(aperture).not.toMatch(/var\(--m-hero-radius\)|var\(--m-hero-gap\)/);
    // The section intro has no space under it of its own: each section's content brings its own, 40px and then 56px where the two-column
    // intro starts. The card takes the same, from the tiles' rule, and not the hero's old gap.
    const gap = /margin: (\d+)px 0 0;/.exec(rule(".marketing-vcards")!)![1];
    expect(decl(aperture, "margin-top")).toBe(`${gap}px`);
    expect(decl(aperture, "margin-top")).toBe("40px");
    expect(plain).toMatch(/@media \(min-width: 1024px\) \{\s*\.marketing-aperture \{\s*margin-top: 56px;\s*\}\s*\}/);
    expect(plain).toMatch(/\.marketing-vcards \{[^}]*margin-top: 56px;/);
    expect(plain).toMatch(/\.marketing-handoff-body \{[^}]*margin-top: 56px;/);
    // Nothing paints it but the stage: no border, fill, padding or shadow.
    expect(aperture).not.toMatch(/border:|border-width|background|padding|box-shadow|filter|width:/);
  });

  it("keeps the stage dark and as it is on its own: its near-black, its own ratios, and no overrides from the hero", () => {
    // The card is the page's, light, and the stage paints all of it in its own near-black.
    expect(rule(".ws")).toMatch(/--ws-stage: #0b0c0e;/);
    expect(rule(".ws")).toMatch(/background: var\(--ws-stage\);/);
    expect(luminance("#0b0c0e")).toBeLessThan(0.01);
    expect(plain).not.toMatch(/\.marketing-hero__card[^{]*\.ws/);
    expect(plain).not.toMatch(/\.marketing-aperture[^{]*\.ws|\.marketing-section[^{]*\.ws-/);
    expect(rule(".ws-meta")).toMatch(/left: 16px;/);
    // The stage's own sizing: a square on a phone, 4 / 3 from 480px, and 1104 / 500 from 640px of stage.
    expect(plain).toMatch(/\.ws-stage \{[^}]*aspect-ratio: 1;/);
    expect(plain).toMatch(/@container \(min-width: 480px\) \{\s*\.ws-stage \{[^}]*aspect-ratio: 4 \/ 3;/);
    expect(plain).toMatch(/@container \(min-width: 640px\) \{\s*\.ws-stage \{[^}]*aspect-ratio: 1104 \/ 500;/);
    expect(css.match(/aspect-ratio: 1104 \/ 500;/g)).toHaveLength(1);
  });

  it("keeps the caption under the card, in mono, centred, and readable on the page", () => {
    const caption = lastRule(".marketing-switch__caption")!;
    expect(caption).toMatch(/margin: 20px 0 0;/);
    expect(caption).toMatch(/text-align: center;/);
    expect(caption).toMatch(/font-family: var\(--font-mono\);/);
    expect(caption).toMatch(/font-size: 12px;/);
    // The notes under the other sections' illustrations are --vc-muted, 5.9:1 on the page; the faint grey the old caption had is 2.6:1.
    expect(caption).toMatch(/color: var\(--vc-muted\);/);
    expect(contrast(/--vc-muted: (#[0-9a-f]{6});/.exec(css)![1], "#fdfcfc")).toBeGreaterThanOrEqual(4.5);
    expect(css).not.toContain("marketing-hero__caption");
    expect(landingPage).not.toContain("marketing-hero__caption");
  });

  it("has one section called 'The handoff': the demo's. The later one is the brief, in its own id, heading id and eyebrow", () => {
    expect(LANDING_SWITCH.eyebrow).toBe("The handoff");
    expect(LANDING_HANDOFF.eyebrow).toBe("The brief");
    expect(LANDING_HANDOFF.heading).toBe("What the next agent reads.");
    const eyebrows = [LANDING_SWITCH, LANDING_SUPPORT, LANDING_LOOP, LANDING_HANDOFF, LANDING_TRUST, LANDING_DOORS, LANDING_FAQ, LANDING_CTA].map((copy) => copy.eyebrow);
    expect(eyebrows.filter((eyebrow) => eyebrow === "The handoff")).toHaveLength(1);
    expect(new Set(eyebrows).size).toBe(eyebrows.length);
    expect(landingPage).toContain('<section id="brief" className="marketing-section marketing-section--visual" aria-labelledby="brief-heading">');
    expect(landingPage).toMatch(/<SectionIntro\s+id="brief-heading"\s+eyebrow=\{LANDING_HANDOFF\.eyebrow\}/);
    // One #handoff, and no heading id left over from the old section.
    expect(landingPage.match(/id="handoff"/g)).toHaveLength(1);
    expect(landingPage).not.toContain("handoff-heading");
    // The header's link is named for the demo's section and lands on it.
    const chrome = read("./MarketingChrome.tsx");
    expect(chrome).toMatch(/<a href="\/#handoff" className=\{navLinkClass\}>\s*The handoff\s*<\/a>/);
    expect(chrome).not.toContain("/#brief");
  });

  it("keeps the two components apart", () => {
    expect(landingPage.match(/<LongExposureField \/>/g)).toHaveLength(1);
    expect(landingPage.match(/<MarketingHeroStage \/>/g)).toHaveLength(1);
    expect(landingPage.indexOf("<MarketingHeroStage />")).toBeGreaterThan(landingPage.indexOf("<LongExposureField />"));
    expect(landingPage.indexOf("marketing-switch__caption")).toBeGreaterThan(landingPage.indexOf("<MarketingHeroStage />"));
    // The water is the card's: nothing in the demo's section reads the hero's classes.
    expect(switchSection).not.toMatch(/marketing-hero/);
  });
});

describe("the header: clear over the hero, solid after it, and the same everywhere else", () => {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const escape = (selector: string) => selector.replace(/[.[\]()*+?^$|>"=:]/g, "\\$&");
  const rule = (selector: string) => new RegExp(`(?:^|\\n)${escape(selector)} \\{([^}]*)\\}`).exec(plain)?.[1];
  const decl = (text: string | undefined, property: string) => new RegExp(`(?:^|[;\\s])${property}: ([^;]+);`).exec(text ?? "")?.[1];
  const chrome = read("./MarketingChrome.tsx");
  /** The block of `@media (scripting: enabled)` that holds the clear tone, and the rest of the header's rules after it. */
  const scriptingStart = plain.search(/@media \(scripting: enabled\) \{\s*\.marketing-header\[data-overlay\]/);
  const scripting = plain.slice(scriptingStart, plain.indexOf("\n}\n", scriptingStart));
  const TONE = '.marketing-header[data-overlay][data-tone="clear"]';
  const READY = ".marketing-header[data-overlay][data-tone-ready]";
  const markup = (props: { active?: "home" | "pricing"; overlay?: boolean }) => renderToStaticMarkup(createElement(MarketingHeader, props));

  it("is asked to float only by the landing page: `overlay` is a prop, off by default, and only LandingPage passes it", () => {
    expect(chrome).toMatch(/overlay = false,/);
    expect(chrome).toMatch(/overlay\?: boolean;/);
    expect(landingPage).toContain("<MarketingHeader overlay />");
    expect(read("../../app/pricing/page.tsx")).toContain('<MarketingHeader active="pricing" />');
    // Nowhere else in the app asks for it.
    const users: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(path.resolve(__dirname, dir), { withFileTypes: true })) {
        const relative = `${dir}/${entry.name}`;
        if (entry.isDirectory()) walk(relative);
        else if (/\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name) && /<MarketingHeader\b[^>]*\boverlay\b/.test(read(relative))) users.push(entry.name);
      }
    };
    walk("../../app");
    walk("..");
    expect(users).toEqual(["LandingPage.tsx"]);
    // The hero it floats on is marked for it, and nothing else is.
    expect(landingPage).toContain('<section className="marketing-hero" aria-labelledby="hero-heading" data-header-overlay>');
    expect(landingPage.match(/data-header-overlay/g)).toHaveLength(1);
  });

  it("renders clear on the server for the landing page, with the marker the tone and the styles key on, and solid with none for every other page", () => {
    const floating = markup({ overlay: true });
    expect(floating).toMatch(/^<header class="marketing-header" data-tone="clear" data-overlay="">/);
    expect(markup({ active: "home", overlay: true })).toMatch(/data-tone="clear" data-overlay=""/);
    for (const other of [markup({}), markup({ active: "pricing" }), markup({ active: "home" })]) {
      expect(other).toMatch(/^<header class="marketing-header" data-tone="solid">/);
      expect(other).not.toContain("data-overlay");
    }
    // The same links, the same brand and the same button in every case: only the header's own attributes differ.
    const strip = (html: string) => html.replace(/^<header [^>]*>/, "<header>");
    expect(strip(markup({ overlay: true }))).toBe(strip(markup({})));
    expect(strip(markup({ overlay: true }))).toContain("Join the pilot");
    // The row keeps the site's grid, so the logo sits on the same left edge as the hero's copy.
    expect(chrome).toContain('<div className="marketing-wrap marketing-header__row">');
    // The tone component is only mounted for the landing page, and nothing on the pricing page loads it.
    expect(chrome).toContain("{overlay ? <MarketingHeaderTone /> : null}");
    expect(read("../../app/pricing/page.tsx")).not.toContain("MarketingHeaderTone");
  });

  it("keeps the header the same height in both tones, with the fill, the blur and the rule on a layer behind it", () => {
    const header = rule(".marketing-header")!;
    // The header's own box paints nothing: no fill, no rule, no blur. They are the ::before's.
    expect(header).not.toMatch(/(?:^|[\s;])(?:background|border[a-z-]*|(?:-webkit-)?backdrop-filter|box-shadow|filter|opacity|transition):/);
    const before = rule(".marketing-header::before")!;
    expect(before).toMatch(/content: "";/);
    expect(before).toMatch(/position: absolute;\s*inset: 0;\s*z-index: -1;\s*pointer-events: none;/);
    expect(decl(before, "background")).toBe("rgba(253, 252, 252, 0.78)");
    expect(decl(before, "border-bottom")).toBe("1px solid var(--m-line)");
    // The blur, with its prefixed twin written first (written the other way round, the build keeps only the prefixed one, which Chrome ignores).
    expect(before).toMatch(/-webkit-backdrop-filter: blur\(16px\) saturate\(140%\);\s*backdrop-filter: blur\(16px\) saturate\(140%\);/);
    // The clear tone changes colours and the layer's opacity, and nothing with a size: no height, padding, margin, border width, font, display or position.
    const clear = [...scripting.matchAll(/\{([^}]*)\}/g)].flatMap((m) => [...m[1].matchAll(/(?:^|[;\s])([a-z-]+):/g)].map((p) => p[1]));
    expect(new Set(clear)).toEqual(new Set(["opacity", "--lockup-mark", "--lockup-word", "color", "background", "outline", "outline-offset"]));
    // Both tones use the one button, at one size: the clear tone only recolours it.
    expect(plain.match(/(?:^|\n)\.marketing-cta--header \{/g)).toHaveLength(1);
    expect(rule(".marketing-cta--header")).toMatch(/height: 36px;\s*padding: 0 16px;\s*font-size: 14px;/);
  });

  it("is clear while it floats: no fill, a white logo and links, and the button inverted; and solid is exactly the header as it was", () => {
    // Solid, the default: the same light translucent fill, the same rule, the same dark text and black button (the rules above this one).
    expect(rule(".marketing-nav-link")).toMatch(/color: var\(--m-muted\);/);
    expect(rule(".marketing-nav-link:hover")).toMatch(/color: var\(--m-ink\);/);
    expect(rule(".marketing-cta")).toMatch(/background: #000;\s*color: #fff;/);
    expect(rule(".hypher-lockup")).toMatch(/--lockup-mark: #3c3c3c;\s*--lockup-word: #000;/);
    // Clear: the layer is off, and the lockup, the links and the button take the clear inks.
    expect(rule(`${TONE}::before`) ?? scripting).toContain(`${TONE}::before {\n    opacity: 0;\n  }`);
    expect(scripting).toMatch(new RegExp(`${escape(TONE)} \\.hypher-lockup \\{\\s*--lockup-mark: rgba\\(255, 255, 255, 0\\.78\\);\\s*--lockup-word: #ffffff;\\s*\\}`));
    expect(scripting).toMatch(new RegExp(`${escape(TONE)} \\.marketing-nav-link \\{\\s*color: rgba\\(255, 255, 255, 0\\.8\\);\\s*\\}`));
    expect(scripting).toMatch(new RegExp(`${escape(TONE)} \\.marketing-nav-link:hover \\{\\s*color: #ffffff;\\s*\\}`));
    expect(scripting).toMatch(new RegExp(`${escape(TONE)} \\.marketing-cta--header \\{\\s*background: #ffffff;\\s*color: #0a0a0a;\\s*\\}`));
    // The hover is a little dimmer than white, and its text is still black on it.
    const hover = /\.marketing-cta--header:hover \{\s*background: (#[0-9a-f]{6});\s*color: (#[0-9a-f]{6});/.exec(scripting)!;
    expect(luminance(hover[1])).toBeLessThan(luminance("#ffffff"));
    expect(luminance(hover[1])).toBeGreaterThan(0.75);
    expect(contrast(hover[2], hover[1])).toBeGreaterThanOrEqual(7);
    expect(contrast("#0a0a0a", "#ffffff")).toBeGreaterThanOrEqual(7);
    // The focus ring is white on the dark hero, for the logo link, the nav links and the button.
    expect(scripting).toMatch(/:focus-visible,[^{]*:focus-visible,[^{]*:focus-visible \{\s*outline: 2px solid #ffffff;/);
    // Higher specificity than the hover and focus rules of the solid tone, so the clear one wins while it applies.
    expect(TONE.match(/\[/g)).toHaveLength(2);
  });

  it("applies the clear tone only when scripting is on, as the reveals do, so without scripting the header is solid and never white on the light page", () => {
    expect(scriptingStart).toBeGreaterThan(0);
    expect(scripting.startsWith("@media (scripting: enabled) {")).toBe(true);
    // Every clear-tone rule is inside that block: outside it there is no rule for the clear tone at all.
    expect(plain.replace(scripting, "")).not.toContain('[data-tone="clear"]');
    // The same pattern the page already uses for [data-reveal]: hidden only when scripting is on (MarketingMotion adds the class).
    expect(plain).toMatch(/@media \(scripting: enabled\) \{\s*\[data-reveal\]:not\(\.is-revealed\) \{/);
    expect(motion).toContain("is-revealed");
    // And the server's "clear" does nothing without it: the base header is the solid one.
    expect(rule(".marketing-header::before")).not.toMatch(/opacity/);
    // Without scripting the landing header's fill is opaque: the hero is under it at the top, and the translucent fill over the dark water is
    // a grey the muted links do not read on. With scripting the fill is the translucent one again (the solid tone's own, over the light page).
    const opaque = decl(rule(".marketing-header[data-overlay]::before"), "background")!;
    expect(opaque).toBe("#fdfcfc");
    expect(contrast(/--m-muted: (#[0-9a-f]{6});/.exec(plain.slice(plain.indexOf("body:has(.marketing-root)")))![1], opaque)).toBeGreaterThanOrEqual(4.5);
    expect(scripting).toMatch(/\.marketing-header\[data-overlay\]::before \{\s*background: rgba\(253, 252, 252, 0\.78\);\s*\}/);
    // The same fill, over the dark water, is what the muted links could not be read on.
    const over = (alpha: number) => Math.round(alpha * 253 + (1 - alpha) * 10);
    const hex = (n: number) => `#${n.toString(16).padStart(2, "0").repeat(3)}`;
    expect(contrast("#777169", hex(over(0.78)))).toBeLessThan(3);
  });

  it("fades by one compositor-only layer: the ::before's opacity, over 280ms on one curve, and no blur or fill is ever transitioned", () => {
    expect(decl(rule(".marketing-header"), "--tone-ms")).toBe("280ms");
    expect(decl(rule(".marketing-header"), "--tone-ease")).toBe("cubic-bezier(0.2, 0.7, 0.2, 1)");
    expect(rule(`${READY}::before`)).toBe("\n  transition: opacity var(--tone-ms) var(--tone-ease);\n");
    expect(decl(rule(".marketing-header[data-overlay]::before"), "will-change")).toBe("opacity");
    // The rest of the tone change is colour: the lockup's two inks (their fill), the links, and the button's fill and text.
    expect(rule(`${READY} .hypher-lockup__mark,\n${READY} .hypher-lockup__word`)).toBe("\n  transition: fill var(--tone-ms) var(--tone-ease);\n");
    expect(rule(`${READY} .marketing-nav-link`)).toBe("\n  transition: color var(--tone-ms) var(--tone-ease);\n");
    expect(rule(`${READY} .marketing-cta--header`)).toMatch(/transition: background-color var\(--tone-ms\) var\(--tone-ease\), color var\(--tone-ms\) var\(--tone-ease\), transform 120ms ease;/);
    // Not the header's own box, and never the blur or the fill (those would repaint the backdrop every frame).
    const tones = css.slice(css.indexOf(`${READY}::before`), css.indexOf("/* With reduced motion"));
    expect(tones.match(/transition:/g)).toHaveLength(4);
    expect(plain).not.toMatch(/\.marketing-header(?:::before)? \{[^}]*transition/);
    expect(plain).not.toMatch(/transition:[^;]*backdrop-filter/);
    expect(tones).not.toMatch(/transition:[^;]*(?:background(?!-color)|filter|height|padding|border)/);
    // The transitions start only once the page has settled, so a page that opens part-way down does not fade into its tone.
    expect(plain).not.toMatch(/\.marketing-header\[data-overlay\]\[data-tone="solid"\][^{]*\{[^}]*transition/);
  });

  it("is instant under reduced motion", () => {
    const reduce = css.slice(css.indexOf("/* With reduced motion"), css.indexOf("/* With reduced motion") + 900);
    expect(reduce).toMatch(/@media \(prefers-reduced-motion: reduce\) \{/);
    for (const target of [`${READY}::before`, `${READY} .hypher-lockup__mark`, `${READY} .hypher-lockup__word`, `${READY} .marketing-nav-link`, `${READY} .marketing-cta--header`]) {
      expect(reduce, target).toContain(target);
    }
    expect(reduce).toMatch(/\{\s*transition: none;\s*\}/);
    // It comes after the transitions it turns off, at the same specificity.
    expect(css.indexOf("/* With reduced motion")).toBeGreaterThan(css.indexOf(`${READY} .marketing-cta--header {`));
  });

  it("keeps the lockup's mark breathing in both tones", () => {
    expect(css).toMatch(/\.marketing-header \.hypher-lockup__mark \{\s*animation: hypher-mark-breathe 5\.2s ease-in-out infinite;\s*\}/);
    // No tone rule touches the animation, and reduced motion still stops it.
    expect(plain).not.toMatch(/data-tone[^{]*\{[^}]*animation/);
    expect(plain).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^@]*\.marketing-header \.hypher-lockup__mark \{\s*animation: none;/);
  });

  it("puts anchored sections below the header: scroll-padding of its height on marketing pages, and smooth scrolling only for those who allow motion", () => {
    expect(plain).toMatch(/html:has\(\.marketing-root\) \{\s*scroll-padding-top: var\(--m-header-h\);\s*\}/);
    expect(plain).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{\s*html:has\(\.marketing-root\) \{\s*scroll-behavior: smooth;\s*\}\s*\}/);
    expect(plain.match(/scroll-behavior/g)).toHaveLength(1);
    expect(plain.match(/scroll-padding/g)).toHaveLength(1);
    // The section's own 80px scroll margin is gone: with the padding as well, an anchor would land twice as far down.
    expect(plain).not.toContain("scroll-margin-top");
    // Next turns smooth scrolling off during a route change when the html element says it has it, so a new page opens at its top.
    expect(read("../../app/layout.tsx")).toMatch(/<html\s+lang="en"\s+data-scroll-behavior="smooth"/);
    // The links that need it: each lands on a section that has the id.
    for (const id of ["the-loop", "handoff", "trust"]) {
      expect(chrome).toContain(`href="/#${id}"`);
      expect(landingPage).toContain(`id="${id}"`);
    }
  });
});

describe("buttons", () => {
  it("are crisp, not pills: every marketing call to action has a 6px corner", () => {
    expect(css).toMatch(/\.marketing-cta \{[^}]*border-radius: 6px;/);
    // No later rule rounds them back into pills.
    expect(css).not.toMatch(/\.marketing-cta[^{]*\{[^}]*border-radius: 9{3,4}px;/);
  });
});
