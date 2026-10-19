/**
 * The mark's own box: the bounds of the supplied mark once it is moved up so its top is y = 0 (the path reaches x 445.34 and
 * y 94), rounded out to whole units. The mark is the first drawing of the owner's lockup, `public/brand/hypher-lockup.svg`.
 */
export const HYPHER_MARK_VIEWBOX = "0 0 446 94";

/**
 * Canonical Hypher mark path in `HYPHER_MARK_VIEWBOX`: the supplied mark, every y moved up by 9.5 (its place in the lockup),
 * and nothing else changed. Keep in sync with `public/hypher-logo.svg` and `public/brand/hypher-mark.svg`.
 */
export const HYPHER_MARK_PATH =
  "M0 8.0598C0 5.8507 1.79086 4.0598 4 4.0598H133.02C135.229 4.0598 137.02 5.8507 137.02 8.0598V21.608C137.02 23.8171 138.811 25.608 141.02 25.608H274.158C276.367 25.608 278.158 23.8171 278.158 21.608V4C278.158 1.7909 279.949 0 282.158 0H409.158C412.543 0 415.561 2.1307 416.695 5.3203L445.102 85.2249C446.027 87.8289 444.096 90.565 441.333 90.565H312.483C309.857 90.565 307.27 89.918 304.952 88.6815L279.817 75.2719C277.499 74.0355 274.912 73.3887 272.285 73.3887H141.02C138.811 73.3887 137.02 75.1796 137.02 77.3887V90C137.02 92.209 135.229 94 133.02 94H2C0.895431 94 0 93.105 0 92V8.0598Z";
