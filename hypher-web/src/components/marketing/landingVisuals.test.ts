import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AGENT_MARK_NAMES } from "./agentLogos";
import { LANDING_FAQ, LANDING_LOOP, LANDING_TRUST, LANDING_WORKS } from "./landingCopy";
import { LandingPage } from "./LandingPage";
import { NoteSteps } from "./LandingVisuals";
import { MarketingFooter, MarketingHeader } from "./MarketingChrome";
import { compileDemoNote, DEMO_TREE } from "./marketingHeroDemo";
import { buildSampleNote, ILLUSTRATION_NOTE, PASTED_LINE, SAMPLE_NOTE } from "./marketingVisuals";

const read = (file: string) => readFileSync(path.resolve(__dirname, file), "utf8");
const css = read("../../app/globals.css");
const landingPage = read("./LandingPage.tsx");

/** The page as the server sends it, which is also the page with no script. */
const html = renderToStaticMarkup(createElement(LandingPage));
const stepsHtml = renderToStaticMarkup(createElement(NoteSteps));
/** What the steps say without their pictures, which are hidden from assistive tech. */
const stepsText = stepsHtml.replace(/<div class="marketing-step__tile" aria-hidden="true">[\s\S]*?(?=<h3>)/g, "");
/** A section of the page, from its id to the next section. */
const sectionHtml = (id: string) => html.slice(html.indexOf(`id="${id}"`)).split("</section>")[0];

describe("the sample note and its three steps", () => {
  it("is the hero demo's sample project: one story down the page", () => {
    const note = compileDemoNote(PASTED_LINE);
    expect(PASTED_LINE).toBe("Don’t widen OAuth.");
    expect(SAMPLE_NOTE.repository).toBe(DEMO_TREE.repository);
    expect(SAMPLE_NOTE.lines.constraint).toEqual({ text: PASTED_LINE });
    expect(SAMPLE_NOTE.lines.decision).toMatchObject({ text: note.decision.now, replaces: note.decision.replaces });
    expect(SAMPLE_NOTE.lines.next).toEqual({ text: note.next });
  });

  it("follows whatever line is captured", () => {
    expect(buildSampleNote("Pulse stays three panels.").lines.constraint.text).toBe("Pulse stays three panels.");
  });

  it("says it is sample data and not a recording, under the pictures and to everyone", () => {
    expect(ILLUSTRATION_NOTE).toMatch(/sample data/i);
    expect(ILLUSTRATION_NOTE).toMatch(/not a recording/i);
    expect(stepsText).toContain(ILLUSTRATION_NOTE);
  });

  it("claims no metric, percentage, benchmark or recording", () => {
    const text = JSON.stringify(SAMPLE_NOTE);
    expect(text).not.toMatch(/%|percent|benchmark|faster|\bx\b|per (day|week|month)|users?\b|teams?\b/i);
    expect(text).not.toMatch(/recorded (run|session)|verified by|passed|passing/i);
    expect(text).not.toMatch(/\d/);
  });

  it("shows what the page says a note holds: the decision, what it replaces, why, and what comes next", () => {
    expect(LANDING_LOOP.lede).toMatch(/decided, why, and what comes next/);
    const { text, replaces, why } = SAMPLE_NOTE.lines.decision;
    expect(why).toBeTruthy();
    expect(stepsHtml).toContain(`<del>${replaces}</del><ins>${text}</ins><p class="mock__why">${why}</p>`);
    expect(stepsHtml).toContain(`<dd>${SAMPLE_NOTE.lines.next.text}</dd>`);
    expect(stepsHtml.match(/<li/g)).toHaveLength(3);
  });

  it("has a decorative picture for each step, and says the step in words under it", () => {
    expect(stepsHtml.match(/class="marketing-step__tile" aria-hidden="true"/g)).toHaveLength(3);
    expect(stepsText).not.toContain("aria-hidden");
    for (const beat of LANDING_LOOP.beats) {
      expect(stepsText).toContain(`<h3>${beat.title}</h3>`);
      expect(stepsText.replace(/<[^>]+>/g, "")).toContain(beat.body);
    }
  });

  it("sets every command apart, whole, so none breaks at its hyphen", () => {
    const text = html.replace(/<code class="marketing-command">[/$]hypher-(save|resume)<\/code>/g, "").replace(/[\s\S]*id="the-loop"/, "");
    expect(text).not.toMatch(/hypher-(save|resume)/);
    expect(css).toMatch(/\.marketing-command \{[^}]*white-space: nowrap;/);
  });
});

describe("the page's outline", () => {
  it("is one heading for each section, in order, and three or four under each list", () => {
    const outline = [...html.matchAll(/<h([1-6])[^>]*>/g)].map((m) => m[1]).join("");
    expect(outline).toBe("1" + "2333" + "233" + "23333" + "2" + "2");
  });

  it("sets a heading in two tones and keeps it one sentence", () => {
    for (const { heading, soft } of [LANDING_LOOP, LANDING_TRUST, LANDING_WORKS, LANDING_FAQ]) {
      expect(heading.split(soft), heading).toHaveLength(2);
      expect([...html.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""))).toContain(heading);
    }
  });

  it("answers each question in a native disclosure, so it opens from the keyboard and with no script", () => {
    const faq = sectionHtml("faq");
    for (const { q, a } of LANDING_FAQ.items) expect(faq).toMatch(new RegExp(`<details[^>]*><summary>${q.replace("?", "\\?")}</summary><p[^>]*>${a.replace(/[.?]/g, "\\$&")}</p></details>`));
  });

  it("keeps the anchors the header links to, in the header's order", () => {
    const linked = [...read("./MarketingChrome.tsx").matchAll(/href="\/#([\w-]+)"/g)].map((m) => m[1]);
    const sections = [...landingPage.matchAll(/<section id="([\w-]+)"/g)].map((m) => m[1]);
    expect(linked).toEqual(sections.filter((id) => linked.includes(id)));
    expect(linked).toEqual(["the-loop", "trust", "works-today"]);
  });

  it("has both trust lists as lists, whole, each under its own heading", () => {
    const trust = sectionHtml("trust");
    for (const { title, items } of [LANDING_TRUST.stays, LANDING_TRUST.leaves]) {
      const list = trust.slice(trust.indexOf(`<h3>${title}</h3>`)).split("</ul>")[0];
      expect([...list.matchAll(/<li[^>]*>([^<]+)<\/li>/g)].map((m) => m[1])).toEqual([...items]);
    }
  });

  it("ends in the hero's black, with a way to Pricing for a phone, whose header has none", () => {
    expect(css).toMatch(/\.marketing-end \{[^}]*background: #050505;/);
    expect(css).toMatch(/\.marketing-footer--dark \{[^}]*background: #050505;/);
    const footer = html.slice(html.indexOf("<footer"));
    expect(footer).toContain("marketing-footer--dark");
    expect(footer).toContain('href="/pricing"');
    // Every other page keeps the light one.
    expect(renderToStaticMarkup(createElement(MarketingFooter))).not.toContain("marketing-footer--dark");
  });
});

describe("motion rules", () => {
  const start = css.indexOf("/* Motion (only when the visitor allows it) */");
  const end = css.indexOf("@keyframes marketing-strike");

  it("hide anything before its reveal only when scripting is on and motion is allowed", () => {
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const block = css.slice(start, end);
    expect(block).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{/);
    const scripted = block.slice(block.indexOf("@media (scripting: enabled)"));
    expect(scripted).toContain(":not(.is-revealed)");
    // Nowhere else is anything held back until it is revealed.
    expect((css.slice(0, start) + css.slice(end)).replace(/\/\*[\s\S]*?\*\//g, "")).not.toContain(".is-revealed");
    expect(block.slice(0, block.indexOf("@media (scripting: enabled)"))).not.toContain(".is-revealed");
  });

  it("only move opacity and transform", () => {
    for (const name of ["marketing-strike", "marketing-rise"]) {
      const body = new RegExp(`@keyframes ${name} \\{\\n([\\s\\S]*?)\\n\\}`).exec(css)![1];
      for (const m of body.matchAll(/^\s+([a-z-]+):/gm)) expect(["opacity", "transform"], name).toContain(m[1]);
    }
  });

  it("strike the old decision out, and only then bring in the new one", () => {
    const delay = (selector: string) => Number(new RegExp(`${selector.replace(/[.():*]/g, "\\$&")} \\{\\s*animation: [^;]*?\\) (\\d+)ms both;`).exec(css)?.[1]);
    const struck = delay(".marketing-step.is-revealed .mock__changed del::after");
    expect(struck).toBeGreaterThan(0);
    expect(delay(".marketing-step.is-revealed :is(.mock__changed ins, .mock__why)")).toBeGreaterThan(struck);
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

describe("the pricing and pilot pages' eyebrows", () => {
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
    // The landing page has none: its headings say what each section is.
    expect(landingPage).not.toContain("eyebrow");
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

describe("the component files", () => {
  it("have no two names that differ only by case: a Mac cannot tell HeroMark from heroMark, and bundlers warn about it", () => {
    const names = new Set(readdirSync(__dirname).map((file) => path.parse(file).name));
    const folded = [...names].map((name) => name.toLowerCase());
    expect(folded.filter((name, i) => folded.indexOf(name) !== i)).toEqual([]);
  });
});

describe("agent marks", () => {
  it("has a mark for every agent in the list, hidden from assistive tech, with the name as text beside it", () => {
    for (const item of LANDING_WORKS.items) expect(AGENT_MARK_NAMES).toContain(item.name);
    const works = landingPage.slice(landingPage.indexOf('<section id="works-today"'));
    expect(works).toContain("<AgentMark name={item.name}");
    expect(sectionHtml("works-today").match(/<h3><svg[^>]*aria-hidden="true"/g)).toHaveLength(LANDING_WORKS.items.length);
    expect(read("./agentLogos.tsx")).toContain('aria-hidden="true"');
    // In the page's ink: another company's colour beside ours would be a second accent.
    expect(read("./agentLogos.tsx")).toContain('fill="currentColor"');
    expect(read("./agentLogos.tsx")).not.toMatch(/#[0-9a-f]{6}\b/i);
  });

  it("has a mark for no agent the page does not list, and our own connector for any other agent", () => {
    const logos = read("./agentLogos.tsx");
    // A logo on the page reads as a claim: these are the agents it makes one about.
    expect([...AGENT_MARK_NAMES].sort()).toEqual(LANDING_WORKS.items.map((item) => item.name).sort());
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

});

// ── The page's colours ─────────────────────────────────────────────────────────────────────────
// One accent, the brand's green, for what is current or changed. Plain status and labels are neutral, and the orange and the periwinkle
// blue the page used to have are gone.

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

describe("the page's colours: one green accent, neutral labels, no orange and no blue", () => {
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

  it("has the brand's green as its one accent, and no orange or blue one", () => {
    expect(marketingStart).toBeGreaterThan(0);
    expect(marketingEnd).toBeGreaterThan(marketingStart);
    expect(mToken("m-accent")).toBe("#7cc43c");
    expect(marketingCode).not.toMatch(/#f7823f|#b34809|247, 130, 63/i);
    expect(mToken("m-accent-deep")).toBeUndefined();
    expect(marketingCss).not.toMatch(/--m-accent-deep|--vc-accent|--t-indigo/);
    for (const name of ["m-accent", "m-accent-ink", "m-accent-soft", "m-chip-fill", "m-chip-ink"]) expect(mToken(name), name).toBeTruthy();
    // The shared accent, as the marketing pages' own components see it, is the text-safe ink: it never fills with the green.
    expect(mToken("accent")).toBe(mToken("m-accent-ink"));
    // The app's own tokens are not here: they are in their own rules, which this change did not touch.
    expect(css.slice(0, tokenStart)).not.toMatch(/--m-accent/);
  });

  it("has a dark green ink for text that passes AA (4.5 to 1) on white, on the page and on the soft green it sits on", () => {
    const ink = mToken("m-accent-ink")!;
    const accent = mToken("m-accent")!;
    const soft = /rgba\(124, 196, 60, ([\d.]+)\)/.exec(mToken("m-accent-soft")!)!;
    expect(ink).toMatch(/^#[0-9a-f]{6}$/);
    expect(ink).toBe("#3a6018");
    // The green is not for small text on a light field: that is what the ink is for.
    expect(contrast(accent, "#ffffff")).toBeLessThan(3);
    expect(contrast(accent, "#fdfcfc")).toBeLessThan(3);
    // The ink is the same hue, darker.
    const [accentHue] = hsl(...rgbOf(accent));
    const [inkHue, , inkLight] = hsl(...rgbOf(ink));
    expect(Math.abs(inkHue - accentHue)).toBeLessThan(3);
    expect(inkLight).toBeLessThan(hsl(...rgbOf(accent))[2]);
    expect(contrast(ink, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ink, "#fdfcfc")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ink, "#ffffff")).toBeCloseTo(7.33, 1);
    expect(contrast(ink, "#fdfcfc")).toBeCloseTo(7.15, 1);
    // On a chip: the soft green over white (a mock-up card) and over the page.
    for (const base of ["#ffffff", "#fdfcfc"]) expect(contrast(ink, over(accent, Number(soft[1]), base)), base).toBeGreaterThanOrEqual(4.5);
    // On the dark stage and the dark card the green itself is fine: it passes there.
    expect(contrast(accent, "#0b0c0e")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(accent, "#0a0a0a")).toBeGreaterThanOrEqual(4.5);
    // The text colours the page sets are the ink, never the green.
    expect(marketingCode).not.toMatch(/(?<![\w-])(color|fill|stroke): var\(--m-accent\)/);
    expect(marketingCode).not.toMatch(/(?<![\w-])color: #7cc43c/i);
    // Its focus ring (3 to 1 is all it needs, and the green is 2.1) is the ink too.
    expect(lastRule(".marketing-cta:focus-visible,\n.marketing-nav-link:focus-visible")).toMatch(/outline: 2px solid var\(--m-accent-ink\);/);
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

  it("shows how sure we are of each agent in words, with a dot that fills up as we get surer and no colour of its own", () => {
    const works = sectionHtml("works-today");
    for (const { name, status } of LANDING_WORKS.items) {
      const row = works.slice(works.indexOf(`${name}</h3>`)).split("</li>")[0];
      expect(row, name).toContain(`data-status="${status}">${status}</span>`);
    }
    const dot = (status: string) => lastRule(`.marketing-works__status[data-status="${status}"]::before`);
    expect(dot("Supported")).toMatch(/background: currentColor;/);
    expect(dot("Pilot")).toMatch(/linear-gradient\(90deg, currentColor 50%, transparent 50%\)/);
    // Not tested is the empty ring, which is the default: a status nobody styled never looks surer than it is.
    expect(dot("Not tested")).toBeUndefined();
    expect(lastRule(".marketing-works__status::before")).toMatch(/border: 1\.5px solid currentColor;/);
    expect(lastRule(".marketing-works__status::before")).not.toMatch(/background/);
  });

  it("sets green only on the line that changed", () => {
    expect(lastRule(".mock__changed::after")).toMatch(/background: var\(--m-accent\);/);
    // And nowhere else: every rule in the marketing CSS that has any of the green in it.
    const withGreen = [...marketingCode.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => /--m-accent|--accent|#7cc43c|124, 196, 60/i.test(m[2]))
      .map((m) => m[1].trim().replace(/\s+/g, " "));
    expect(withGreen.sort()).toEqual(
      [
        ".marketing-cta:focus-visible, .marketing-nav-link:focus-visible",
        ".mock__changed::after",
        "body:has(.marketing-root)", // the page's tokens
      ].sort(),
    );
    // The green itself is only ever a fill, the bar's.
    expect(marketingCode.match(/var\(--m-accent\)/g)).toHaveLength(1);
  });

  it("has a grey for its smaller text that passes AA on the page and on the note", () => {
    const soft = /--m-soft: (#[0-9a-f]{6});/.exec(marketingCode)![1];
    for (const ground of ["#fdfcfc", "#ffffff"]) expect(contrast(soft, ground), ground).toBeGreaterThanOrEqual(4.5);
    // The quieter half of a heading is large text: 3 to 1 is what it needs.
    expect(contrast(/color: (#[0-9a-f]{6});/.exec(lastRule(".marketing-lead__soft")!)![1], "#fdfcfc")).toBeGreaterThanOrEqual(3);
    // The end's and the footer's, 72% of #ededed on their black.
    for (const selector of [".marketing-end__side > p", ".marketing-footer--dark .marketing-nav-link"]) {
      expect(rules(selector)[0], selector).toMatch(/color: rgba\(237, 237, 237, 0\.72\);/);
    }
    expect(contrast(over("#ededed", 0.72, "#050505"), "#050505")).toBeGreaterThanOrEqual(4.5);
  });

  it("puts what never leaves on the black card in plain white: neither list is set back", () => {
    const machine = rules(".marketing-edge__side:first-child")[0];
    expect(machine).toMatch(/background: #050505;/);
    expect(machine).toMatch(/color: #fff;/);
    expect(sectionHtml("trust").split("marketing-edge__side")[1]).toContain(`<h3>${LANDING_TRUST.stays.title}</h3>`);
    // No other rule in the section colours or fades its text.
    const edge = [...marketingCode.matchAll(/([^{}]*\.marketing-edge[^{}]*)\{([^{}]*)\}/g)].map((m) => m[2]).join("");
    expect(edge.match(/(?:^|\s)color:/g)).toHaveLength(1);
    expect(edge).not.toMatch(/opacity:/);
  });

  it("has no blue: none of the old accents, in any spelling, in the marketing CSS or in the marketing components", () => {
    const retired = /#5d79df|#4056ce|#3447b8|#c4cdff|#f4f6ff|\b93, 121, 223\b|\b64, 86, 206\b|\b52, 71, 184\b|--m-accent-deep|--vc-accent|--t-indigo/i;
    expect(marketingCss).not.toMatch(retired);
    // The app's own tokens keep what they are (the app's UI is not this page's): that is the only place the old values may still be.
    const sources = readdirSyncMarketing().filter((file) => !/\.test\.ts$/.test(file));
    expect(sources.length).toBeGreaterThan(10);
    for (const file of sources) expect(read(`./${file}`), file).not.toMatch(retired);
    // And no other blue by another name: no colour in the marketing CSS or components with a blue hue and the saturation of an accent.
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
    for (const file of sources) {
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

/** The smoothstep every eased gradient on the hero is cut from: 0 at 0, 1 at 1, and no slope at either end. */
const smoothstep = (t: number) => t * t * (3 - 2 * t);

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
  const horizonHeight = (screen: number) => Math.min(180, Math.max(96, 0.14 * screen));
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

  it("is as tall as clamp(96px, 14svh, 180px), clips the dome (which is wider than the window), and tucks one pixel under the card's bottom edge", () => {
    expect(decl(section, "--lx-band-h")).toBe("clamp(96px, 14svh, 180px)");
    expect(decl(horizon, "position")).toBe("relative");
    expect(decl(horizon, "overflow")).toBe("hidden");
    expect(decl(horizon, "height")).toBe("var(--lx-band-h)");
    // One pixel under the card's last row, which is the same black: a fractional height leaves no light hairline.
    expect(decl(horizon, "margin-top")).toBe("-1px");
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

  it("meets the next section with no seam: the bottom row is the page's own --m-bg across the whole width in every state of the dome, and the top row is the card's black", () => {
    // The token is the page's: the body is painted with it, the marketing root adds no fill of its own, and the header's fallback is the same.
    expect(plain).toMatch(/body:has\(\.marketing-root\) \{[^}]*background: var\(--m-bg\);/);
    expect(decl(rule(".marketing-root"), "background")).toBe("transparent");
    expect(decl(rule(".marketing-header[data-overlay]::before"), "background")).toBe(pageBg);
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
    // At 1440 by 900 (the horizon is 126px) the middle of the arch is lit to half at about half of the horizon's height, and the sides are dark at the window's edge:
    // a curved front, higher in the middle by more than a third of the horizon.
    const [W, H] = [1440, 126];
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
    // Start: a narrow arch, already most of its height, so there is no dead black under the buttons at the top of the page. End: wide, and as
    // tall as it gets short of the horizon's top. In between: it grows faster up than out, so the U deepens.
    const [a, b, c, d] = frames;
    expect(a.sx).toBeLessThan(0.7);
    expect(a.sy).toBeLessThan(d.sy);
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

  it("makes the curve in the numbers: at 1440 by 900 the front is a good third of the way up the horizon at once, then half to two thirds, in the middle, and the window's edge is dark until the end", () => {
    const [W, H] = [1440, 126];
    const centres = frames.map((f) => frontAt(f, 0.67, 0, W, H)!);
    const edges = frames.map((f) => frontAt(f, 0.67, W / 2, W, H));
    // The half-light front of the middle rises with every keyframe, from where it is seen at the top of the page to over half the horizon.
    for (let i = 1; i < centres.length; i++) expect(centres[i]).toBeGreaterThan(centres[i - 1]);
    expect(centres[0]).toBeGreaterThan(0.35);
    expect(centres[0]).toBeLessThan(0.5);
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

  it("brings the next section's intro up soon after the horizon: the first section has a short top, not the others'", () => {
    expect(decl(rule(".marketing-section.marketing-section--first"), "padding-top")).toBe("24px");
    expect(landingPage).toMatch(/<\/section>\s*<section id="the-loop" className="marketing-section marketing-section--first"/);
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
    for (const source of [landingPage, read("./HeroFigure.tsx"), read("./HeroLoop.tsx"), read("./loopStory.ts"), read("./loopLight.ts"), read("./LongExposureField.tsx"), read("./MarketingHeaderTone.tsx"), read("./MarketingMotion.tsx")]) {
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
    const tones = scripting.replace(/\.marketing-header\[data-overlay\]::after \{[^}]*\}/, ""); // the shade's own box, which both tones have
    const clear = [...tones.matchAll(/\{([^}]*)\}/g)].flatMap((m) => [...m[1].matchAll(/(?:^|[;\s])([a-z-]+):/g)].map((p) => p[1]));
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
    expect(plain.match(/--lockup-mark: /g)).toHaveLength(3);
    expect(plain.match(/--lockup-word: /g)).toHaveLength(3);
    // The third is the landing page's black footer.
    expect(plain).toMatch(/\.marketing-footer--dark \.hypher-lockup \{\s*--lockup-mark: #ededed;\s*--lockup-word: #ededed;/);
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
    expect(read("./MarketingMotion.tsx")).toContain("is-revealed");
    // And the server's "clear" does nothing without it: the base header is the solid one.
    expect(rule(".marketing-header::before")).not.toMatch(/opacity/);
    // Without scripting the landing header's fill is opaque: the hero is under it at the top, and the translucent fill over the black is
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

  it("fades by compositor-only layers: the opacity of the fill and of the shade, over 280ms on one curve, and no blur or fill is ever transitioned", () => {
    expect(decl(rule(".marketing-header"), "--tone-ms")).toBe("280ms");
    expect(decl(rule(".marketing-header"), "--tone-ease")).toBe("cubic-bezier(0.2, 0.7, 0.2, 1)");
    expect(rule(`${READY}::before,\n${READY}::after`)).toBe("\n  transition: opacity var(--tone-ms) var(--tone-ease);\n");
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

  it("lets nothing be seen behind the clear header's links: its shade is the hero's black, solid for the whole row", () => {
    const shade = /\.marketing-header\[data-overlay\]::after \{([^}]*)\}/.exec(scripting)![1];
    const below = Number(/inset: 0 0 -(\d+)px;/.exec(shade)![1]);
    const solidTo = Number(/#050505 calc\(100% - (\d+)px\)/.exec(shade)![1]);
    const [row, lowestInk] = [65, 50];
    expect(row + below - solidTo).toBeGreaterThan(lowestInk);
    expect(shade).toMatch(/rgba\(5, 5, 5, 0\) 100%\);/);
    expect(scripting).toMatch(/\[data-tone="clear"\]::after \{\s*opacity: 1;/);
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
    for (const id of ["the-loop", "trust", "works-today"]) {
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

