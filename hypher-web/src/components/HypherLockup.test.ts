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

/** The h's stem, as drawn: x 494.057 to 505.775. */
const stemOfH = 505.775 - 494.057;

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

  it("is sized by its height, 20% over where it was: 13.44px in the header from a 460px window up, stepping down to 11.76px at 360px, and 10.92px in the footer", () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.[\]()*+?^$|>]/g, "\\$&")} \\{([^}]*)\\}`).exec(plain)?.[1] ?? "";
    const height = /height: clamp\(([\d.]+)px, calc\(([\d.]+)vw \+ ([\d.]+)px\), ([\d.]+)px\);/.exec(rule(".hypher-lockup"))!;
    expect(height[0]).toBe("height: clamp(10.92px, calc(1.68vw + 5.712px), 13.44px);");
    const [min, slope, offset, max] = height.slice(1).map(Number);
    const at = (viewport: number) => Math.min(max, Math.max(min, (slope / 100) * viewport + offset));
    expect(at(1440)).toBeCloseTo(13.44, 6);
    expect(at(460)).toBeCloseTo(13.44, 6);
    expect(at(461)).toBeCloseTo(13.44, 6);
    expect(at(390)).toBeCloseTo(12.264, 6);
    expect(at(360)).toBeCloseTo(11.76, 6);
    expect(at(320)).toBeCloseTo(11.088, 6);
    expect(at(310)).toBeCloseTo(10.92, 6);
    expect(at(280)).toBeCloseTo(10.92, 6);
    // The steps keep their windows: the cap is reached at 460px and the floor at 310px, as before the 20%.
    expect((max - offset) / (slope / 100)).toBeCloseTo(460, 6);
    expect((min - offset) / (slope / 100)).toBeCloseTo(310, 6);
    // Every size is the one before times 1.2 (the clamp's two ends, the slope and the offset, and the footer's, which is the one value),
    // and that was 0.7 of the 16px, 13px and 14px before it: so now 0.84 of those.
    const was = { min: 9.1, slope: 1.4, offset: 4.76, max: 11.2, footer: 9.1 };
    expect([min, slope, offset, max]).toEqual([was.min * 1.2, was.slope * 1.2, was.offset * 1.2, was.max * 1.2].map((n) => +n.toFixed(3)));
    expect([min, slope, offset, max]).toEqual([13, 2, 6.8, 16].map((n) => +(n * 0.84).toFixed(3)));
    expect(rule(".marketing-brand--sm .hypher-lockup")).toMatch(/height: 10\.92px;/);
    expect(+(was.footer * 1.2).toFixed(2)).toBe(10.92);
    expect(+(16 * 0.84).toFixed(2)).toBe(13.44);
    // The width follows from the box (1077 by 118): 123px at 13.44px tall, against the 102px it was at 11.2px (and the 146px at 16px); 100px at 10.92px.
    const [, , boxW, boxH] = HYPHER_LOCKUP_VIEWBOX.split(" ").map(Number);
    expect((13.44 * boxW) / boxH).toBeCloseTo(122.66, 1);
    expect((11.76 * boxW) / boxH).toBeCloseTo(107.3, 1);
    expect((10.92 * boxW) / boxH).toBeCloseTo(99.66, 1);
    // The mark alone, in the lockup, is about 10.7px tall and 51px wide at 13.44px: 1.2 of the 8.9 by 42 it was at 11.2px.
    const mark = bounds(HYPHER_LOCKUP_MARK_PATH);
    expect(((mark.maxY - mark.minY) * 13.44) / boxH).toBeCloseTo(10.71, 2);
    expect(((mark.maxX - mark.minX) * 13.44) / boxH).toBeCloseTo(50.7, 1);
  });

  it("keeps the brand link a target of at least 24 by 24px (WCAG 2.2, 2.5.8) though the lockup is under 14px tall, and the layouts as they were", () => {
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
    // The footer: the small brand's box is 24px tall too, and it gives the extra back as margin, (24 - 10.92) / 2 above and below, so the
    // brand takes the lockup's own 10.92px of the footer's height and no more. (It was 7.45px, for the 9.1px lockup; left at that, the
    // brand would be 9.1px of the row, short of its own lockup.)
    expect(rule(".marketing-brand--sm")).toMatch(/margin-block: -6\.54px;/);
    expect((24 - 10.92) / 2).toBeCloseTo(6.54, 2);
    expect(24 - 2 * 6.54).toBeCloseTo(10.92, 2);
    // The footer's row is taller than that (its links, about 20px), on a wide screen, so the footer is the height it was there.
    // The lockup in the link is smaller than the target in height at every size, so the target comes from the link's minimum, not from the lockup's height.
    expect(13.44).toBeLessThan(24);
    // Its width is more than 24px, and the link is 24px tall at least, so the target is 24 by 24 and more.
    expect((10.92 * 1077) / 118).toBeGreaterThan(24);
  });

  it("thickens the word, not the mark, with a stroke in the word's own ink: one variable for the weight, round joins, and room outside the box for it", () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.[\]()*+?^$|>]/g, "\\$&")} \\{([^}]*)\\}`).exec(plain)?.[1] ?? "";
    const word = rule(".hypher-lockup__word");
    // The stroke is the word's ink, as its fill is, so it changes colour with it (the clear tone, the solid tone, the footer).
    expect(word).toMatch(/fill: var\(--lockup-word, currentColor\);/);
    expect(word).toMatch(/stroke: var\(--lockup-word, currentColor\);/);
    // Its width is one variable, --lockup-weight, in the drawing's own units (the box is 1077 by 118 and vector-effect is not set, so it
    // scales with the lockup); the number after the comma is the weight, and it is the one place to tune it.
    const weight = /stroke-width: var\(--lockup-weight, ([\d.]+)\);/.exec(word);
    expect(weight).not.toBeNull();
    expect(plain.match(/--lockup-weight/g)).toHaveLength(1);
    expect(plain).not.toMatch(/vector-effect/);
    // 3 units on an h stem of 11.7 (x 494 to 505.775, as drawn; the supplied file's first h) is about +26%, a Medium: between +20% and +30%.
    expect(Number(weight![1])).toBe(3);
    const stem = 505.775 - 494;
    expect(stem).toBeCloseTo(11.775, 3);
    expect(Number(weight![1]) / stem).toBeGreaterThan(0.2);
    expect(Number(weight![1]) / stem).toBeLessThan(0.3);
    // The outline's turns are rounded, not mitred (a mitre spikes at the corners of the h, the r and the e), and the stroke is under the fill.
    expect(word).toMatch(/stroke-linejoin: round;/);
    expect(word).toMatch(/paint-order: stroke fill;/);
    // The mark is not stroked: nothing in its rule or in the tones' sets one, and it has no stroke of its own in the markup either.
    expect(rule(".hypher-lockup__mark")).not.toMatch(/stroke/);
    expect(markup).not.toMatch(/stroke/);
    expect(plain).not.toMatch(/\.hypher-lockup__mark[^{]*\{[^}]*stroke(?!-)/);
    // The stroke reaches half its width outside the outline, and the drawing's box is as tight as its letters (the h's top at y = 0, the y's
    // and p's feet at 117.2 of 118, the r's right edge at 1076.2 of 1077), so the svg lets it show.
    expect(rule(".hypher-lockup")).toMatch(/overflow: visible;/);
    const word6 = HYPHER_WORDMARK_PATHS.map((d) => bounds(d));
    expect(Math.min(...word6.map((b) => b.minY))).toBe(0);
    expect(Math.max(...word6.map((b) => b.maxY))).toBeCloseTo(117.188, 3);
    expect(Math.max(...word6.map((b) => b.maxX))).toBeCloseTo(1076.22, 2);
    // The letters in the word are not drawn any differently: the paths are the file's (the first test), and the stroke is CSS alone.
    expect(markup).not.toMatch(/stroke|style=/);
  });

  it("keeps the counters of the e, the p and the h open, and the e's crossbar gap visible, at the header's size with the weight it ships", () => {
    const weight = Number(/stroke-width: var\(--lockup-weight, ([\d.]+)\);/.exec(css)![1]);
    const px = (units: number, height = 13.44) => (units * height) / 118;
    // A stroke of w, centred on the outline, puts w/2 outside and w/2 inside it: a stem gets w wider and every counter w smaller each way.
    // The e as drawn (path 5 of the file): its eye (the closed counter above the bar, the second sub-path), and in its outline the crossbar's
    // underside (the first V) and the end of the tail (the last H): the gap between those two is the aperture, the e's "crossbar gap".
    const [eOutline, eEye] = HYPHER_WORDMARK_PATHS[4].split(/(?=M)/);
    const e = parsePath(eOutline);
    const eye = bounds(eEye);
    const barUnderside = e.find((segment) => segment.command === "V")!.numbers[0];
    const tailEnd = e.filter((segment) => segment.command === "H").at(-1)!.from[1];
    const aperture = tailEnd - barUnderside;
    expect(eye.maxY - eye.minY).toBeCloseTo(20.75, 2);
    expect(aperture).toBeCloseTo(11.05, 2);
    // As drawn the aperture is 1.26px at the header's 13.44px; with the weight it is 0.92px: under a pixel on a 1x screen, drawn as a light
    // line (it was a clear one), and 1.8 device pixels on a 2x screen. The eye is 2px tall, not 2.4. So 3 is the most the e will take: a
    // unit more takes the aperture to 0.80px, and the next to 0.69px.
    expect(px(aperture)).toBeCloseTo(1.26, 2);
    expect(px(aperture - weight)).toBeCloseTo(0.92, 2);
    expect(px(aperture - weight)).toBeGreaterThan(0.9);
    expect(px(aperture - weight - 1)).toBeLessThan(0.8 + 0.01);
    expect(px(eye.maxY - eye.minY - weight)).toBeGreaterThan(2);
    // The p's bowl (its first sub-path) and the h's arch, between its stems, are open by far.
    const bowl = bounds(HYPHER_WORDMARK_PATHS[2].split(/(?=M)/)[0]);
    expect(px(bowl.maxX - bowl.minX - weight)).toBeGreaterThan(6.5);
    expect(px(bowl.maxY - bowl.minY - weight)).toBeGreaterThan(5.5);
    const h = bounds(HYPHER_WORDMARK_PATHS[0]);
    expect(px(h.maxX - h.minX - 2 * stemOfH - weight)).toBeGreaterThan(6);
    // At the footer's 10.92px a unit is 0.093px: the aperture is 0.75px with the weight (the footer is mostly seen on a 2x screen).
    expect(px(aperture - weight, 10.92)).toBeCloseTo(0.74, 2);
    // The weight is a third of a pixel at the header's size.
    expect(px(weight)).toBeCloseTo(0.34, 2);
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
