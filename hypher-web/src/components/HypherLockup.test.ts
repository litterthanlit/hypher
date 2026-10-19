import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HypherLockup } from "./HypherLockup";
import { HYPHER_LOCKUP_MARK_PATH, HYPHER_LOCKUP_VIEWBOX, HYPHER_WORDMARK_PATHS } from "./hypherLockupPath";
import { HYPHER_MARK_PATH } from "./hypherMarkPath";
import { MarketingBrand } from "./marketing/MarketingBrand";
import { bounds, numbersShiftedInY, parsePath, suppliedLockup } from "./svgPath.testkit";

const css = readFileSync(path.resolve(__dirname, "../app/globals.css"), "utf8");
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
    expect(HYPHER_LOCKUP_VIEWBOX).toBe("0 0 1077 118");
  });

  it("has a mark that is the canonical mark, 5.25 lower: one drawing, in two places", () => {
    const lower = parsePath(HYPHER_LOCKUP_MARK_PATH);
    const canonical = parsePath(HYPHER_MARK_PATH);
    const expected = numbersShiftedInY(canonical, 5.25);
    // The same commands and the same x: only y moves.
    expect(lower.map((s) => s.command)).toEqual(canonical.map((s) => s.command));
    let off = 0;
    lower.forEach((segment, index) =>
      segment.numbers.forEach((n, i) => {
        const gap = Math.abs(n - expected[index][i]);
        // The standalone mark's numbers were rounded when it was cut out of the lockup (to 3 or 4 decimals), so a y can be off by up to
        // 0.0004 of a unit, which is 0.00005px at the header's size. Nothing is off by more, and an x is never off at all.
        expect(gap, `${segment.command} #${index}.${i}`).toBeLessThan(0.0005);
        if (gap > 1e-9) off++;
      }),
    );
    expect(off).toBeLessThanOrEqual(12);
    // The lockup puts the mark's top at y = 5.25 (the standalone mark's is 0), and its bottom edge at 99.25, in a box 118 tall.
    const box = bounds(HYPHER_LOCKUP_MARK_PATH);
    expect(box.minY).toBeCloseTo(5.25, 3);
    expect(box.maxY).toBeCloseTo(99.25, 3);
    expect(box.minX).toBe(0);
  });

  it("is two inks, set by the page: the mark's `--lockup-mark` and the word's `--lockup-word`, each falling back to the text colour", () => {
    // Nothing in the drawing has a colour: the svg's own fill is the page's text colour, the last fallback.
    expect(markup).toMatch(/^<svg [^>]*fill="currentColor"/);
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain('focusable="false"');
    expect(markup).not.toMatch(/#[0-9a-f]{3,8}\b|style=|<title|<text|stroke/i);
    expect(markup.match(/<path /g)).toHaveLength(7);
    // The mark is the first path, with its own class; the six letters are one group, with theirs.
    expect(markup).toMatch(/<path class="hypher-lockup__mark" d="[^"]+"><\/path><g class="hypher-lockup__word">(<path d="[^"]+"><\/path>){6}<\/g><\/svg>$/);

    const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.[\]()*+?^$|>]/g, "\\$&")} \\{([^}]*)\\}`).exec(plain)?.[1] ?? "";
    expect(rule(".hypher-lockup__mark")).toMatch(/fill: var\(--lockup-mark, currentColor\);/);
    expect(rule(".hypher-lockup__word")).toMatch(/fill: var\(--lockup-word, currentColor\);/);
    // The defaults, on light pages, are the supplied file's own inks (set in CSS, so that the header can change them).
    const suppliedSvg = readFileSync(path.resolve(__dirname, "../../public/brand/hypher-lockup.svg"), "utf8");
    expect(suppliedSvg.match(/<path d="[^"]+" fill="([^"]+)"/g)!.map((m) => /fill="([^"]+)"/.exec(m)![1])).toEqual(["#3C3C3C", "black", "black", "black", "black", "black", "black"]);
    expect(rule(".hypher-lockup")).toMatch(/--lockup-mark: #3c3c3c;/);
    expect(rule(".hypher-lockup")).toMatch(/--lockup-word: #000;/);
  });

  it("is sized small, by its height: 16px in the header from a 460px window up, stepping down to 14px at 360px, and 13px in the footer", () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.[\]()*+?^$|>]/g, "\\$&")} \\{([^}]*)\\}`).exec(plain)?.[1] ?? "";
    const height = /height: clamp\((\d+)px, calc\(([\d.]+)vw \+ ([\d.]+)px\), (\d+)px\);/.exec(rule(".hypher-lockup"))!;
    const [min, slope, offset, max] = height.slice(1).map(Number);
    const at = (viewport: number) => Math.min(max, Math.max(min, (slope / 100) * viewport + offset));
    expect(at(1440)).toBe(16);
    expect(at(460)).toBeCloseTo(16, 6);
    expect(at(461)).toBe(16);
    expect(at(390)).toBeCloseTo(14.6, 6);
    expect(at(360)).toBeCloseTo(14, 6);
    expect(at(320)).toBeCloseTo(13.2, 6);
    expect(at(280)).toBe(13);
    expect(rule(".marketing-brand--sm .hypher-lockup")).toMatch(/height: 13px;/);
    // The width follows from the box (1077 by 118): 146px at 16px tall, against the 117px of the mark and word it replaced; 119px at 13px.
    const [, , boxW, boxH] = HYPHER_LOCKUP_VIEWBOX.split(" ").map(Number);
    expect((16 * boxW) / boxH).toBeCloseTo(146.03, 2);
    expect((14 * boxW) / boxH).toBeCloseTo(127.8, 1);
    expect((13 * boxW) / boxH).toBeCloseTo(118.65, 1);
    // The mark alone, in the lockup, is about 12.7px tall and 60px wide at 16px: near the 13.5 by 64 of the mark it had before.
    const mark = bounds(HYPHER_LOCKUP_MARK_PATH);
    expect(((mark.maxY - mark.minY) * 16) / boxH).toBeCloseTo(12.75, 2);
    expect(((mark.maxX - mark.minX) * 16) / boxH).toBeCloseTo(60.4, 1);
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
