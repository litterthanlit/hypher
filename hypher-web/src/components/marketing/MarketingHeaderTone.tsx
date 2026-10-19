"use client";

import { useEffect } from "react";

export type HeaderTone = "clear" | "solid";

/**
 * The tone of a header that floats on the hero: clear while any of the hero is still under it, solid once the hero has gone.
 * `heroUnderHeader` is whether the hero still reaches into the page below the header's own edge.
 */
export function toneFor(heroUnderHeader: boolean): HeaderTone {
  return heroUnderHeader ? "clear" : "solid";
}

/**
 * Keeps `header`'s `data-tone` in step with `hero`, and returns what undoes it.
 *
 * One IntersectionObserver watches the hero with the top of the window moved down by the header's height, so the hero stops
 * intersecting that area at the moment its bottom edge reaches the header's. No scroll listener runs, and nothing is measured
 * as the page scrolls. The tone is also set once, now, from where the hero is, so a reload part-way down the page, or a restored
 * scroll position, opens solid. With no observer (or no hero) the header is solid. The attribute is written on the element
 * directly, not through React state, so a change costs no render.
 *
 * `data-tone-ready` goes on two frames later and the CSS transitions wait for it: the first tone is set without a fade and every
 * change after it fades.
 */
export function watchHeaderTone(header: HTMLElement, hero: HTMLElement | null): () => void {
  const setTone = (tone: HeaderTone) => {
    if (header.dataset.tone !== tone) header.dataset.tone = tone;
  };

  let observer: IntersectionObserver | null = null;
  if (!hero || typeof IntersectionObserver === "undefined") {
    setTone("solid");
  } else {
    // The header is the same height in both tones; this is the one time it is measured.
    const headerHeight = header.getBoundingClientRect().height;
    setTone(toneFor(hero.getBoundingClientRect().bottom >= headerHeight));
    observer = new IntersectionObserver(
      (entries) => {
        const latest = entries[entries.length - 1];
        if (latest) setTone(toneFor(latest.isIntersecting));
      },
      { root: null, rootMargin: `-${headerHeight}px 0px 0px 0px`, threshold: 0 },
    );
    observer.observe(hero);
  }

  let second = 0;
  const first = requestAnimationFrame(() => {
    second = requestAnimationFrame(() => header.setAttribute("data-tone-ready", ""));
  });

  return () => {
    observer?.disconnect();
    cancelAnimationFrame(first);
    cancelAnimationFrame(second);
    header.removeAttribute("data-tone-ready");
  };
}

/**
 * Renders nothing: it gives the landing page's header (`.marketing-header[data-overlay]`) its tone, set on it as `data-tone`, as the
 * hero's dark card (`[data-header-overlay]`) scrolls away. It is the card that is watched, not the whole hero section: the section goes
 * on past it into the horizon (.marketing-horizon), a curved front of light that carries the card's black into the light page, and the
 * header turns solid as the dark card has passed under it, not after the horizon. The horizon starts at the card's bottom edge (one pixel
 * under it), so while the header is clear (the card's bottom edge at or below the header's) the horizon is below the header, and the
 * header's white ink is never over its light. The server renders "clear", since the page
 * opens at the top; the CSS applies the clear tone only when scripting is on, so without it the header stays solid. See `watchHeaderTone`.
 */
export function MarketingHeaderTone() {
  useEffect(() => {
    const header = document.querySelector<HTMLElement>(".marketing-header[data-overlay]");
    if (!header) return;
    return watchHeaderTone(header, document.querySelector<HTMLElement>("[data-header-overlay]"));
  }, []);

  return null;
}
