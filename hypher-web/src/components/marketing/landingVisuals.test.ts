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
import { HERO_AGENT_PAIRS, HeroNotePreview, HERO_NOTE_PREVIEW } from "./HeroNotePreview";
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

  it("count everything above the screen as seen, so a fast scroll or a link down the page leaves no blank section behind", () => {
    const [top, , bottom] = /rootMargin: "([^"]+)", threshold: 0\.12/.exec(motion)![1].split(" ").map(parseFloat);
    // Far taller than the page (about 9,000px on a phone), and still held back at the bottom so a section rises as it arrives.
    expect(top).toBeGreaterThanOrEqual(50_000);
    expect(bottom).toBeLessThan(0);
  });

  it("have no drifting lights left: the trust panel floats over a still photo, and nothing else glows or drifts", () => {
    expect(landingPage).not.toContain("marketing-trust__light");
    expect(landingPage).not.toContain("marketing-trust__aperture");
    // (The hero's own horizon, .marketing-horizon, is a different thing: one still, decorative front of light under the dark card, which
    // is described and held to its limits in "the horizon under the hero" below. These are the drifting lights it is not.)
    expect(css).not.toMatch(/room-drift|room-warm|horizon-rise|marketing-trust__aperture/);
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
    expect(stageCss).toMatch(/\.ws-meta \{[^}]*font-family: var\(--font-sans\);[^}]*letter-spacing: 0\.05em;[^}]*text-transform: uppercase;/);
    expect(stageCss).toMatch(/\.ws-label__cmd \{[^}]*font-family: var\(--font-sans\);[^}]*letter-spacing: 0;/);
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

  it("says everything in the site's own sans font: Geist sans for names, commands, and meta line", () => {
    expect(stageCss).toMatch(/\.ws-label__name \{[^}]*font-family: var\(--font-sans\);[^}]*font-size: var\(--ws-name\);[^}]*font-weight: 500;/);
    expect(stageCss).toMatch(/\.ws-label__cmd \{[^}]*font-family: var\(--font-sans\);[^}]*font-size: var\(--ws-cmd\);/);
    expect(stageCss).toMatch(/\.ws-meta \{[^}]*position: absolute;[^}]*left: 16px;[^}]*top: 16px;/);
    expect(stageCss).toMatch(/@container \(min-width: 640px\) \{\s*\.ws-meta \{\s*left: 28px;\s*top: 24px;/);
    for (const m of stageCss.matchAll(/font-family: ([^;]+);/g)) expect(m[1]).toBe("var(--font-sans)");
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
  it("are clean sans labels, all caps and tracked tight, set by the one class they share", () => {
    // The class has an earlier, plainer rule; the last one is what wins, and it is where the labels are set.
    const rules = [...css.matchAll(/(?:^|\n)\.marketing-eyebrow \{([^}]*)\}/g)].map((m) => m[1]);
    expect(rules.length).toBeGreaterThan(0);
    const last = rules[rules.length - 1];
    expect(last).toMatch(/font-family: var\(--font-sans\);/);
    expect(last).toMatch(/font-size: 11px;/);
    expect(last).toMatch(/letter-spacing: 0\.05em;/);
    expect(last).toMatch(/text-transform: uppercase;/);
    // Small text: its colour passes AA on the page (--m-muted, 4.7:1), not the fainter grey it had.
    expect(last).toMatch(/color: var\(--m-muted\);/);
    // Every section intro (including the closing card) goes through SectionIntro and shares the one eyebrow class.
    expect(landingPage.match(/className="marketing-eyebrow"/g)).toHaveLength(1);
    expect(landingPage.match(/eyebrow"/g)).toHaveLength(1);
    // The longer sentence under the demo stays in sentence case.
    expect(css).not.toMatch(/\.marketing-switch__caption \{[^}]*text-transform/);
    // Top nav follows vertical page order: The handoff before How it works.
    const chrome = read("./MarketingChrome.tsx");
    expect(chrome.indexOf('href="/#handoff"')).toBeLessThan(chrome.indexOf('href="/#the-loop"'));
    // /beta/request shares the solid MarketingHeader and sans marketing-eyebrow (no legacy launch-eyebrow).
    const betaForm = read("../BetaRequestForm.tsx");
    expect(betaForm).toContain("<MarketingHeader />");
    expect(betaForm).not.toContain("launch-eyebrow");
    // /pricing locked buttons match the 6px CTA silhouette rather than pills.
    const pricingCards = read("./PricingCards.tsx");
    expect(pricingCards).toContain("tw-rounded-[6px]");
    expect(pricingCards).not.toContain("tw-rounded-full");
  });
});

describe("door marks", () => {
  it("has a mark for every door, drawn in ink and hidden from assistive tech, with the name shown as text beside it", () => {
    for (const door of LANDING_DOORS.items) expect(AGENT_MARK_NAMES).toContain(door.mark);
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
    expect(landingPage).toContain('<AgentMark name={door.mark} className="marketing-door__mark" />');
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

  it("has a redesigned geometric MCP connector for any other agent and marks for every open-standard agent in the hero dock", () => {
    const logos = read("./agentLogos.tsx");
    expect(AGENT_MARK_NAMES).toEqual(["Cursor", "Claude Code", "Codex CLI", "Gemini", "Grok", "Muse", "Copilot", "Windsurf", "Any other agent"]);
    expect(logos).toContain('"Any other agent": PlugGlyph,');
    expect(logos).toContain("export function PlugGlyph");
    expect(logos).not.toMatch(/cloud/i);
    // Two interlocking diagonal arcs + two symmetric terminal nodes centered around (12, 12) inside the 24x24 grid.
    const nodes = [...logos.matchAll(/^ {2}\[([\d.]+), ([\d.]+)\],$/gm)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(nodes).toHaveLength(2);
    expect(nodes[0][0] + nodes[1][0]).toBe(24);
    expect(nodes[0][1] + nodes[1][1]).toBe(24);
    for (const [cx, cy] of nodes) {
      expect(cx).toBeGreaterThan(2);
      expect(cx).toBeLessThan(22);
      expect(cy).toBeGreaterThan(2);
      expect(cy).toBeLessThan(22);
    }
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
    expect(lastRule(".marketing-brand:focus-visible,\n.marketing-cta:focus-visible,\n.marketing-nav-link:focus-visible,\n.marketing-door:focus-within")).toMatch(/outline: 2px solid var\(--m-accent-ink\);/);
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
      ["MCP or CLI", "pilot"],
      ["MCP or CLI", "pilot"],
      ["MCP or CLI", "pilot"],
      ["MCP or CLI", "pilot"],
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
        ".marketing-brand:focus-visible, .marketing-cta:focus-visible, .marketing-nav-link:focus-visible, .marketing-door:focus-within",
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
    // The bright orange itself is only ever a fill: the dots and the caret. The ink and soft fill are the rest.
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

  it("sets the support table's column heads in caps sans: 11px, 0.05em, --m-muted, as an eyebrow is", () => {
    const head = lastRule(".marketing-support thead th")!;
    expect(head).toBeTruthy();
    for (const property of ["font-family", "font-size", "letter-spacing", "text-transform", "color"]) {
      expect(decl(head, property), property).toBe(decl(eyebrow, property));
    }
    expect(head).toMatch(/font-family: var\(--font-sans\);/);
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
    expect(heading).toMatch(/font-family: var\(--font-sans\);/);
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
  /** The card's own 768px block: its bottom padding and its scrim. */
  const wideStart = plain.indexOf("@media (min-width: 768px) {\n  .marketing-hero__card {\n    padding-bottom: 120px;");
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
    // The card has no side padding of its own: its padding is the copy's top (clearing the header) and bottom room above the straddling console.
    expect(decl(card, "padding")).toBe("var(--lx-top) 0 120px");
    expect(wideBlock).toMatch(/\.marketing-hero__card \{\s*padding-bottom: 120px;\s*\}/);
    // The card is the section's first child, directly: there is no page-width wrap around it any more, and the horizon follows it. The
    // header's tone watches the card (data-header-overlay), not the section, which goes on past it into the horizon.
    expect(hero).toMatch(/^<section className="marketing-hero" aria-labelledby="hero-heading">\s*<div className="marketing-hero__card" data-header-overlay>/);
  });

  it("starts at the very top, behind the header, and is 70svh tall (never under 500px) so the horizon and #handoff peek into the first screen", () => {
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
    // The card is 70svh tall, at least 500px, and svh, not vh: the phone's URL bar does not make it jump.
    const card = rule(".marketing-hero__card")!;
    expect(decl(card, "--lx-h")).toBe("max(500px, 70svh)");
    expect(decl(card, "--lx-h")).not.toMatch(/\dvh|calc/);
    // Min-height keeps the card at least 70svh on desktop without clipping stacked tablets.
    expect(decl(card, "min-height")).toBe("var(--lx-h)");
    expect(decl(card, "box-sizing")).toBe("border-box");
    // No cap: nothing bounds the card's height from above but the screen's.
    const heroCss = plain.slice(plain.indexOf("section.marketing-hero {"), plain.indexOf(".marketing-aperture {"));
    expect(heroCss).not.toMatch(/860px|clamp\(620px|max-height/);
    // The sums, as the browser does them: the hero starts at 0 and fills 70% of the screen, letting the 20svh horizon and #handoff peek below it.
    const heroTop = HEADER - HEADER;
    const cardAt = (screen: number) => Math.max(500, Math.round(screen * 0.7));
    expect([heroTop, heroTop + cardAt(900)]).toEqual([0, 630]);
    expect(cardAt(1080)).toBe(756);
    expect(cardAt(2160)).toBe(1512);
    expect(cardAt(500)).toBe(500);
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
    // The split hero grid sits in a .marketing-wrap in the card: the same class, with the same width and gutters, as the header's row.
    expect(hero).toMatch(/<div className="marketing-hero__card" data-header-overlay>\s*<LongExposureField \/>\s*<div className="marketing-wrap">\s*<div className="marketing-hero__grid">\s*<div className="marketing-hero__copy">/);
    expect(read("./MarketingChrome.tsx")).toContain('<div className="marketing-wrap marketing-header__row">');
    // Nothing in the hero changes that wrap's width, margins or padding, or insets the copy from it.
    expect(plain).not.toMatch(/\.marketing-hero[^{}]*\.marketing-wrap/);
    const copy = lastRule(".marketing-hero__copy")!;
    const insets = /(?:^|[\s;])(?:margin[a-z-]*|padding[a-z-]*|left|inset[a-z-]*|translate|transform):/;
    expect(copy).not.toMatch(insets);
    expect(rule(".marketing-hero__card .marketing-hero__copy")).not.toMatch(insets);
    expect(rule(".marketing-hero__grid")).not.toMatch(insets);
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

  it("holds the water, the copy and the bounded-note preview in a split grid: headline, lede and two buttons on the left, HeroNotePreview on the right (the horizon follows outside)", () => {
    // The water is a direct child of the card (LongExposureField measures its parent), and the split grid follows it on the site's wrap.
    expect(hero).toMatch(
      /<div className="marketing-hero__card" data-header-overlay>\s*<LongExposureField \/>\s*<div className="marketing-wrap">\s*<div className="marketing-hero__grid">\s*<div className="marketing-hero__copy">\s*<h1 id="hero-heading"[^>]*>[\s\S]*?<\/h1>\s*<p className="marketing-hero__lede[^"]*"[^>]*>[\s\S]*?<\/p>\s*<div className="marketing-hero__actions[^"]*"[^>]*>[\s\S]*?<\/div>\s*<\/div>\s*<HeroNotePreview \/>\s*<\/div>\s*<\/div>\s*<\/div>\s*<div className="marketing-horizon" aria-hidden="true">\s*<div className="marketing-horizon__dome" \/>\s*<\/div>\s*<\/section>$/,
    );
    expect(hero.match(/<h1/g)).toHaveLength(1);
    expect(hero.match(/<p /g)).toHaveLength(1);
    expect(hero.match(/<MarketingCta /g)).toHaveLength(2);
    expect(hero.match(/<HeroNotePreview \/>/g)).toHaveLength(1);
    for (const gone of ["marketing-pill", "marketing-hero__hint", "LANDING_HERO.eyebrow", "LANDING_HERO.hint", "MarketingHeroStage", "marketing-aperture", "caption"]) {
      expect(hero, gone).not.toContain(gone);
    }
    // The entrance stays in order, from 0: the headline, the lede, the buttons (and delay 3 on the note preview).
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

  it("keeps the caption under the card in sans, centred, readable on the page, and keeps the landing page free of monospace", () => {
    const caption = lastRule(".marketing-switch__caption")!;
    expect(caption).toMatch(/margin: 20px 0 0;/);
    expect(caption).toMatch(/text-align: center;/);
    expect(caption).toMatch(/font-family: var\(--font-sans\);/);
    expect(caption).toMatch(/font-size: 12px;/);
    // The notes under the other sections' illustrations are --vc-muted, 5.9:1 on the page; the faint grey the old caption had is 2.6:1.
    expect(caption).toMatch(/color: var\(--vc-muted\);/);
    expect(contrast(/--vc-muted: (#[0-9a-f]{6});/.exec(css)![1], "#fdfcfc")).toBeGreaterThanOrEqual(4.5);
    expect(css).not.toContain("marketing-hero__caption");
    expect(landingPage).not.toContain("marketing-hero__caption");
    // No monospace anywhere in the marketing landing stylesheet.
    const marketingStart = plain.indexOf(".marketing-root {");
    const marketingEnd = plain.lastIndexOf(".marketing-door h3 {");
    expect(marketingStart).toBeGreaterThan(0);
    expect(marketingEnd).toBeGreaterThan(marketingStart);
    expect(plain.slice(marketingStart, marketingEnd)).not.toContain("--font-mono");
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

/** The smoothstep every eased gradient on the hero is cut from: 0 at 0, 1 at 1, and no slope at either end. */
const smoothstep = (t: number) => t * t * (3 - 2 * t);

describe("the hero's vignette: near-black at the page's margins and most of all at the bottom, in gradients only", () => {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.[\]()*+?^$|>]/g, "\\$&")} \\{([^}]*)\\}`).exec(plain)?.[1];
  const decl = (text: string | undefined, property: string) => new RegExp(`(?:^|[;\\s])${property}: ([^;]+);`).exec(text ?? "")?.[1];
  const wideStart = plain.indexOf("@media (min-width: 768px) {\n  .marketing-hero__card {\n    padding-bottom: 120px;");
  const wide = plain.slice(wideStart, plain.indexOf("\n}\n", wideStart));
  const card = rule(".marketing-hero__card")!;
  /** The alpha and position of every stop of a vignette layer, in order. */
  const stops = (gradient: string) => [...gradient.matchAll(/rgba\(5, 5, 5, ([\d.]+)\) ([\d.]+)%/g)].map((m) => ({ alpha: Number(m[1]), at: Number(m[2]) }));
  const layer = (where: string, name: string) => decl(where, `--lx-vignette-${name}`)!;
  /** The alpha and place of every stop of a side layer: at the window's edge (0%), at the content edge (var(--m-gutter)), or that much plus a percentage of the width. */
  const sideStops = (gradient: string) =>
    [...gradient.matchAll(/rgba\(5, 5, 5, ([\d.]+)\) (0%|var\(--m-gutter\)|calc\(var\(--m-gutter\) \+ ([\d.]+)%\))/g)].map((m) => ({
      alpha: Number(m[1]),
      from: m[2] === "0%" ? ("edge" as const) : ("gutter" as const),
      past: m[3] ? Number(m[3]) : 0,
    }));
  /** The margin in pixels at a window width, from the `--m-gutter` rule that applies there (its `min` cap in rem, and the wrap's own side gutters, doubled). */
  const gutterAt = (viewport: number) => {
    const formula = /--m-gutter: calc\(\(100% - min\(([\d.]+)rem, calc\(100% - (\d+)px\)\)\) \/ 2\);/;
    const base = formula.exec(plain)!;
    const wideRule = formula.exec(plain.slice(plain.indexOf("@media (min-width: 1024px) {\n  :root {")))!;
    const [, cap, sides] = viewport >= 1024 ? wideRule : base;
    return (viewport - Math.min(Number(cap) * 16, viewport - Number(sides))) / 2;
  };

  it("is four layers on the card, as custom properties like the veil: a left side, a right side, a bottom and a soft ellipse for the corners", () => {
    for (const name of ["left", "right", "bottom", "corners"]) expect(decl(card, `--lx-vignette-${name}`), name).toBeTruthy();
    expect(layer(card, "left")).toMatch(/^linear-gradient\(90deg, /);
    expect(layer(card, "right")).toMatch(/^linear-gradient\(270deg, /);
    expect(layer(card, "bottom")).toMatch(/^linear-gradient\(180deg, /);
    expect(layer(card, "corners")).toMatch(/^radial-gradient\(ellipse /);
    expect(decl(card, "--lx-vignette")).toBe("var(--lx-vignette-left), var(--lx-vignette-right), var(--lx-vignette-bottom), var(--lx-vignette-corners)");
  });

  it("is added to the scrim's own list, after the layers it had, stacked and wide: the veil, the copy's scrim, then the vignette", () => {
    const after = rule(".marketing-hero__card::after")!;
    expect(after).toMatch(/background:\s*var\(--lx-top-scrim\),\s*linear-gradient\(\s*180deg,\s*rgba\(10, 10, 10, 0\.8\) 0%[^;]*\),\s*var\(--lx-vignette\);/);
    expect(wide).toMatch(/\.marketing-hero__card::after \{\s*background:\s*var\(--lx-top-scrim\),\s*radial-gradient\(\s*ellipse 58% 78% at 0% 0%,[^;]*\),\s*var\(--lx-vignette\);/);
    // The scrim is still the card's ::after, over the water and under the copy, and nothing new is an image: no url() anywhere in the card's rules.
    expect(after).toMatch(/z-index: 1;/);
    expect(after).not.toMatch(/url\(/);
    expect(card.replace(/background-image: url\("\/marketing\/long-exposure-hero\.webp"\);/, "")).not.toMatch(/url\(/);
  });

  it("is one near-black, #050505, in every layer, which is the colour the horizon under the card starts from", () => {
    for (const name of ["left", "right", "bottom", "corners"]) {
      const all = [...(layer(card, name) + layer(wide, name)).matchAll(/rgba\((\d+), (\d+), (\d+), /g)];
      expect(all.length, name).toBeGreaterThan(10);
      expect(all.every((m) => m[1] === "5" && m[2] === "5" && m[3] === "5"), name).toBe(true);
    }
    expect(rule(".marketing-horizon")).toMatch(/background: #050505;/);
  });

  it("keeps the sides essentially black, 0.98, from the window's edge to the content edge, then fades out over the next 20% of the width on a smoothstep, the same on both sides", () => {
    const left = sideStops(layer(wide, "left"));
    // Every stop is placed by the edge or the gutter, nothing else: no fixed percentage, no px.
    expect(left).toHaveLength([...layer(wide, "left").matchAll(/rgba\(/g)].length);
    // The plateau: 0.98 at the window's edge and still 0.98 at the content edge (--m-gutter), which is essentially black (0.97 to 1).
    expect(left[0]).toEqual({ alpha: 0.98, from: "edge", past: 0 });
    expect(left[1]).toEqual({ alpha: 0.98, from: "gutter", past: 0 });
    expect(left[0].alpha).toBeGreaterThanOrEqual(0.97);
    expect(left[0].alpha).toBeLessThanOrEqual(1);
    // The fade: from the content edge, 20% of the width (18 to 22) to nothing, on a smoothstep of the peak.
    const fade = left.slice(1);
    expect(fade.every((stop) => stop.from === "gutter")).toBe(true);
    expect(fade.at(-1)).toEqual({ alpha: 0, from: "gutter", past: 20 });
    expect(fade.at(-1)!.past).toBeGreaterThanOrEqual(18);
    expect(fade.at(-1)!.past).toBeLessThanOrEqual(22);
    for (const stop of fade) expect(stop.alpha).toBeCloseTo(0.98 * (1 - smoothstep(stop.past / 20)), 2);
    for (let i = 1; i < fade.length; i++) {
      expect(fade[i].alpha).toBeLessThan(fade[i - 1].alpha);
      expect(fade[i].past).toBeGreaterThan(fade[i - 1].past);
      // No step is a visible edge: the biggest the curve takes is 0.15 of the peak between two stops, 2% of the width apart.
      expect(fade[i - 1].alpha - fade[i].alpha).toBeLessThan(0.16);
    }
    // It starts and ends with no slope: the first and last steps are small (a straight line would take 0.1 of the peak in each of them).
    expect(fade[0].alpha - fade[1].alpha).toBeLessThan(0.03);
    expect(fade.at(-2)!.alpha - fade.at(-1)!.alpha).toBeLessThan(0.03);
    // The right is the left mirrored: the same stops from the other edge.
    expect(sideStops(layer(wide, "right"))).toEqual(left);
    expect(layer(wide, "right").replace("270deg", "90deg")).toBe(layer(wide, "left"));
    // So it reaches to where the page's margin ends, at every width, and the water is clear from there on: dark to 68px at 1440 (4.7% of
    // the window) and clear from 356px (24.7%); dark to 308px at 1920 (16%) and clear from 692px (36%).
    expect(gutterAt(1440)).toBe(68);
    expect(gutterAt(1440) + 0.2 * 1440).toBeCloseTo(356, 6);
    expect(gutterAt(1920)).toBe(308);
    expect(gutterAt(1920) + 0.2 * 1920).toBeCloseTo(692, 6);
    expect(gutterAt(768)).toBe(16);
    expect(1 - 2 * ((gutterAt(1440) + 0.2 * 1440) / 1440)).toBeCloseTo(0.506, 3);
  });

  it("is gentler on the sides when stacked, so a phone keeps its middle: the gutter is as dark (0.98) but the fade is 14% of the width, not 20%", () => {
    const wideLeft = sideStops(layer(wide, "left"));
    const stacked = sideStops(layer(card, "left"));
    expect(stacked).toHaveLength([...layer(card, "left").matchAll(/rgba\(/g)].length);
    // The gutter itself, a phone's 16px, is dark all the way, like the wide card's.
    expect(stacked[0]).toEqual({ alpha: 0.98, from: "edge", past: 0 });
    expect(stacked[1]).toEqual({ alpha: 0.98, from: "gutter", past: 0 });
    expect(gutterAt(390)).toBe(16);
    expect(gutterAt(767)).toBe(16);
    // The fade is the shorter one, on the same smoothstep.
    const fade = stacked.slice(1);
    expect(fade.at(-1)).toEqual({ alpha: 0, from: "gutter", past: 14 });
    expect(fade.at(-1)!.past).toBeLessThan(wideLeft.at(-1)!.past);
    for (const stop of fade) expect(stop.alpha).toBeCloseTo(0.98 * (1 - smoothstep(stop.past / 14)), 2);
    for (let i = 1; i < fade.length; i++) expect(fade[i].alpha).toBeLessThan(fade[i - 1].alpha);
    expect(sideStops(layer(card, "right"))).toEqual(stacked);
    expect(layer(card, "right").replace("270deg", "90deg")).toBe(layer(card, "left"));
    // On a 390px phone the two sides take 16px and 14% (55px) each: the dark is gone by 71px (18%, what the old stacked fade reached), and the
    // middle 249px (64%) is untouched, as it was.
    const reach = gutterAt(390) + 0.14 * 390;
    expect(reach).toBeCloseTo(70.6, 1);
    expect(390 - 2 * reach).toBeCloseTo(248.8, 1);
    expect(390 - 2 * reach).toBeGreaterThan(0.6 * 390);
    // A wide card keeps half of its width clear at 1440 (the margins and their fade take 24.7% each side).
    expect(1 - 2 * ((gutterAt(1440) + 0.2 * 1440) / 1440)).toBeGreaterThan(0.5);
  });

  it("reads the page's margin from one value, --m-gutter, which mirrors .marketing-wrap's width, so the dark reaches its content edge at every width", () => {
    // The side layers are placed by it, stacked and wide; the bottom and the corners are not (they were not changed).
    for (const where of [card, wide]) {
      for (const name of ["left", "right"]) expect(layer(where, name), name).toContain("var(--m-gutter)");
    }
    for (const name of ["bottom", "corners"]) expect(layer(card, name) + layer(wide, name), name).not.toContain("--m-gutter");
    // It is defined once, on :root, and once more from 1024px, where the wrap's formula changes (32px of gutter on a side, not 16px).
    expect(plain.match(/--m-gutter: /g)).toHaveLength(2);
    expect(plain).toMatch(/:root \{\s*--m-gutter: calc\(\(100% - min\(81\.5rem, calc\(100% - 32px\)\)\) \/ 2\);\s*\}/);
    expect(plain).toMatch(/@media \(min-width: 1024px\) \{\s*:root \{\s*--m-gutter: calc\(\(100% - min\(81\.5rem, calc\(100% - 64px\)\)\) \/ 2\);\s*\}\s*\}/);
    // The wrap's width is the one in the sections above; the margin is what it leaves either side of it, at every width.
    const wrapBase = /\.marketing-wrap \{\s*width: min\(([\d.]+)rem, calc\(100% - (\d+)px\)\);/.exec(plain)!;
    const wrapWide = /@media \(min-width: 1024px\) \{\s*\.marketing-wrap \{\s*width: min\(([\d.]+)rem, calc\(100% - (\d+)px\)\);/.exec(plain)!;
    const wrapWidth = (viewport: number) => {
      const [, cap, sides] = viewport >= 1024 ? wrapWide : wrapBase;
      return Math.min(Number(cap) * 16, viewport - Number(sides));
    };
    for (const viewport of [320, 360, 390, 600, 767, 768, 1023, 1024, 1280, 1366, 1368, 1369, 1440, 1536, 1920, 2560, 3840]) {
      expect(gutterAt(viewport), `${viewport}`).toBeCloseTo((viewport - wrapWidth(viewport)) / 2, 6);
    }
    // The cases the owner measures: the content edge is 68px in at 1440, 308px at 1920, 16px at a phone and 32px at 1024.
    expect([390, 1024, 1440, 1920].map(gutterAt)).toEqual([16, 32, 68, 308]);
    // In a gradient a % is the gradient's own length, which for the side layers (90deg and 270deg) is the card's width, and the card is full
    // bleed, as the wrap's 100% is: the one measure.
    expect(card).toMatch(/--lx-vignette-left: linear-gradient\(90deg, /);
    expect(decl(rule(".marketing-hero__card"), "box-sizing")).toBe("border-box");
    expect(decl(rule(".marketing-hero__card"), "padding")).toMatch(/ 0 120px$/);
  });

  it("darkens the bottom from nothing at 55% of the height to 0.97 at 96% and 1 at the edge, so the card ends in black", () => {
    const bottom = stops(layer(wide, "bottom"));
    expect(bottom[0]).toEqual({ alpha: 0, at: 55 });
    expect(bottom.at(-1)).toEqual({ alpha: 1, at: 100 });
    const near = bottom.find((stop) => stop.at === 96)!;
    expect(near.alpha).toBeGreaterThanOrEqual(0.97);
    for (const stop of bottom.filter((s) => s.at < 96)) expect(stop.alpha).toBeCloseTo(smoothstep((stop.at - 55) / 45), 1);
    for (let i = 1; i < bottom.length; i++) expect(bottom[i].alpha).toBeGreaterThan(bottom[i - 1].alpha);
    // The water still glows in the middle: nothing is added above 55%, and at 70% (the middle of the lower half) a quarter is dark.
    expect(bottom.find((stop) => stop.at === 70)!.alpha).toBeLessThan(0.3);
    // Stacked, the water's glow is lower and the copy's scrim takes the top, so it starts later: at 64%.
    const stacked = stops(layer(card, "bottom"));
    expect(stacked[0]).toEqual({ alpha: 0, at: 64 });
    expect(stacked.at(-1)).toEqual({ alpha: 1, at: 100 });
    expect(stacked.find((stop) => stop.at === 96)!.alpha).toBeGreaterThanOrEqual(0.97);
  });

  it("shapes the corners with a soft ellipse, clear in the middle and no darker than 0.62 at the far edge", () => {
    const corners = stops(layer(wide, "corners"));
    expect(layer(wide, "corners")).toMatch(/^radial-gradient\(ellipse 78% 70% at 50% 42%, /);
    expect(corners[0]).toEqual({ alpha: 0, at: 50 });
    expect(corners.at(-1)).toEqual({ alpha: 0.62, at: 100 });
    for (const stop of corners) expect(stop.alpha).toBeCloseTo(0.62 * smoothstep((stop.at - 50) / 50), 2);
    // Stacked it is gentler again.
    expect(stops(layer(card, "corners")).at(-1)!.alpha).toBeLessThan(0.62);
  });

  it("puts the full vignette from 768px up, in a rule of its own beside the card's spacing rule", () => {
    expect(wide).toMatch(/\.marketing-hero__card \{\s*padding-bottom: 120px;\s*\}/);
    expect(wide).toMatch(/\.marketing-hero__card \{\s*--lx-vignette-left: [^;]+;\s*--lx-vignette-right: [^;]+;\s*--lx-vignette-bottom: [^;]+;\s*--lx-vignette-corners: [^;]+;\s*\}/);
    // The combined property is set once, on the card, and reads whichever four apply.
    expect(plain.match(/--lx-vignette: /g)).toHaveLength(1);
  });

  it("costs nothing at runtime: gradients on a layer that is painted once, never animated, filtered or blended", () => {
    const after = rule(".marketing-hero__card::after")!;
    expect(after).not.toMatch(/animation|transition|filter|mix-blend-mode|will-change|backdrop/);
    expect([card, after, wide].join("\n")).not.toMatch(/--lx-vignette[^;]*(?:filter|blur|blend)/);
  });
});

describe("the horizon under the hero: a curved front of light rising out of the card's black, so there is no hard edge", () => {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.[\]()*+?^$|>]/g, "\\$&")} \\{([^}]*)\\}`).exec(plain)?.[1];
  const decl = (text: string | undefined, property: string) => new RegExp(`(?:^|[;\\s])${property}:\\s+([^;]+);`).exec(text ?? "")?.[1];
  /** A value on one line. */
  const flat = (value: string | undefined) => value?.replace(/\s+/g, " ").trim();
  const section = rule("section.marketing-hero")!;
  const horizon = rule(".marketing-horizon")!;
  const dome = rule(".marketing-horizon__dome")!;
  const guardRule = rule(".marketing-horizon::before")!;
  const grain = rule(".marketing-horizon::after")!;
  /** The page's own colour, from the token the marketing page paints its body with. */
  const pageBg = /body:has\(\.marketing-root\) \{[^}]*--m-bg: (#[0-9a-f]{6});/.exec(plain)![1];
  const paper = [parseInt(pageBg.slice(1, 3), 16), parseInt(pageBg.slice(3, 5), 16), parseInt(pageBg.slice(5, 7), 16)];
  /** Every stop of a gradient made of the paper: its alpha (1 for the token itself) and where it is, in percent. */
  const paperStops = (gradient: string) =>
    [...gradient.matchAll(/(var\(--m-bg\)|rgba\(253, 252, 252, ([\d.]+)\)) ([\d.]+)%/g)].map((m) => ({ alpha: m[2] === undefined ? 1 : Number(m[2]), at: Number(m[3]) }));
  const heroStart = landingPage.indexOf('<section className="marketing-hero"');
  const hero = landingPage.slice(heroStart, landingPage.indexOf("</section>", heroStart) + "</section>".length);

  /** The horizon's height by the window's, in the browser's own sums. */
  const horizonHeight = (screen: number) => Math.min(220, Math.max(140, 0.2 * screen));
  /** The dome's keyframes (and its static state) as numbers: the scale, and the height of the ellipse's middle over the horizon's bottom edge in horizons. */
  const warp = /@keyframes lx-horizon-warp \{\n([\s\S]*?)\n\}\n/.exec(plain)![1];
  const frames = [...warp.matchAll(/(\d+)% \{([^}]*)\}/g)].map((m) => ({
    at: Number(m[1]),
    body: m[2],
    translateX: decl(m[2], "translate")!.split(" ")[0],
    translateY: Number(decl(m[2], "translate")!.split(" ")[1].replace("%", "")),
    sx: Number(decl(m[2], "scale")!.split(" ")[0]),
    sy: Number(decl(m[2], "scale")!.split(" ")[1]),
    opacity: decl(m[2], "opacity") === undefined ? undefined : Number(decl(m[2], "opacity")),
  }));
  const staticState = {
    translateX: decl(dome, "translate")!.split(" ")[0],
    translateY: Number(decl(dome, "translate")!.split(" ")[1].replace("%", "")),
    sx: Number(decl(dome, "scale")!.split(" ")[0]),
    sy: Number(decl(dome, "scale")!.split(" ")[1]),
  };
  /** The ellipse's middle is `translateY` down the dome's own 2.2 horizons, and the dome's own middle is on the bottom edge before that. */
  const middle = (state: { translateY: number }) => (0.5 - state.translateY / 100) * 2.2;
  /** Where the ellipse's alpha is `at` percent of the way out to the rim (in this gradient, the stop's place), as a height over the bottom edge in horizons, at a distance of `x` px from the centre. */
  const frontAt = (state: { translateY: number; sx: number; sy: number }, t: number, x: number, W: number, H: number) => {
    const rx = 0.8 * W * state.sx; // 160vw wide: 80vw out each side, scaled
    const ry = 1.1 * H * state.sy; // 2.2 horizons tall: 1.1 out
    const under = t * t - (x / rx) ** 2;
    return under < 0 ? null : middle(state) + (ry * Math.sqrt(under)) / H;
  };

  it("is a real element after the card, hidden from assistive technology, with the dome as its one child, and is not inside the card or what the header watches", () => {
    expect(hero).toMatch(/<\/div>\s*<div className="marketing-horizon" aria-hidden="true">\s*<div className="marketing-horizon__dome" \/>\s*<\/div>\s*<\/section>$/);
    expect(hero.indexOf('className="marketing-hero__card"')).toBeLessThan(hero.indexOf('className="marketing-horizon"'));
    expect(hero.match(/marketing-horizon"/g)).toHaveLength(1);
    expect(hero.match(/marketing-horizon__dome/g)).toHaveLength(1);
    // The card closes before it: the horizon is the section's child, after the card's own markup, and holds no text and no link.
    const card = hero.slice(hero.indexOf('<div className="marketing-hero__card"'), hero.indexOf('<div className="marketing-horizon"'));
    expect(card.match(/<div/g)!.length).toBe(card.match(/<\/div>/g)!.length);
    expect(hero.slice(hero.indexOf('<div className="marketing-horizon"'))).not.toMatch(/<(?:a|h\d|p|button)\b|MarketingCta|\{/);
    // The straight band it replaces is gone: no pseudo-element on the section, no gradient token for it.
    expect(plain).not.toMatch(/section\.marketing-hero::(?:after|before)/);
    expect(plain).not.toMatch(/--lx-band:/);
    expect(landingPage).not.toMatch(/marketing-hero__(?:band|fade)/);
    expect(plain).not.toMatch(/\.marketing-hero__card[^{}]*--lx-band/);
  });

  it("is as tall as clamp(140px, 20svh, 220px), clips the dome (which is wider than the window), and tucks one pixel under the card's bottom edge", () => {
    expect(decl(section, "--lx-band-h")).toBe("clamp(140px, 20svh, 220px)");
    expect(decl(horizon, "position")).toBe("relative");
    expect(decl(horizon, "overflow")).toBe("hidden");
    expect(decl(horizon, "height")).toBe("var(--lx-band-h)");
    // One pixel under the card's last row, which is the same black: a fractional height leaves no light hairline.
    expect(decl(horizon, "margin-top")).toBe("-1px");
    // The browser's own sums: 140px on a short window, 20svh in the middle, 220px on a tall one.
    expect(horizonHeight(500)).toBe(140);
    expect(horizonHeight(844)).toBeCloseTo(168.8, 5);
    expect(horizonHeight(900)).toBeCloseTo(180, 5);
    expect(horizonHeight(1080)).toBeCloseTo(216, 5);
    expect(horizonHeight(1600)).toBe(220);
    // It is the dome's containing block and its clip, so nothing of the 160vw ellipse makes the page wider than the window.
    expect(decl(dome, "position")).toBe("absolute");
    expect(decl(dome, "width")).toBe("160vw");
    expect(plain).not.toMatch(/\.marketing-horizon__dome \{[^}]*position: fixed/);
  });

  it("has the card's black for a base and, over the dome, a seam guard: paper at the very bottom, solid for the last 7%, eased on a smoothstep to nothing by 40%", () => {
    // The base is #050505, the one near-black of the card's vignette.
    expect(decl(horizon, "background")).toBe("#050505");
    // The guard is the ::before, the whole horizon, over the dome (z-index 1: the dome is z-index auto, in the same stacking context), under the grain (z-index 2).
    expect(guardRule).toMatch(/content: "";\s*position: absolute;\s*inset: 0;\s*z-index: 1;\s*pointer-events: none;/);
    expect(decl(dome, "z-index")).toBeUndefined();
    expect(Number(decl(grain, "z-index"))).toBeGreaterThan(Number(decl(guardRule, "z-index")));
    const background = flat(decl(guardRule, "background"))!;
    // It points up from the bottom edge.
    expect(background).toMatch(/^linear-gradient\( 0deg, var\(--m-bg\) 0%, var\(--m-bg\) 7%, /);
    expect(background).toMatch(/, rgba\(253, 252, 252, 0\) 40% \)$/);
    const stops = paperStops(background);
    expect(stops[0]).toEqual({ alpha: 1, at: 0 });
    expect(stops[1]).toEqual({ alpha: 1, at: 7 });
    expect(stops.at(-1)).toEqual({ alpha: 0, at: 40 });
    expect(stops.length).toBeGreaterThanOrEqual(8);
    expect(stops.length).toBeLessThanOrEqual(12);
    // Solid for the last 6 to 8% and clear by about 40%.
    expect(stops[1].at).toBeGreaterThanOrEqual(6);
    expect(stops[1].at).toBeLessThanOrEqual(8);
    expect(stops.at(-1)!.at).toBeGreaterThanOrEqual(35);
    expect(stops.at(-1)!.at).toBeLessThanOrEqual(45);
    // Each stop is on the smoothstep between the two ends, so it leaves the paper and arrives at nothing with no slope.
    for (let i = 2; i < stops.length; i++) {
      expect(stops[i].alpha, `${stops[i].at}%`).toBeLessThan(stops[i - 1].alpha);
      expect(stops[i].at).toBeGreaterThan(stops[i - 1].at);
      expect(Math.abs(stops[i].alpha - (1 - smoothstep((stops[i].at - 7) / 33))), `${stops[i].at}%`).toBeLessThan(0.01);
    }
    // Every colour in it is the page's own paper, so the end of it is the token and the rest are its channels.
    expect(paper).toEqual([253, 252, 252]);
    expect(pageBg).toBe("#fdfcfc");
    expect(background).not.toMatch(/#050505|rgba\((?!253, 252, 252)/);
  });

  it("meets #handoff with no seam: the bottom row is the page's own --m-bg across the whole width in every state of the dome, and the top row is the card's black", () => {
    // The token is the page's: the body is painted with it, the marketing root adds no fill of its own, and the header's fallback is the same.
    expect(plain).toMatch(/body:has\(\.marketing-root\) \{[^}]*background: var\(--m-bg\);/);
    expect(decl(rule(".marketing-root"), "background")).toBe("transparent");
    expect(decl(rule(".marketing-header[data-overlay]::before"), "background")).toBe(pageBg);
    expect(plain).not.toMatch(/#handoff[^{]*\{[^}]*background/);
    expect(plain).not.toMatch(/(?:^|\n)\.marketing-section \{[^}]*background/);
    // The last 7% is the paper itself, opaque, painted over the dome (see the guard above): whatever the dome's alpha under it, the bottom row is the token.
    // (Under the dome it would come out a level off in places: the browser dithers the dome's alpha. Over it, it is flat and exact.) And the dome is
    // the one gradient, in the paper's channels only, with no other layer, filter, blend or tint.
    expect(paperStops(flat(decl(dome, "background"))!).length).toBe([...flat(decl(dome, "background"))!.matchAll(/\d+%/g)].length);
    expect(dome).not.toMatch(/filter|mix-blend-mode|backdrop|rgba\((?!253, 252, 252)/);
    expect(horizon).not.toMatch(/filter|mix-blend-mode|backdrop/);
    expect(guardRule).not.toMatch(/filter|mix-blend-mode|backdrop/);
    // The grain is the one thing over it, and it is gone from the last 12% of the height (and from the first of it, which is the card's flat black).
    expect(flat(decl(grain, "mask-image"))).toMatch(/transparent 0%, #000 \d+%, #000 \d+%, transparent (?:8\d|9\d|100)%\)$/);
    // The dome's rim is under the top row in every state it has (static, and each of the four keyframes), so the horizon's top row is the card's black:
    // the alpha at the rim's 94.5% stop is 0.02, and the ellipse's top there is below the horizon's top edge.
    for (const state of [staticState, ...frames]) {
      const apex = middle(state) + 1.1 * state.sy * 0.945;
      expect(apex, JSON.stringify(state)).toBeLessThan(0.95);
      expect(apex).toBeGreaterThan(0);
    }
  });

  it("is a large ellipse anchored on the bottom edge, 160vw by 2.2 horizons, filled with the paper: solid in the middle, then 12 smoothstep stops to nothing at the rim", () => {
    expect(decl(dome, "position")).toBe("absolute");
    expect(decl(dome, "left")).toBe("50%");
    expect(decl(dome, "bottom")).toBe("0");
    expect(decl(dome, "width")).toBe("160vw");
    expect(decl(dome, "height")).toBe("calc(var(--lx-band-h) * 2.2)");
    expect(decl(dome, "transform-origin")).toBe("50% 50%");
    expect(decl(dome, "pointer-events")).toBe("none");
    const background = flat(decl(dome, "background"))!;
    expect(background).toMatch(/^radial-gradient\( closest-side, var\(--m-bg\) 0%, var\(--m-bg\) 34%, /);
    expect(background).toMatch(/rgba\(253, 252, 252, 0\) 100% \)$/);
    const stops = paperStops(background);
    // Two solid stops (the middle of it), then 12 eased ones.
    expect(stops.slice(0, 2)).toEqual([{ alpha: 1, at: 0 }, { alpha: 1, at: 34 }]);
    const eased = stops.slice(2);
    expect(eased).toHaveLength(12);
    expect(eased.at(-1)).toEqual({ alpha: 0, at: 100 });
    for (let i = 0; i < eased.length; i++) {
      const before = i === 0 ? stops[1] : eased[i - 1];
      expect(eased[i].alpha).toBeLessThan(before.alpha);
      expect(eased[i].at).toBeGreaterThan(before.at);
      expect(Math.abs(eased[i].alpha - (1 - smoothstep((eased[i].at - 34) / 66))), `${eased[i].at}%`).toBeLessThan(0.01);
      // No step is an edge: the biggest the curve takes between two stops is a fifth of the whole.
      expect(before.alpha - eased[i].alpha).toBeLessThan(0.2);
    }
    // The ellipse's middle is on the bottom edge's line at 50% (translate 50%), and the rest is the static state of the warp: below.
    expect(background).not.toMatch(/url\(/);
  });

  it("holds the shape of the warp at its middle when it is not moving: a rounded arch, high in the middle and dark down the sides, centred and not animated", () => {
    expect(staticState.translateX).toBe("-50%");
    // Between the first and the last keyframe in both directions, so it is a mid-warp shape.
    const first = frames[0];
    const last = frames.at(-1)!;
    expect(staticState.sx).toBeGreaterThan(first.sx);
    expect(staticState.sx).toBeLessThan(last.sx);
    expect(staticState.sy).toBeGreaterThan(first.sy);
    expect(staticState.sy).toBeLessThanOrEqual(Math.max(...frames.map((f) => f.sy)));
    expect(middle(staticState)).toBeLessThan(0);
    // The static state sets no animation, no timeline and no will-change: with no scroll timeline, or with reduced motion, nothing moves and nothing is promoted.
    expect(dome).not.toMatch(/animation|will-change|transition/);
    // At 1440 by 900 (the horizon is 378px) the middle of the arch is lit to half at about half of the horizon's height, and the sides are dark at the window's edge:
    // a curved front, higher in the middle by more than a third of the horizon.
    const [W, H] = [1440, 378];
    const centre = frontAt(staticState, 0.67, 0, W, H)!;
    const edge = frontAt(staticState, 0.67, W / 2, W, H);
    expect(centre).toBeGreaterThan(0.3);
    expect(centre).toBeLessThan(0.7);
    expect(edge === null || centre - edge > 0.35).toBe(true);
  });

  it("warps in four keyframes, using only scale, translate, transform and opacity, and a timing function between them: the arch rises, bulges, then widens", () => {
    expect(frames.map((f) => f.at)).toEqual([0, 33, 66, 100]);
    // 3 to 4 keyframes with a gentle ease between each (the last has no segment after it).
    expect(frames.length).toBeGreaterThanOrEqual(3);
    expect(frames.length).toBeLessThanOrEqual(4);
    for (const f of frames.slice(0, -1)) expect(f.body).toMatch(/animation-timing-function: cubic-bezier\(0\.4, 0, 0\.3, 1\);/);
    // Only these properties are in the keyframes, and the shape's are both there in every one of them.
    const props = [...warp.matchAll(/^\s+([a-z-]+):/gm)].map((m) => m[1]);
    for (const p of new Set(props)) expect(["translate", "scale", "transform", "opacity", "animation-timing-function"], p).toContain(p);
    for (const f of frames) {
      expect(f.body).toMatch(/translate: -50% [\d.]+%;/);
      expect(f.body).toMatch(/scale: [\d.]+ [\d.]+;/);
      expect(f.translateX).toBe("-50%");
    }
    // No gradient, filter, size, position, mask or paint property is animated: the gradient is painted once.
    expect(warp).not.toMatch(/gradient|filter|blur|width|height|margin|padding|\btop\b|\bleft\b|bottom|inset|background|clip-path|mask|box-shadow/);
    // Start: a low, flat, narrow arch. End: wide, and as tall as it gets short of the horizon's top. In between: it grows faster up than out, so the U deepens.
    const [a, b, c, d] = frames;
    expect(a.sx).toBeLessThan(0.7);
    expect(a.sy).toBeLessThan(0.5);
    expect(d.sx).toBeGreaterThanOrEqual(1.3);
    expect(d.sx).toBe(Math.max(...frames.map((f) => f.sx)));
    expect(b.sy / a.sy).toBeGreaterThan(b.sx / a.sx);
    // The aspect (up over out) is deepest in the middle and flatter at the end: the dark wraps it most there, then it widens.
    const aspect = (f: { sx: number; sy: number }) => f.sy / f.sx;
    expect(Math.max(aspect(b), aspect(c))).toBeGreaterThan(aspect(a));
    expect(Math.max(aspect(b), aspect(c))).toBeGreaterThan(aspect(d));
    // The scale only grows, each way, from the start to the end of it (the horizon rises and widens; it never shrinks back).
    for (let i = 1; i < frames.length; i++) expect(frames[i].sx).toBeGreaterThan(frames[i - 1].sx);
    for (let i = 1; i < frames.length; i++) expect(frames[i].sy).toBeGreaterThanOrEqual(frames[i - 1].sy);
    // It fades up out of the dark in the first stretch and is at full strength by the end.
    expect(a.opacity).toBeLessThan(1);
    expect(a.opacity).toBeGreaterThanOrEqual(0.5);
    expect(b.opacity).toBe(1);
    expect(d.opacity).toBe(1);
  });

  it("makes the curve in the numbers: at 1440 by 900 the front is at about a tenth of the horizon, then a third, then a half to two thirds of it, in the middle, and the window's edge is dark until the end", () => {
    const [W, H] = [1440, 378];
    const centres = frames.map((f) => frontAt(f, 0.67, 0, W, H)!);
    const edges = frames.map((f) => frontAt(f, 0.67, W / 2, W, H));
    // The half-light front of the middle rises with every keyframe, from low to over half the horizon.
    for (let i = 1; i < centres.length; i++) expect(centres[i]).toBeGreaterThan(centres[i - 1]);
    expect(centres[0]).toBeLessThan(0.2);
    expect(centres.at(-1)!).toBeGreaterThan(0.5);
    expect(centres.at(-1)!).toBeLessThan(0.8);
    // The sides stay dark longer: at the window's edge the front is not above the bottom of the horizon (nothing there is half-lit) until the last keyframe,
    // where it is above a quarter of the horizon: the light has reached the edge, with the front still higher in the middle (curved), not flat.
    for (const edge of edges.slice(0, 3)) expect(edge === null || edge < 0.1).toBe(true);
    expect(edges.at(-1)!).toBeGreaterThan(0.25);
    expect(centres.at(-1)! - edges.at(-1)!).toBeGreaterThan(0.1);
    // The U is deepest before the end: the middle is higher than the edge by more halfway (where the edge is dark: no front) than at the end.
    expect(centres[2] - (edges[2] ?? 0)).toBeGreaterThan(centres[3] - edges[3]!);
  });

  it("is dithered by the photographs' own film grain, over the horizon, faded in and out so it leaves no seam", () => {
    const tile = decl(section, "--lx-grain")!;
    // The same noise as .marketing-photo::after: fractal noise at 0.85, three octaves, in grey, in a 200px tile, painted once.
    const photo = /\.marketing-photo::after \{[^}]*background-image: (url\("data:image\/svg\+xml,[^"]+"\));/.exec(plain)![1];
    expect(tile).toBe(photo);
    expect(tile).toContain("feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'");
    // Over the whole horizon, above the dome (it comes later in the markup order and is positioned), and it takes no clicks.
    expect(decl(grain, "content")).toBe('""');
    expect(grain).toMatch(/position: absolute;\s*inset: 0;/);
    expect(decl(grain, "pointer-events")).toBe("none");
    expect(decl(grain, "background-image")).toBe("var(--lx-grain)");
    expect(decl(grain, "background-size")).toBe("200px 200px");
    // Very faint: 8% of the tile's grey, overlaid (as the photographs' grain is: it works on the greys and leaves the black and the paper alone, where a
    // plain 8% of mid-grey lifts the black by about 9 levels), with no animation, filter or transition. The horizon is its own stacking context, so the blend
    // has the horizon for a backdrop and nothing else.
    expect(Number(decl(grain, "opacity"))).toBeLessThanOrEqual(0.1);
    expect(Number(decl(grain, "opacity"))).toBeGreaterThanOrEqual(0.04);
    expect(decl(grain, "mix-blend-mode")).toBe("overlay");
    expect(plain).toMatch(/\.marketing-photo::after \{[^}]*mix-blend-mode: overlay;/);
    expect(decl(horizon, "isolation")).toBe("isolate");
    expect(grain).not.toMatch(/animation|filter|transition/);
    // Nothing at the top, where the card above is flat black, and nothing at the paper, where the section below has none (and over the white
    // that the dome leaves in the lower part, where a grey grain would dirty the paper).
    const mask = decl(grain, "mask-image")!;
    expect(mask).toMatch(/^linear-gradient\(180deg, transparent 0%, #000 \d+%, #000 \d+%, transparent \d+%\)$/);
    expect(decl(grain, "-webkit-mask-image")).toBe(mask);
    const maskStops = [...mask.matchAll(/(transparent|#000) (\d+)%/g)].map((m) => ({ clear: m[1] === "transparent", at: Number(m[2]) }));
    expect(maskStops[0]).toEqual({ clear: true, at: 0 });
    expect(maskStops.at(-1)!.clear).toBe(true);
    expect(maskStops.at(-1)!.at).toBeLessThanOrEqual(90);
    // It is a pseudo-element of the horizon, as the dome's sibling, and the section has none of its own any more.
    expect(plain).not.toMatch(/section\.marketing-hero::before/);
  });

  it("brings the next section's intro up soon after the horizon: #handoff has a short top, 8px and 16px from 768px, not the 96 and 112px of the others", () => {
    expect(decl(rule("#handoff.marketing-section"), "padding-top")).toBe("8px");
    expect(plain).toMatch(/@media \(min-width: 768px\) \{\s*#handoff\.marketing-section \{\s*padding-top: 16px;\s*\}\s*\}/);
    // The other sections keep theirs.
    const lastSection = [...plain.matchAll(/(?:^|\n)\.marketing-section \{([^}]*)\}/g)].map((m) => m[1]).at(-1);
    expect(decl(lastSection, "padding")).toBe("96px 0 24px");
    expect(plain).toMatch(/@media \(min-width: 768px\) \{\s*\.marketing-section \{\s*padding-top: 112px;\s*\}\s*\}/);
    // The id rule is the more specific one, so it wins at both widths wherever it is in the sheet.
    expect(landingPage).toContain('<section id="handoff" className="marketing-section"');
    // The horizon is the paper across the width for its last 7% for certain (the seam guard), so the eyebrow follows a whole light stretch, not a dark one.
    expect(paperStops(flat(decl(guardRule, "background"))!)[1]).toEqual({ alpha: 1, at: 7 });
  });
});

describe("the horizon warps as it crosses the screen: a view timeline, progressive, compositor-only", () => {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const decl = (text: string | undefined, property: string) => new RegExp(`(?:^|[;\\s])${property}:\\s+([^;]+);`).exec(text ?? "")?.[1];
  const guardOpen = "@media (prefers-reduced-motion: no-preference) {\n  @supports (animation-timeline: view()) and (view-timeline-name: --lx-horizon) {";
  const guardStart = plain.indexOf(guardOpen);
  const guard = plain.slice(guardStart, plain.indexOf("\n}\n", guardStart) + 3);
  const horizonRule = /\.marketing-horizon \{([^}]*)\}/.exec(guard)?.[1];
  const domeRule = /\.marketing-horizon__dome \{([^}]*)\}/.exec(guard)?.[1];
  const warp = /@keyframes lx-horizon-warp \{\n([\s\S]*?)\n\}\n/.exec(plain)![1];

  it("is only where the browser has view timelines and the visitor allows motion: inside @supports (with the view-timeline check) in the no-preference query", () => {
    expect(guardStart).toBeGreaterThan(0);
    expect(guard.startsWith(guardOpen)).toBe(true);
    // Nothing of it is written anywhere else: not the timeline's name, not the range, not the animation, not the will-change.
    const outside = plain.replace(guard, "");
    expect(outside).not.toMatch(/--lx-horizon|view-timeline/);
    expect(outside).not.toMatch(/animation: lx-horizon-warp/);
    expect(outside).not.toMatch(/\.marketing-horizon[^{}]*\{[^}]*(?:animation|will-change)/);
    // The hero's own scroll timelines are still in their own guard, and the horizon's is not mixed into it.
    const heroGuard = plain.slice(plain.indexOf("@media (prefers-reduced-motion: no-preference) {\n  @supports (animation-timeline: scroll()) {"));
    expect(heroGuard.slice(0, heroGuard.indexOf("\n}\n"))).not.toMatch(/horizon/);
    // Reduced motion needs no rule of its own to turn it off: the default is the static shape, and the guard says "no-preference".
    expect(guard).not.toMatch(/reduce\b/);
  });

  it("names a view timeline on the horizon (block axis) and ties the dome to it, with the range from the horizon appearing to its top meeting the header", () => {
    expect(horizonRule).toMatch(/view-timeline-name: --lx-horizon;\s*view-timeline-axis: block;/);
    expect(domeRule).toMatch(/animation: lx-horizon-warp linear both;\s*animation-timeline: --lx-horizon;\s*animation-range: entry 0% cover 65%;/);
    // The timeline comes after the shorthand that would reset it.
    expect(domeRule!.indexOf("animation: ")).toBeLessThan(domeRule!.indexOf("animation-timeline"));
    // The one will-change in it is on the dome, and it is a transform (one layer, the dome's, which is the one that moves).
    expect(guard.match(/will-change/g)).toHaveLength(1);
    expect(decl(domeRule, "will-change")).toBe("transform");
    expect(horizonRule).not.toMatch(/will-change|animation(?!-)/);
    // The range's end, as the browser does the sums: cover 100% is the horizon's bottom edge leaving at the top, so cover 65% is 0.65 of
    // (the window plus the horizon) of scroll from the horizon first showing. That is the horizon's top edge reaching the header (the window less
    // the header, over the window plus the horizon) for the window heights the page is made for.
    const horizon = (screen: number) => Math.min(480, Math.max(260, 0.42 * screen));
    for (const screen of [700, 768, 844, 900, 1080]) {
      const meetsHeader = (screen - 65) / (screen + horizon(screen));
      expect(Math.abs(meetsHeader - 0.65), `${screen}`).toBeLessThan(0.02);
    }
  });

  it("moves only transform properties and opacity: no gradient, size, filter or layout in the keyframes, and no scroll listener", () => {
    for (const p of new Set([...warp.matchAll(/^\s+([a-z-]+):/gm)].map((m) => m[1]))) {
      expect(["translate", "scale", "transform", "opacity", "animation-timing-function"], p).toContain(p);
    }
    expect(warp).not.toMatch(/gradient|filter|blur|width|height|margin|padding|top|left|inset|background|clip-path|mask/);
    // No other animation is on the dome or the horizon, and the grain is static.
    expect(plain.match(/animation: lx-horizon-warp/g)).toHaveLength(1);
    expect(plain).not.toMatch(/\.marketing-horizon::after \{[^}]*(?:animation|transition)/);
    for (const source of [landingPage, read("./MarketingHeaderTone.tsx"), motion]) {
      expect(source).not.toMatch(/addEventListener\(\s*["'](?:scroll|wheel|touchmove|resize)/);
      expect(source).not.toMatch(/\bonscroll\b|onScroll|scrollY|pageYOffset|useScroll/);
    }
  });

  it("is one extra composited layer: only the dome has will-change, and nothing in the horizon is filtered, blended or blurred", () => {
    const horizonCss = plain.slice(plain.indexOf(".marketing-horizon {"), plain.indexOf(".marketing-hero__card {"));
    expect(horizonCss).toContain(".marketing-horizon__dome {");
    expect(horizonCss).toContain(".marketing-horizon::before {");
    expect(horizonCss).toContain(".marketing-horizon::after {");
    expect(horizonCss.match(/will-change/g) ?? []).toHaveLength(0); // the static rules promote nothing
    expect(horizonCss).not.toMatch(/filter|backdrop|blur\(/);
    // The grain's overlay is the one blend in it, and it is over the dome inside the horizon's own stacking context, so it is a small group (the horizon), not the page.
    expect(horizonCss.match(/mix-blend-mode/g)).toHaveLength(1);
    expect(guard).not.toMatch(/filter|backdrop|mix-blend-mode|blur\(/);
    // The water's budget is as it was.
    expect(read("./longExposureShader.ts")).toMatch(/maxDpr: 1\.5,\s*pixelBudget: 2_400_000,\s*maxFps: 30,/);
  });
});

describe("the hero lets go as it scrolls away: scroll-driven, progressive, compositor-only", () => {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const guardStart = plain.indexOf("@media (prefers-reduced-motion: no-preference) {\n  @supports (animation-timeline: scroll()) {");
  const guard = plain.slice(guardStart, plain.indexOf("\n}\n", guardStart) + 3);
  const keyframes = (name: string) => new RegExp(`@keyframes ${name} \\{\\n([\\s\\S]*?)\\n\\}\\n`).exec(plain)?.[1] ?? "";
  const props = (body: string) => [...body.matchAll(/^\s+([a-z-]+):/gm)].map((m) => m[1]);
  const heroFiles = [landingPage, read("./LongExposureField.tsx"), read("./MarketingHeaderTone.tsx"), motion];

  it("is only where the browser has scroll timelines and the visitor allows motion: inside @supports and the no-preference query", () => {
    expect(guardStart).toBeGreaterThan(0);
    expect(guard).toMatch(/^@media \(prefers-reduced-motion: no-preference\) \{\n  @supports \(animation-timeline: scroll\(\)\) \{/);
    // Nothing scroll-linked is written anywhere else: not a timeline, not a range, not the sink layer. (The horizon's warp has a guard of its
    // own, with the same conditions and a view-timeline check; it is held to them in "the horizon warps as it crosses the screen" below.)
    const horizonGuardStart = plain.indexOf("@media (prefers-reduced-motion: no-preference) {\n  @supports (animation-timeline: view())");
    expect(horizonGuardStart).toBeGreaterThan(guardStart + guard.length - 1);
    const outside = plain.replace(guard, "").replace(plain.slice(horizonGuardStart, plain.indexOf("\n}\n", horizonGuardStart) + 3), "");
    expect(outside).not.toMatch(/animation-timeline|animation-range|view-timeline|scroll-timeline/);
    expect(outside).not.toMatch(/\.marketing-hero__card::before/);
    expect(outside).not.toMatch(/animation: lx-/);
    // Reduced motion needs no rule of its own to turn it off: the default is the static hero, and the guard says "no-preference".
    expect(guard).not.toMatch(/reduce\b/);
  });

  it("ties two things to the page's scroll: the copy fades and drifts up over the first (--lx-top - 40px), and a dark layer over the water deepens over 90% of the card", () => {
    expect(guard).toMatch(/\.marketing-hero__card \.marketing-hero__copy \{\s*animation: lx-copy-out linear both;\s*animation-timeline: scroll\(root block\);\s*animation-range: 0px calc\(var\(--lx-top\) - 40px\);\s*\}/);
    expect(guard).toMatch(/\.marketing-hero__card::before \{[^}]*animation: lx-sink linear both;\s*animation-timeline: scroll\(root block\);\s*animation-range: 0px calc\(var\(--lx-h\) \* 0\.9\);\s*\}/);
    // The timeline comes after the shorthand that would reset it, in both rules, and both are linear: the page's own scroll sets the pace.
    for (const body of guard.match(/animation: lx-[^}]*\}/g)!) expect(body.indexOf("animation: ")).toBeLessThan(body.indexOf("animation-timeline"));
    // The card is at the very top of the page (pulled up under the header), so the scroll position is how far it has gone.
    expect(plain).toMatch(/section\.marketing-hero \{[^}]*margin-top: calc\(var\(--m-header-h\) \* -1\);/);
    // Both lengths are the card's own, and both are declared on it: --lx-top is the copy's top (header, then 48 to 96px) and --lx-h its height.
    const cardRule = /(?:^|\n)\.marketing-hero__card \{([^}]*)\}/.exec(plain)![1];
    expect(cardRule).toContain("--lx-top: calc(var(--m-header-h) + clamp(48px, 9svh, 96px));");
    expect(cardRule).toContain("--lx-h: max(500px, 70svh);");
  });

  it("fades the copy out by the time its first line, scrolling up, reaches the logo: never laid over the clear header's logo or links", () => {
    // The sums, as the browser does them, for the screens it is checked at. The copy's top is --lx-top down; the fade ends after
    // (--lx-top - 40px) of scroll, when that top is 40px down, just under the logo (26 to 37px). The headline overlaps the logo only once its
    // top is above 37px, so by then it is at nothing.
    const lxTop = (screen: number) => 65 + Math.min(96, Math.max(48, 0.09 * screen));
    for (const screen of [390, 560, 768, 844, 900, 1080, 1440]) {
      const fadeEnds = lxTop(screen) - 40;
      const overlapsLogoFrom = lxTop(screen) - 37;
      expect(fadeEnds, `${screen}`).toBeLessThan(overlapsLogoFrom);
      // At the point the headline first touches the logo the copy is at nothing (the fade is linear).
      expect(Math.max(0, 1 - overlapsLogoFrom / fadeEnds), `${screen}`).toBe(0);
    }
    expect(Math.round(lxTop(900) - 40)).toBe(106);
    // At the top of the page nothing has changed: no scroll, so the copy is at full strength, with the entrance it had.
    expect(1 - 0 / (lxTop(900) - 40)).toBe(1);
  });

  it("animates the copy and split-viewport note preview through their wrappers: children keep their entrance, and no element has two animations on one property", () => {
    // The wrappers are .marketing-hero__copy (headline, lede, buttons) and .marketing-hero__artifact (holding .hero-ui.marketing-intro).
    expect(landingPage).toMatch(/<div className="marketing-hero__copy">\s*<h1 id="hero-heading" className="tw-text-balance marketing-intro"/);
    expect(read("./HeroNotePreview.tsx")).toMatch(/<div className="marketing-hero__artifact">[\s\S]*?<div className="hero-ui marketing-intro"/);
    expect(plain).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{\s*\.marketing-intro \{\s*animation: marketing-rise 900ms var\(--m-ease\) both;/);
    expect(guard).not.toMatch(/marketing-intro|marketing-rise|\bh1\b|__lede|__actions|\.marketing-cta|\.hero-ui\b/);
    // Neither wrapper sets animation, opacity or transform outside the guard for the scroll to fight with.
    const wrappers = [...plain.matchAll(/(?:^|\n)(?:\.marketing-hero__card )?\.marketing-hero__(?:copy|artifact) \{([^}]*)\}/g)].map((m) => m[1]).join("\n");
    expect(wrappers).not.toMatch(/animation|opacity|transform|translate/);
    // Copy fades on all widths; artifact fades on the same range from 960px up where it sits beside the copy.
    expect(guard).toMatch(/@media \(min-width: 960px\) \{\s*\.marketing-hero__card \.marketing-hero__artifact \{\s*animation: lx-copy-out linear both;\s*animation-timeline: scroll\(root block\);\s*animation-range: 0px calc\(var\(--lx-top\) - 40px\);\s*\}\s*\}/);
    expect(guard.match(/animation: lx-copy-out/g)).toHaveLength(2);
  });

  it("moves only opacity and transform: the copy's keyframes fade to 0 and drift 32px up, and the sink's change the opacity and nothing else", () => {
    const copyFrames = keyframes("lx-copy-out");
    expect(props(copyFrames).sort()).toEqual(["opacity", "transform"]);
    expect(copyFrames).toMatch(/to \{\s*opacity: 0;\s*transform: translateY\(-32px\);\s*\}/);
    const drift = Number(/translateY\(-(\d+)px\)/.exec(copyFrames)![1]);
    expect(drift).toBeGreaterThanOrEqual(24);
    expect(drift).toBeLessThanOrEqual(40);
    const sinkFrames = keyframes("lx-sink");
    expect(props(sinkFrames)).toEqual(["opacity", "opacity"]);
    expect(sinkFrames).toMatch(/from \{\s*opacity: 0;\s*\}\s*to \{\s*opacity: 1;\s*\}/);
    // No gradient, filter or layout property is animated: neither set of keyframes mentions one, and the sink's gradient is a static background.
    for (const frames of [copyFrames, sinkFrames]) expect(frames).not.toMatch(/gradient|filter|blur|width|height|margin|padding|top|left|inset|background|clip-path/);
    // Only these two keyframe sets are scroll-linked in this guard (the horizon's warp is the third, on a view timeline, in its own).
    expect(guard.match(/animation: (lx-[a-z-]+)/g)).toEqual(["animation: lx-sink", "animation: lx-copy-out", "animation: lx-copy-out"]);
  });

  it("puts the darkening on a layer of its own: the card's ::before, over the water and under the copy, a static radial veil with a deepening opacity", () => {
    const sink = /\.marketing-hero__card::before \{([^}]*)\}/.exec(guard)![1];
    expect(sink).toMatch(/content: "";\s*position: absolute;\s*inset: 0;\s*z-index: 1;\s*pointer-events: none;\s*background: var\(--lx-sink\);/);
    // The copy is z-index 2, the water 0, the scrim (::after) 1: the sink is over the water and under the copy.
    expect(plain).toMatch(/\.marketing-hero__card \.marketing-hero__copy \{\s*position: relative;\s*z-index: 2;/);
    expect(plain).toMatch(/\.marketing-lx \{\s*position: absolute;\s*inset: 0;\s*z-index: 0;/);
    // The veil is the vignette's black, radial, darkest at the edges, and is declared inside the guard: a card with no scroll timeline has no layer.
    const veil = /--lx-sink: (radial-gradient\([^;]+\));/.exec(guard)![1];
    const alphas = [...veil.matchAll(/rgba\(5, 5, 5, ([\d.]+)\)/g)].map((m) => Number(m[1]));
    expect(alphas.length).toBeGreaterThanOrEqual(3);
    expect(alphas).toEqual([...alphas].sort((a, b) => a - b));
    expect(alphas.at(-1)).toBeGreaterThanOrEqual(0.9);
    expect(alphas[0]).toBeGreaterThanOrEqual(0.4);
    expect(plain.replace(guard, "")).not.toContain("--lx-sink");
    // Only its opacity moves: it has no transition, no will-change and no filter.
    expect(sink).not.toMatch(/transition|will-change|filter|backdrop|mix-blend/);
  });

  it("keeps the buttons links the whole time: nothing in it takes away pointer events, visibility or display, or moves anything in the layout", () => {
    const copyRule = /\.marketing-hero__copy \{([^}]*)\}/.exec(guard)![1];
    expect(copyRule).not.toMatch(/pointer-events|visibility|display|position|margin|padding|height/);
    expect(guard.match(/pointer-events/g)).toHaveLength(1); // the sink layer's own, which has to let clicks through to the card
    expect(guard).not.toMatch(/visibility|display:|inert|tabindex|aria-/);
    // The headline, the lede and the buttons stay real, readable markup: the copy is in the DOM as ever, hidden from nothing.
    expect(landingPage).not.toMatch(/aria-hidden[^>]*marketing-hero__copy|marketing-hero__copy[^>]*aria-hidden|inert/);
  });

  it("runs no scroll listener: the browser ties it to the scroll position itself", () => {
    for (const source of heroFiles) {
      expect(source).not.toMatch(/addEventListener\(\s*["'](?:scroll|wheel|touchmove|resize)/);
      expect(source).not.toMatch(/\bonscroll\b|onScroll|scrollY|pageYOffset|useScroll/);
    }
    // The tone's observer and the water's are the only scroll-related code, and both are IntersectionObservers.
    expect(read("./MarketingHeaderTone.tsx")).toContain("new IntersectionObserver(");
  });
});

describe("the header's tone still follows the dark card, not the horizon", () => {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const tone = read("./MarketingHeaderTone.tsx");
  const rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.[\]()*+?^$|>]/g, "\\$&")} \\{([^}]*)\\}`).exec(plain)?.[1];
  const decl = (text: string | undefined, property: string) => new RegExp(`(?:^|[;\\s])${property}: ([^;]+);`).exec(text ?? "")?.[1];

  it("watches the card: the one element with data-header-overlay is the dark card, and the horizon (the section's next child, after the card) is outside it", () => {
    expect(tone).toContain('"[data-header-overlay]"');
    expect(landingPage.match(/<[A-Za-z]+ [^>]*data-header-overlay/g)).toEqual(['<div className="marketing-hero__card" data-header-overlay']);
    const heroStart = landingPage.indexOf('<section className="marketing-hero"');
    const heroEnd = landingPage.indexOf("</section>", heroStart);
    const hero = landingPage.slice(heroStart, heroEnd);
    // The section is not what is watched, and the horizon is the section's own child after the card, so it is not inside the card and not marked.
    expect(hero.startsWith('<section className="marketing-hero" aria-labelledby="hero-heading">')).toBe(true);
    expect(hero).toMatch(/<\/div>\s*<div className="marketing-horizon" aria-hidden="true">/);
    expect(hero.match(/data-header-overlay/g)).toHaveLength(1);
    expect(hero.slice(hero.indexOf('<div className="marketing-horizon"'))).not.toContain("data-header-overlay");
    // The straight band, a pseudo-element of the section, is gone.
    expect(plain).not.toMatch(/section\.marketing-hero::(?:after|before)/);
    expect(plain).not.toMatch(/\.marketing-hero__card::after \{[^}]*(?:--lx-band|horizon)/);
    // The rule is unchanged: the window's top moved down by the header's own height, so it is solid once the card's bottom reaches the header's.
    expect(tone).toContain("rootMargin: `-${headerHeight}px 0px 0px 0px`");
  });

  it("flips to solid when the card's bottom edge reaches the header's bottom edge, and the horizon is never under the clear header's ink", () => {
    const HEADER = 65;
    const SCREEN = 900;
    // The card is pulled up to the top and is one screen tall, so its bottom edge is at SCREEN - scroll. The observer stops seeing it when that is HEADER.
    const flips = SCREEN - HEADER;
    expect(flips).toBe(835);
    // The horizon starts one pixel above the card's bottom edge (margin-top: -1px), so while the header is clear (the card's bottom edge at or
    // below the header's own) its top edge is at HEADER - 1 or lower: under the header it can only be the header's last row, which has no ink.
    // The lowest ink of the clear header is the call to action, 36px tall in the 64px row (14 to 50px down).
    const horizonTopWhileClear = HEADER - 1;
    const lowestInk = (64 - 36) / 2 + 36;
    expect(lowestInk).toBe(50);
    expect(horizonTopWhileClear).toBeGreaterThan(lowestInk);
    expect(decl(rule(".marketing-horizon"), "margin-top")).toBe("-1px");
    expect(decl(rule(".marketing-header__row"), "min-height")).toBe("calc(var(--m-header-h) - 1px)");
    expect(decl(rule(".marketing-cta--header"), "height")).toBe("36px");
    // That row is the horizon's top row, which is the card's own black whatever the dome does (the dome's rim is under the top edge in every
    // state it has: see "the horizon under the hero"), so even the one row is black. White ink is only ever on the card: before the flip the
    // header covers the card (black at its bottom, #050505), and after it the header is the solid tone (dark ink on a 98% paper fill). In
    // between the fill fades in over 280ms.
    const whiteOver = (under: number) => {
      const eff = 0.8 * 255 + 0.2 * under;
      const lin = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
      return (lin(eff) + 0.05) / (lin(under) + 0.05);
    };
    expect(whiteOver(5)).toBeGreaterThanOrEqual(12);
    // The worst case after the flip is the darkest the horizon is, its black top, under the 0.98 fill: the header is a paper bar, 248.
    expect(Math.round(0.98 * 253 + 0.02 * 5)).toBe(248);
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
    // The dark card it floats on is marked for it, and nothing else is: not the section, which goes on past the card into the horizon.
    expect(landingPage).toContain('<div className="marketing-hero__card" data-header-overlay>');
    expect(landingPage).toContain('<section className="marketing-hero" aria-labelledby="hero-heading">');
    expect(landingPage.match(/<[A-Za-z]+ [^>]*data-header-overlay/g)).toEqual(['<div className="marketing-hero__card" data-header-overlay']);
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
    // The mark is as full as the word: both #ffffff, no alpha (it was 0.78 white), so the logo is one white.
    expect(scripting).toMatch(new RegExp(`${escape(TONE)} \\.hypher-lockup \\{\\s*--lockup-mark: #ffffff;\\s*--lockup-word: #ffffff;\\s*\\}`));
    expect(scripting).not.toMatch(/--lockup-mark: rgba/);
    // And solid, over the light page, and the footer, are the file's own inks, not touched: a #3C3C3C mark and a black word.
    expect(plain.match(/--lockup-mark: /g)).toHaveLength(2);
    expect(plain.match(/--lockup-word: /g)).toHaveLength(2);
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
    // a grey the muted links do not read on. With scripting the fill is the solid tone's own, over the light page, and nearly opaque (below).
    const opaque = decl(rule(".marketing-header[data-overlay]::before"), "background")!;
    expect(opaque).toBe("#fdfcfc");
    const muted = /--m-muted: (#[0-9a-f]{6});/.exec(plain.slice(plain.indexOf("body:has(.marketing-root)")))![1];
    expect(contrast(muted, opaque)).toBeGreaterThanOrEqual(4.5);
    expect(scripting).toMatch(/\.marketing-header\[data-overlay\]::before \{\s*background: rgba\(253, 252, 252, 0\.98\);\s*\}/);
    // The same fill at 78% (the other pages' header), over the dark water or the dark top of the horizon, is what the muted links could not be read on.
    const over = (alpha: number, under = 10) => Math.round(alpha * 253 + (1 - alpha) * under);
    const hex = (n: number) => `#${n.toString(16).padStart(2, "0").repeat(3)}`;
    expect(contrast("#777169", hex(over(0.78)))).toBeLessThan(3);
    expect(contrast("#777169", hex(over(0.78, 5)))).toBeLessThan(3);
    // At 98% it passes AA over the horizon's black (#050505) and over the card's (#0a0a0a): the header turns solid the moment the dark card has
    // passed under it, and the horizon under the card is still dark at its top for the first hundred pixels or so of scroll after that.
    expect(contrast("#777169", hex(over(0.98, 5)))).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#777169", hex(over(0.98, 10)))).toBeGreaterThanOrEqual(4.5);
    // The layer is the landing header's only: the base rule, and so the pricing page's header, keeps its 78%.
    expect(decl(rule(".marketing-header::before"), "background")).toBe("rgba(253, 252, 252, 0.78)");
  });

  it("fades by one compositor-only layer: the ::before's opacity, over 280ms on one curve, and no blur or fill is ever transitioned", () => {
    expect(decl(rule(".marketing-header"), "--tone-ms")).toBe("280ms");
    expect(decl(rule(".marketing-header"), "--tone-ease")).toBe("cubic-bezier(0.2, 0.7, 0.2, 1)");
    expect(rule(`${READY}::before`)).toBe("\n  transition: opacity var(--tone-ms) var(--tone-ease);\n");
    expect(decl(rule(".marketing-header[data-overlay]::before"), "will-change")).toBe("opacity");
    // The rest of the tone change is colour: the lockup's two inks (their fill), the links, and the button's fill and text.
    // The word's stroke is in its ink too, so it is transitioned with its fill, on the same curve; the mark, which is not stroked, fades its fill alone.
    expect(rule(`${READY} .hypher-lockup__mark`)).toBe("\n  transition: fill var(--tone-ms) var(--tone-ease);\n");
    expect(rule(`${READY} .hypher-lockup__word`)).toBe("\n  transition: fill var(--tone-ms) var(--tone-ease), stroke var(--tone-ms) var(--tone-ease);\n");
    expect(rule(`${READY} .marketing-nav-link`)).toBe("\n  transition: color var(--tone-ms) var(--tone-ease);\n");
    expect(rule(`${READY} .marketing-cta--header`)).toMatch(/transition: background-color var\(--tone-ms\) var\(--tone-ease\), color var\(--tone-ms\) var\(--tone-ease\), transform 120ms ease;/);
    // Not the header's own box, and never the blur or the fill (those would repaint the backdrop every frame).
    const tones = css.slice(css.indexOf(`${READY}::before`), css.indexOf("/* With reduced motion"));
    expect(tones.match(/transition:/g)).toHaveLength(5);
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

  it("keeps the lockup's mark breathing in both tones, softly: from 1 to 0.9 and back in the same 5.2s, never under 0.9", () => {
    expect(css).toMatch(/\.marketing-header \.hypher-lockup__mark \{\s*animation: hypher-lockup-breathe 5\.2s ease-in-out infinite;\s*\}/);
    // The keyframes: 1 at both ends, 0.9 in the middle, and nothing else.
    const keyframes = /@keyframes hypher-lockup-breathe \{([\s\S]*?)\n\}/.exec(plain)![1];
    expect([...keyframes.matchAll(/opacity: ([\d.]+);/g)].map((m) => Number(m[1]))).toEqual([1, 0.9]);
    expect(keyframes).toMatch(/0%,\s*100% \{\s*opacity: 1;\s*\}\s*50% \{\s*opacity: 0.9;\s*\}/);
    // The standalone mark's own breathing (the mark alone, 1 to 0.78) is not the lockup's, and is as it was.
    expect(plain).toMatch(/@keyframes hypher-mark-breathe \{\s*0%,\s*100% \{\s*opacity: 1;\s*\}\s*50% \{\s*opacity: 0.78;\s*\}\s*\}/);
    expect(plain).toMatch(/\.marketing-header \.hypher-signal-mark--marketing \{\s*animation: hypher-mark-breathe 5\.2s ease-in-out infinite;\s*\}/);
    // The word does not breathe, and no tone rule touches the animation, and reduced motion still stops it.
    expect(plain).not.toMatch(/\.hypher-lockup__word[^{]*\{[^}]*animation/);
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
  it("outline the quiet button on the dark cards at 3 to 1 or better (WCAG 1.4.11), and brighter still on hover", () => {
    // The lightest ground each one was measured on: the hero's water, and the closing panel over its photo.
    for (const [card, ground] of [["hero__card", "#0a0a0a"], ["cta-panel", "#1e1f21"]]) {
      const alpha = (state: string) => Number(new RegExp(`\\.marketing-${card} \\.marketing-cta--ghost${state} \\{\\s*border-color: rgba\\(237, 237, 237, ([\\d.]+)\\)`).exec(css)![1]);
      expect(contrast(over("#ededed", alpha(""), ground), ground), card).toBeGreaterThanOrEqual(3);
      expect(alpha(":hover"), card).toBeGreaterThan(alpha(""));
    }
  });

  it("are crisp, not pills: every marketing call to action has a 6px corner", () => {
    expect(css).toMatch(/\.marketing-cta \{[^}]*border-radius: 6px;/);
    // No later rule rounds them back into pills.
    expect(css).not.toMatch(/\.marketing-cta[^{]*\{[^}]*border-radius: 9{3,4}px;/);
  });
});

describe("the split hero's simple Hypher handoff preview: zero-mono sans, GitHub Connect repo, silky crossfade, and no bottom logo dock", () => {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const source = read("./HeroNotePreview.tsx");
  const html = renderToStaticMarkup(createElement(HeroNotePreview));
  const decoded = html.replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
  const note = compileDemoNote(PASTED_LINE);

  it("stays simple and scannable with Hypher mark, GitHub Connect repo pill, zero monospace, and no bottom logo dock", () => {
    expect(HERO_NOTE_PREVIEW.repo).toBe("acme/checkout");
    expect(HERO_NOTE_PREVIEW.subtitle).toBe("One shared note");
    expect(HERO_NOTE_PREVIEW.connectLabel).toBe("Connect repo");
    expect(html).toContain(HYPHER_MARK_PATH);
    expect(html).toContain('class="hero-ui__github"');
    expect(html).not.toContain("hero-ui__dock");
    for (const expected of [
      "acme/checkout",
      "One shared note",
      "Connect repo",
      "Switching agents",
      "Claude Code",
      "Codex CLI",
      "Pilot",
      note.decision.now,
      "Approved",
      `Rule: ${note.constraints[0]}`,
      "Next step",
      note.next,
      "Codex CLI picks up right here — no recap.",
      "Sample preview · Your code stays on your machine.",
    ]) {
      expect(decoded).toContain(expected);
    }
    // Zero monospace and zero uppercase eyebrow clutter inside the hero preview card.
    const heroUiStart = plain.indexOf(".hero-ui {");
    const heroUiEnd = plain.indexOf(".marketing-lx {");
    expect(heroUiStart).toBeGreaterThan(-1);
    expect(heroUiEnd).toBeGreaterThan(heroUiStart);
    const heroUiCss = plain.slice(heroUiStart, heroUiEnd);
    expect(heroUiCss).not.toContain("--font-mono");
    expect(heroUiCss).not.toMatch(/text-transform:\s*uppercase/);
    // Never claims automatic Baton checkpoints, code sync, or mislabels Codex CLI as ChatGPT.
    expect(decoded.toLowerCase()).not.toMatch(/pull the plug|automatic checkpoint|syncs? (?:your )?code/);
    expect(decoded).not.toContain("ChatGPT");
  });

  it("rotates only across supported doors (Claude Code, Codex CLI, Cursor) in non-repeating pairs, never advertises untested tools as picking up without a recap, and pauses under reduced motion or hidden tabs", () => {
    const supportedDoors = new Set(["Claude Code", "Codex CLI", "Cursor"]);
    const rotatingMarks = new Set(HERO_AGENT_PAIRS.flatMap((pair) => [pair.from.mark, pair.to.mark]));
    expect(rotatingMarks).toEqual(supportedDoors);
    expect(HERO_AGENT_PAIRS[0]).toEqual({
      from: { mark: "Claude Code", label: "Claude Code" },
      to: { mark: "Codex CLI", label: "Codex CLI" },
      via: "Pilot",
      pickup: "Codex CLI picks up right here — no recap.",
    });
    for (let i = 0; i < HERO_AGENT_PAIRS.length; i++) {
      const pair = HERO_AGENT_PAIRS[i];
      const next = HERO_AGENT_PAIRS[(i + 1) % HERO_AGENT_PAIRS.length];
      expect(AGENT_MARK_NAMES).toContain(pair.from.mark);
      expect(AGENT_MARK_NAMES).toContain(pair.to.mark);
      expect(supportedDoors.has(pair.from.mark)).toBe(true);
      expect(supportedDoors.has(pair.to.mark)).toBe(true);
      expect(pair.from.label).not.toBe(pair.to.label);
      expect(pair.from.label).not.toBe("ChatGPT");
      expect(pair.to.label).not.toBe("ChatGPT");
      // Non-repeating transitions prevent the staggered left-to-right wave from ever showing the same agent on both sides.
      expect(next.from.mark).not.toBe(pair.to.mark);
    }
    expect(source).toContain("(prefers-reduced-motion: reduce)");
    expect(source).toContain('document.visibilityState === "hidden"');
  });

  it("hides the decorative UI window from assistive tech and provides one static description instead", () => {
    expect(decoded).toContain(`<p class="sr-only">${heroIllustrationDescription()}</p>`);
    expect(html).toMatch(/<div class="hero-ui marketing-intro"[^>]*aria-hidden="true">/);
  });

  it("reserves warm orange strictly for the boxless Approved label with no status dots, and uses simultaneous enter+exit crossfade keyframes", () => {
    expect(html).not.toContain("hero-ui__approved-dot");
    expect(html).not.toContain("hero-ui__repo-dot");
    expect(html.match(/class="hero-ui__pin"/g)).toHaveLength(1);
    expect(html).toContain('<span class="hero-ui__pin">Approved</span>');
    expect(plain).toMatch(/\.hero-ui__pin \{[^}]*color: #f3a16e;/);
    expect(plain).not.toMatch(/\.hero-ui__pin \{[^}]*(border:|background:)/);
    expect(plain).not.toMatch(/\.hero-ui__via \{[^}]*(border:|background:)/);
    expect(plain).toContain("@keyframes hero-slot-in");
    expect(plain).toContain("@keyframes hero-slot-out");
    expect(plain).toContain("@keyframes hero-bridge-glide");
    expect(plain).toMatch(/\.hero-ui__slot--from \{[^}]*--hero-delay: 0ms;/);
    expect(plain).toMatch(/\.hero-ui__slot--to \{[^}]*--hero-delay: 820ms;/);
    expect(plain).toMatch(/\.hero-ui__slot--pickup \{[^}]*--hero-delay: 1220ms;/);
  });

  it("splits into two columns at 960px (480px right track) and keeps readable AA contrast on its warm obsidian shell", () => {
    expect(plain).toMatch(/\.marketing-hero__grid \{\s*display: grid;\s*grid-template-columns: minmax\(0, 1fr\);/);
    expect(plain).toMatch(/@media \(min-width: 960px\) \{[\s\S]*?\.marketing-hero__grid \{\s*grid-template-columns: minmax\(0, 1\.02fr\) minmax\(0, 480px\);/);
    expect(plain).toMatch(/\.hero-ui \{[^}]*border-radius: 20px;/);
    expect(plain).not.toMatch(/\.hero-ui__shell \{[^}]*border:/);
    const base = "#141312";
    expect(contrast("#ededed", base)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(over("#ededed", 0.6, base), base)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(over("#ededed", 0.64, base), base)).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#f3a16e", base)).toBeGreaterThanOrEqual(4.5);
  });
});




