import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Native selects draw their chevron as a CSS data URI, which cannot import a
 * component. This keeps every one of them on the same path as the chevron-down
 * source drawing (docs/icons.md, concept table: "Select menu"). The icons are
 * solid, so each chevron is a filled path: a fill colour, fill-rule evenodd,
 * and no stroke.
 */

const css = readFileSync(path.resolve(__dirname, "globals.css"), "utf8");
const source = readFileSync(path.resolve(__dirname, "../../icons/16/chevron-down.svg"), "utf8");

const attr = (markup: string, name: string) => new RegExp(`\\s${name}=(['"])(.*?)\\1`).exec(markup)?.[2];

function decode(uri: string) {
  try {
    return decodeURIComponent(uri);
  } catch {
    return uri;
  }
}

/** Every SVG data URI in globals.css that draws a path, URL-decoded. The film-grain ones draw a filter and a rect, not a path. */
const chevrons = [...css.matchAll(/url\("(data:image\/svg\+xml[^"]*)"\)/g)]
  .map((match) => decode(match[1]))
  .filter((svg) => svg.includes("<path"));

const sourceD = attr(source, "d");

describe("select chevrons in globals.css", () => {
  it("has the source drawing to compare against", () => {
    expect(sourceD).toBeTruthy();
    expect(attr(source, "viewBox")).toBe("0 0 16 16");
  });

  it("finds the select chevrons", () => {
    // modal select, dashboard select, status pill select
    expect(chevrons.length).toBeGreaterThanOrEqual(3);
  });

  it("draws every one with the path of icons/16/chevron-down.svg", () => {
    for (const svg of chevrons) {
      expect(attr(svg, "d"), svg).toBe(sourceD);
    }
  });

  it("draws every one on the 16 grid, solid: a fill colour, evenodd, no stroke", () => {
    for (const svg of chevrons) {
      expect(attr(svg, "viewBox"), svg).toBe("0 0 16 16");
      expect(attr(svg, "fill"), svg).toMatch(/^#[0-9a-f]{3,8}$/i);
      expect(attr(svg, "fill-rule"), svg).toBe("evenodd");
      expect(svg, svg).not.toMatch(/stroke/);
    }
  });

  it("keeps no outline-era or Heroicons chevron", () => {
    expect(css).not.toContain("M3.5 5.75L8 10.25L12.5 5.75");
    expect(css).not.toContain("m6 9 6 6 6-6");
    for (const svg of chevrons) {
      expect(svg, svg).not.toContain("0 0 24 24");
    }
  });
});
