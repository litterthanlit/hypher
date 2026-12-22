import type { CSSProperties } from "react";
import { MARKETING_PHOTOS, PHOTO_PLACEMENTS, photoSrcSet, type PhotoPlace } from "./marketingPhotos";

type PhotoVars = CSSProperties & { "--photo-pos": string };

// A photograph with a fine grain over it. The stylesheet places it (`marketing-photo--<where>`) and fades its edges into the page.
// Decorative: no alt text, hidden from assistive tech. The files are already sized and
// compressed, and `srcSet` hands a phone the 640 px one, so a plain `<img>` is all it needs
// (no optimizer round trip, no second compression of the grain). Lazy: every photo sits
// below the first screen.
export function MarketingPhoto({ where }: { where: PhotoPlace }) {
  const placement = PHOTO_PLACEMENTS[where];
  const photo = MARKETING_PHOTOS[placement.id];
  const style: PhotoVars = { "--photo-pos": placement.position };
  return (
    <div className={`marketing-photo marketing-photo--${where}`} style={style} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        className="marketing-photo__img"
        src={photo.src}
        srcSet={photoSrcSet(photo)}
        sizes={placement.sizes}
        width={photo.width}
        height={photo.height}
        alt=""
        loading="lazy"
        decoding="async"
      />
    </div>
  );
}
