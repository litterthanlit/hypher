// The photographic backdrops behind the landing page's cards: three long-exposure
// scans (grainy blue, white and black light with a red-orange sliver). Each is cropped
// to the scan itself, with the print margin cut off, and exported twice: at its native
// size, and at 640 px wide for phones. Files live in `public/marketing/visuals/`.
//
// A photo is only ever a backdrop. Text sits on a panel or a card floating over it, never
// on the photo, so nothing here carries words. Every instance is decorative.

export type PhotoId = "light-streak" | "dark-band" | "blue-sweep";

export interface MarketingPhotoFile {
  /** Native-size file. */
  src: string;
  /** 640 px wide file for phones. */
  small: string;
  width: number;
  height: number;
  smallWidth: number;
  smallHeight: number;
  /** The scan's average colour: what shows for a moment before the file arrives. */
  color: string;
}

export const MARKETING_PHOTOS: Record<PhotoId, MarketingPhotoFile> = {
  "light-streak": {
    src: "/marketing/visuals/light-streak.webp",
    small: "/marketing/visuals/light-streak-640.webp",
    width: 1055,
    height: 577,
    smallWidth: 640,
    smallHeight: 350,
    color: "#b9cdd8",
  },
  "dark-band": {
    src: "/marketing/visuals/dark-band.webp",
    small: "/marketing/visuals/dark-band-640.webp",
    width: 1143,
    height: 445,
    smallWidth: 640,
    smallHeight: 249,
    color: "#3f525a",
  },
  "blue-sweep": {
    src: "/marketing/visuals/blue-sweep.webp",
    small: "/marketing/visuals/blue-sweep-640.webp",
    width: 1085,
    height: 594,
    smallWidth: 640,
    smallHeight: 350,
    color: "#738690",
  },
};

export interface PhotoPlacement {
  id: PhotoId;
  /** CSS `object-position`: which part of the scan the box shows when it crops. */
  position: string;
  /** The `sizes` attribute: how wide the box is at each breakpoint, so a phone takes the small file. */
  sizes: string;
}

// Where each photo goes, and why:
//  - the three "How it works" tiles read as a set: light, mid, dark, left to right, each cropped
//    so its card floats over the part of the scan with the most going on;
//  - the handoff brief reuses the light scan, cropped to the other side;
//  - the trust section floats a dark panel over the dark band, which shows on its top and left;
//  - the closing call floats a light card over the blue sweep.
export const PHOTO_PLACEMENTS = {
  loop: [
    { id: "light-streak", position: "72% 50%", sizes: "(min-width: 1100px) 424px, (min-width: 768px) 700px, 100vw" },
    { id: "blue-sweep", position: "30% 50%", sizes: "(min-width: 1100px) 424px, (min-width: 768px) 700px, 100vw" },
    { id: "dark-band", position: "78% 50%", sizes: "(min-width: 1100px) 424px, (min-width: 768px) 700px, 100vw" },
  ],
  brief: { id: "light-streak", position: "18% 50%", sizes: "(min-width: 1024px) 644px, 100vw" },
  trust: { id: "dark-band", position: "0% 50%", sizes: "(min-width: 1360px) 1304px, 100vw" },
  trustTile: { id: "light-streak", position: "60% 50%", sizes: "(min-width: 1024px) 640px, 100vw" },
  cta: { id: "blue-sweep", position: "50% 50%", sizes: "(min-width: 1360px) 1304px, 100vw" },
} as const satisfies {
  loop: readonly PhotoPlacement[];
  brief: PhotoPlacement;
  trust: PhotoPlacement;
  trustTile: PhotoPlacement;
  cta: PhotoPlacement;
};

/** `srcset` for a photo: the phone file and the native file, each with its own width. */
export function photoSrcSet(photo: MarketingPhotoFile): string {
  return `${photo.small} ${photo.smallWidth}w, ${photo.src} ${photo.width}w`;
}
