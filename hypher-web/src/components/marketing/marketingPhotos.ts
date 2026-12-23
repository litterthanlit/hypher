// The page's two photographs: long-exposure scans, grainy light with one ember in it, one on paper and one on black. They are black and
// white, like the hero, so that green stays the page's one small accent. Each is exported twice, at its native size and at 640 px wide for
// phones, in `public/marketing/visuals/`.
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

// The three steps have one behind each picture, and the last closes the page.
export const PHOTO_PLACEMENTS = {
  rule: { id: "ember-paper", position: "62% 50%", sizes: "(min-width: 1024px) 50vw, 150vw" },
  change: { id: "ember-black", position: "30% 60%", sizes: "(min-width: 1024px) 60vw, 200vw" },
  resume: { id: "ember-paper", position: "88% 40%", sizes: "(min-width: 1024px) 50vw, 150vw" },
  end: { id: "ember-black", position: "46% 100%", sizes: "(min-width: 1024px) 100vw, 180vw" },
} as const satisfies Record<string, PhotoPlacement>;

export type PhotoPlace = keyof typeof PHOTO_PLACEMENTS;

/** `srcset` for a photo: the phone file and the native file, each with its own width. */
export function photoSrcSet(photo: MarketingPhotoFile): string {
  return `${photo.small} ${photo.smallWidth}w, ${photo.src} ${photo.width}w`;
}
