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

  it("is sized small, by its height: 11.2px in the header from a 460px window up (30% under the 16px it was), stepping down to 9.8px at 360px, and 9.1px in the footer (13px)", () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.[\]()*+?^$|>]/g, "\\$&")} \\{([^}]*)\\}`).exec(plain)?.[1] ?? "";
    const height = /height: clamp\(([\d.]+)px, calc\(([\d.]+)vw \+ ([\d.]+)px\), ([\d.]+)px\);/.exec(rule(".hypher-lockup"))!;
    expect(height[0]).toBe("height: clamp(9.1px, calc(1.4vw + 4.76px), 11.2px);");
    const [min, slope, offset, max] = height.slice(1).map(Number);
    const at = (viewport: number) => Math.min(max, Math.max(min, (slope / 100) * viewport + offset));
    expect(at(1440)).toBeCloseTo(11.2, 6);
    expect(at(460)).toBeCloseTo(11.2, 6);
    expect(at(461)).toBeCloseTo(11.2, 6);
    expect(at(390)).toBeCloseTo(10.22, 6);
    expect(at(360)).toBeCloseTo(9.8, 6);
    expect(at(320)).toBeCloseTo(9.24, 6);
    expect(at(280)).toBeCloseTo(9.1, 6);
    // Every size is the old one times 0.7: the clamp's two ends, the slope and the offset, and the footer's, which is the one value.
    const was = { min: 13, slope: 2, offset: 6.8, max: 16, footer: 13 };
    expect([min, slope, offset, max]).toEqual([was.min * 0.7, was.slope * 0.7, was.offset * 0.7, was.max * 0.7].map((n) => +n.toFixed(2)));
    expect(rule(".marketing-brand--sm .hypher-lockup")).toMatch(/height: 9\.1px;/);
    expect(+(was.footer * 0.7).toFixed(2)).toBe(9.1);
    // The width follows from the box (1077 by 118): 102px at 11.2px tall, against the 146px it was at 16px; 83px at 9.1px.
    const [, , boxW, boxH] = HYPHER_LOCKUP_VIEWBOX.split(" ").map(Number);
    expect((11.2 * boxW) / boxH).toBeCloseTo(102.2, 1);
    expect((9.8 * boxW) / boxH).toBeCloseTo(89.4, 1);
    expect((9.1 * boxW) / boxH).toBeCloseTo(83.05, 1);
    // The mark alone, in the lockup, is about 8.9px tall and 42px wide at 11.2px: 0.7 of the 12.7 by 60 it was at 16px.
    const mark = bounds(HYPHER_LOCKUP_MARK_PATH);
    expect(((mark.maxY - mark.minY) * 11.2) / boxH).toBeCloseTo(8.92, 2);
    expect(((mark.maxX - mark.minX) * 11.2) / boxH).toBeCloseTo(42.3, 1);
  });

  it("keeps the brand link a target of at least 24 by 24px (WCAG 2.2, 2.5.8) though the lockup is under 12px tall, and the layouts as they were", () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.[\]()*+?^$|>]/g, "\\$&")} \\{([^}]*)\\}`).exec(plain)?.[1] ?? "";
    const link = rule(".marketing-brand");
    // The link is a flex box that centres the lockup, and it is never smaller than 24px either way.
    expect(link).toMatch(/display: inline-flex;\s*align-items: center;/);
    expect(link).toMatch(/min-width: 24px;\s*min-height: 24px;/);
    // So the header's row, which centres its children, keeps the logo on its middle: the link is 24px in a row at least 64px tall, so the
    // header's own 65px (--m-header-h) does not move.
    expect(/min-height: calc\(var\(--m-header-h\) - 1px\);/.test(rule(".marketing-header__row"))).toBe(true);
    expect(rule(".marketing-header__row")).toMatch(/display: flex;\s*align-items: center;/);
    expect(/--m-header-h: 65px;/.test(plain)).toBe(true);
    // The footer: the small brand's box is 24px tall too, and it gives the extra back as margin, (24 - 9.1) / 2 above and below, so the footer is the height it was.
    expect(rule(".marketing-brand--sm")).toMatch(/margin-block: -7\.45px;/);
    expect((24 - 9.1) / 2).toBeCloseTo(7.45, 2);
    // The lockup in the link is smaller than the target at every size, so the target comes from the link's minimum, not from the lockup.
    expect(11.2).toBeLessThan(24);
    expect((11.2 * 1077) / 118).toBeGreaterThan(24);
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
