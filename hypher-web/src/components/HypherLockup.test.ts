import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HypherLockup } from "./HypherLockup";
import { HYPHER_LOCKUP_MARK_PATH, HYPHER_LOCKUP_VIEWBOX, HYPHER_WORDMARK_PATHS } from "./hypherLockupPath";
import { HYPHER_MARK_PATH } from "./hypherMarkPath";
import { MarketingBrand } from "./marketing/MarketingBrand";
import { numbersShiftedInY, parsePath, suppliedLockup } from "./svgPath.testkit";

const markup = renderToStaticMarkup(createElement(HypherLockup));
const drawn = [...markup.matchAll(/<path [^>]*?d="([^"]+)"/g)].map((m) => m[1]);

describe("the lockup", () => {
  it("draws the supplied lockup's paths, the mark and the six letters of the word, in their order", () => {
    const supplied = suppliedLockup();
    expect(supplied.paths).toHaveLength(7);
    expect(drawn).toEqual(supplied.paths);
    expect(drawn[0]).toBe(HYPHER_LOCKUP_MARK_PATH);
    expect(drawn.slice(1)).toEqual([...HYPHER_WORDMARK_PATHS]);
    expect(markup).toContain(`viewBox="${supplied.viewBox}"`);
    expect(HYPHER_LOCKUP_VIEWBOX).toBe(supplied.viewBox);
  });

  it("has a mark that is the canonical mark, 9.5 lower: one drawing, in two places", () => {
    const lower = parsePath(HYPHER_LOCKUP_MARK_PATH);
    const canonical = parsePath(HYPHER_MARK_PATH);
    const expected = numbersShiftedInY(canonical, 9.5);
    expect(lower.map((s) => s.command)).toEqual(canonical.map((s) => s.command));
    lower.forEach((segment, index) => segment.numbers.forEach((n, i) => expect(n, `${segment.command} #${index}.${i}`).toBeCloseTo(expected[index][i], 9)));
  });

  it("is one ink, the page's: current colour, hidden from assistive technology, with no colour of its own", () => {
    expect(markup).toMatch(/^<svg [^>]*fill="currentColor"/);
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain('focusable="false"');
    expect(markup).not.toMatch(/#[0-9a-f]{3,8}\b|style=|<title|<text|stroke/i);
    expect(markup.match(/<path /g)).toHaveLength(7);
  });

  it("is the header's and the footer's brand, named \"Hypher home\", and its mark alone when asked for it", () => {
    const header = renderToStaticMarkup(createElement(MarketingBrand));
    expect(header).toContain('aria-label="Hypher home"');
    expect(header).toContain('href="/"');
    expect(header).toContain(markup);
    expect(header).not.toContain("hypher-signal-mark");
    // The word is the lockup's now, not text: nothing a screen reader or a search could read besides the link's name.
    expect(header.replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, "")).toBe("");

    const footer = renderToStaticMarkup(createElement(MarketingBrand, { size: "sm" }));
    expect(footer).toContain("marketing-brand marketing-brand--sm");
    expect(footer).toContain('aria-label="Hypher home"');
    expect(footer).toContain(markup);

    const markOnly = renderToStaticMarkup(createElement(MarketingBrand, { markOnly: true }));
    expect(markOnly).toContain('aria-label="Hypher home"');
    expect(markOnly).toContain("hypher-signal-mark--marketing");
    expect(markOnly).toContain(`d="${HYPHER_MARK_PATH}"`);
    expect(markOnly).not.toContain("hypher-lockup");
    expect(markOnly.match(/<path /g)).toHaveLength(1);
  });
});
