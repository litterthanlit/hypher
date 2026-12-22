// The page's two photographs: long-exposure scans, grainy light with one ember in it, one on paper and one on black. They are graded to
// the hero's two colours of light: its one soft blue (`coolAt` in longExposureShader.ts), white where it gathers, and the accent's orange
// for the ember. Each is exported twice, at its native size and at 640 px wide for phones, in `public/marketing/visuals/`.
//
// Every instance is decorative, so nothing here carries words.

export type PhotoId = "ember-paper" | "ember-black";

export interface MarketingPhotoFile {
  /** Native-size file. */
  src: string;
  /** 640 px wide file for phones. */
  small: string;
  width: number;
  height: number;
  smallWidth: number;
  smallHeight: number;
}

export const MARKETING_PHOTOS: Record<PhotoId, MarketingPhotoFile> = {
  "ember-paper": {
    src: "/marketing/visuals/ember-paper.webp",
    small: "/marketing/visuals/ember-paper-640.webp",
    width: 1055,
    height: 577,
    smallWidth: 640,
    smallHeight: 350,
  },
  "ember-black": {
    src: "/marketing/visuals/ember-black.webp",
    small: "/marketing/visuals/ember-black-640.webp",
    width: 1143,
    height: 445,
    smallWidth: 640,
    smallHeight: 249,
  },
};

export interface PhotoPlacement {
  id: PhotoId;
  /** CSS `object-position`: which part of the scan the box shows when it crops. */
  position: string;
  /** The `sizes` attribute: how wide the box is at each breakpoint, so a phone takes the small file. */
  sizes: string;
}

// One opens the light part of the page and the other closes it. The ember sits near the page's column line on a wide screen.
export const PHOTO_PLACEMENTS = {
  note: { id: "ember-paper", position: "58% 50%", sizes: "(min-width: 1024px) 70vw, 140vw" },
  end: { id: "ember-black", position: "46% 100%", sizes: "(min-width: 1024px) 100vw, 180vw" },
} as const satisfies Record<string, PhotoPlacement>;

export type PhotoPlace = keyof typeof PHOTO_PLACEMENTS;

/** `srcset` for a photo: the phone file and the native file, each with its own width. */
export function photoSrcSet(photo: MarketingPhotoFile): string {
  return `${photo.small} ${photo.smallWidth}w, ${photo.src} ${photo.width}w`;
}
