import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MARKETING_PHOTOS, PHOTO_PLACEMENTS, photoSrcSet, type PhotoId } from "./marketingPhotos";

const publicDir = path.resolve(__dirname, "../../../public");
const read = (file: string) => readFileSync(path.resolve(__dirname, file), "utf8");
const css = read("../../app/globals.css");
const landingPage = read("./LandingPage.tsx");
const photoComponent = read("./MarketingPhoto.tsx");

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

describe("the photographic backdrops", () => {
  const ids = Object.keys(MARKETING_PHOTOS) as PhotoId[];

  it("are two scans, one on paper and one on black, each exported twice", () => {
    expect(ids.sort()).toEqual(["ember-black", "ember-paper"]);
    for (const id of ids) {
      const photo = MARKETING_PHOTOS[id];
      for (const url of [photo.src, photo.small]) {
        expect(url.startsWith("/marketing/visuals/")).toBe(true);
        expect(existsSync(path.join(publicDir, url)), url).toBe(true);
      }
    }
  });

  it("declare the size the file really has, at native size and for phones", () => {
    for (const id of Object.keys(MARKETING_PHOTOS) as PhotoId[]) {
      const photo = MARKETING_PHOTOS[id];
      expect(webpSize(path.join(publicDir, photo.src))).toEqual({ width: photo.width, height: photo.height });
      expect(webpSize(path.join(publicDir, photo.small))).toEqual({ width: photo.smallWidth, height: photo.smallHeight });
      expect(photo.smallWidth).toBe(640);
      expect(photo.width).toBeGreaterThan(1000);
    }
  });

  it("are small: each file is under 100 KB, the phone ones under 20 KB", () => {
    for (const id of ids) {
      const photo = MARKETING_PHOTOS[id];
      expect(statSync(path.join(publicDir, photo.src)).size).toBeLessThan(100 * 1024);
      expect(statSync(path.join(publicDir, photo.small)).size).toBeLessThan(20 * 1024);
    }
  });

  it("hand the browser both files with their widths, so a phone takes the small one", () => {
    const photo = MARKETING_PHOTOS["ember-black"];
    expect(photoSrcSet(photo)).toBe(`${photo.small} 640w, ${photo.src} ${photo.width}w`);
  });

  it("are all placed, and every placement names its sizes and its crop", () => {
    const all = Object.values(PHOTO_PLACEMENTS);
    expect([...new Set(all.map((placement) => placement.id))].sort()).toEqual([...ids].sort());
    for (const placement of all) {
      expect(placement.sizes).toMatch(/100vw|\d+vw/);
      expect(placement.position).toMatch(/^\d+% \d+%$/);
    }
  });
});

describe("a photo on the page", () => {
  it("is decorative, lazy and sized: no alt text, hidden from assistive tech, a srcset and sizes", () => {
    expect(photoComponent).toContain('aria-hidden="true"');
    expect(photoComponent).toContain('alt=""');
    expect(photoComponent).toContain('loading="lazy"');
    expect(photoComponent).toContain("srcSet={photoSrcSet(photo)}");
    expect(photoComponent).toContain("sizes={placement.sizes}");
    expect(photoComponent).toContain("width={photo.width}");
  });

  it("is behind each of the three steps, and closes the page", () => {
    const visuals = read("./LandingVisuals.tsx");
    const placed = [...[...visuals.matchAll(/photo: "(\w+)",/g)], ...[...landingPage.matchAll(/<MarketingPhoto where="(\w+)" \/>/g)]].map((m) => m[1]);
    expect(placed).toEqual(Object.keys(PHOTO_PLACEMENTS));
  });

  it("covers its box, takes its crop from the placement, and has a grain over it", () => {
    expect(css).toMatch(/\.marketing-photo__img \{[^}]*object-fit: cover;[^}]*object-position: var\(--photo-pos/);
    expect(css).toMatch(/\.marketing-photo::after \{[^}]*feTurbulence[^}]*mix-blend-mode: overlay;/);
  });

  it("fades into the page where it closes it, stays inside its tile in a step, and is always under the text", () => {
    const rule = /\.marketing-photo--end \{([^}]*)\}/.exec(css)![1];
    expect(rule).toMatch(/--fade: linear-gradient\(180deg, transparent[^;]*, transparent\);/);
    expect(rule).toMatch(/\n {2}mask-image: var\(--fade\);/);
    expect(css).toMatch(/\.marketing-step__tile \{[^}]*overflow: hidden;/);
    for (const selector of [".mock", ".marketing-end .marketing-wrap"]) {
      expect(new RegExp(`\\n${selector.replace(/\./g, "\\.")} \\{([^}]*)\\}`).exec(css)![1], selector).toMatch(/z-index: [12];/);
    }
  });

  it("leaves no purple or rose glow behind on the landing page", () => {
    const after = css.slice(css.indexOf("/* Public marketing"));
    expect(after).not.toMatch(/--t-(violet|rose|amber|sky)/);
    expect(landingPage).not.toContain("marketing-atmosphere");
    // (The hero's horizon is neutral light, the page's own paper over the card's black, with no hue: no purple, rose or any other glow.)
    expect(css.slice(css.indexOf(".marketing-horizon {"), css.indexOf(".marketing-hero__card {"))).not.toMatch(/--t-|#f7823f|247, 130, 63|hsl|oklch/);
  });
});
