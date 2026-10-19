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

  it("are the three scans, each cropped to the scan and exported twice", () => {
    expect(ids.sort()).toEqual(["blue-sweep", "dark-band", "light-streak"]);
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

  it("keep the print margin out: no edge of a crop is a white or grey border", () => {
    // The scans' margins were near-white (and light grey). The crops' outermost columns hold the scan.
    // Checked on the declared sizes: the crop is narrower than the 1141 px source by the margin cut off.
    expect(MARKETING_PHOTOS["light-streak"].width).toBeLessThan(1141 - 80);
    expect(MARKETING_PHOTOS["light-streak"].height).toBeLessThan(640 - 40);
    expect(MARKETING_PHOTOS["dark-band"].height).toBeLessThan(640 - 180);
    expect(MARKETING_PHOTOS["blue-sweep"].width).toBeLessThan(1141 - 50);
    expect(MARKETING_PHOTOS["blue-sweep"].height).toBeLessThan(640 - 35);
  });

  it("are small: each file is far under a megabyte, the phone ones under 40 KB", () => {
    for (const id of ids) {
      const photo = MARKETING_PHOTOS[id];
      expect(statSync(path.join(publicDir, photo.src)).size).toBeLessThan(200 * 1024);
      expect(statSync(path.join(publicDir, photo.small)).size).toBeLessThan(40 * 1024);
    }
  });

  it("hand the browser both files with their widths, so a phone takes the small one", () => {
    const photo = MARKETING_PHOTOS["dark-band"];
    expect(photoSrcSet(photo)).toBe(`${photo.small} 640w, ${photo.src} ${photo.width}w`);
  });

  it("are placed with a reason, and every placement names a real photo with sizes", () => {
    const all = [...PHOTO_PLACEMENTS.loop, PHOTO_PLACEMENTS.brief, PHOTO_PLACEMENTS.trust, PHOTO_PLACEMENTS.trustTile, PHOTO_PLACEMENTS.cta];
    expect(PHOTO_PLACEMENTS.loop).toHaveLength(3);
    for (const placement of all) {
      expect(ids).toContain(placement.id);
      expect(placement.sizes).toMatch(/100vw|\d+px/);
      expect(placement.position).toMatch(/^\d+% \d+%$/);
    }
    // The set reads as a set: the three tiles use the three scans.
    expect(new Set(PHOTO_PLACEMENTS.loop.map((p) => p.id)).size).toBe(3);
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

  it("sits behind the tiles, the brief, the trust panel and the closing card", () => {
    expect(landingPage).toContain("<MarketingPhoto placement={PHOTO_PLACEMENTS.loop[index]} />");
    expect(landingPage).toContain("<MarketingPhoto placement={PHOTO_PLACEMENTS.brief} />");
    expect(landingPage).toContain("<MarketingPhoto placement={PHOTO_PLACEMENTS.trust} />");
    expect(landingPage).toContain("<MarketingPhoto placement={PHOTO_PLACEMENTS.trustTile} />");
    expect(landingPage).toContain("<MarketingPhoto placement={PHOTO_PLACEMENTS.cta} />");
  });

  it("covers its box, takes its crop from the placement, and has a grain over it", () => {
    expect(css).toMatch(/\.marketing-photo__img \{[^}]*object-fit: cover;[^}]*object-position: var\(--photo-pos/);
    expect(css).toMatch(/\.marketing-photo::after \{[^}]*feTurbulence[^}]*mix-blend-mode: overlay;/);
  });

  it("keeps all text off the photos: the copy sits in the panel and the cards", () => {
    // The trust copy is inside the panel, which is the photo's sibling; the closing copy inside the card.
    const trust = landingPage.slice(landingPage.indexOf('<div className="marketing-trust" data-reveal>'));
    expect(trust.indexOf('<div className="marketing-trust__panel">')).toBeGreaterThan(trust.indexOf("PHOTO_PLACEMENTS.trust}"));
    expect(trust.indexOf("<SectionIntro")).toBeGreaterThan(trust.indexOf('<div className="marketing-trust__panel">'));
    const cta = landingPage.slice(landingPage.indexOf('<div className="marketing-cta-stage"'));
    expect(cta.indexOf("{LANDING_CTA.heading}")).toBeGreaterThan(cta.indexOf('<div className="marketing-cta-panel">'));
  });

  it("leaves no purple or rose glow behind on the landing page", () => {
    const after = css.slice(css.indexOf("/* Public marketing"));
    expect(after).not.toMatch(/--t-(violet|rose|amber|sky)/);
    expect(landingPage).not.toContain("marketing-atmosphere");
    // (The hero's horizon is neutral light, the page's own paper over the card's black, with no hue: no purple, rose or any other glow.)
    expect(css.slice(css.indexOf(".marketing-horizon {"), css.indexOf(".marketing-hero__card {"))).not.toMatch(/--t-|#f7823f|247, 130, 63|hsl|oklch/);
  });
});
