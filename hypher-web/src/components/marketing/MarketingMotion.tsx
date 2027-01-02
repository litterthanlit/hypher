"use client";

import { useEffect } from "react";

// One observer for every [data-reveal] element on the page, one for [data-live] loops
// (on while in view), and one pointer listener that feeds the light spill on [data-spot] cards. Content is only
// hidden before reveal when scripting is on (see globals.css), so the page
// reads fine without JS and with reduced motion.
export function MarketingMotion() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".marketing-root");
    if (!root) return;

    const targets = Array.from(root.querySelectorAll<HTMLElement>("[data-reveal]"));
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let observer: IntersectionObserver | null = null;
    if (reduced || !("IntersectionObserver" in window)) {
      targets.forEach((el) => el.classList.add("is-revealed"));
    } else {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            entry.target.classList.add("is-revealed");
            observer?.unobserve(entry.target);
          }
        },
        // The top margin makes everything above the screen count as seen. Without it, a section skipped by a fast
        // scroll or a link down the page stays blank until the visitor comes back to it.
        { rootMargin: "100000px 0px -8% 0px", threshold: 0.12 },
      );
      targets.forEach((el) => observer?.observe(el));
    }

    // Loops (a tile marked [data-live]) run only while on screen: `.is-live` is on while it is in view.
    // Off screen, or with reduced motion, nothing runs, so an idle page costs nothing.
    let liveObserver: IntersectionObserver | null = null;
    const live = Array.from(root.querySelectorAll<HTMLElement>("[data-live]"));
    if (!reduced && "IntersectionObserver" in window) {
      liveObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) entry.target.classList.toggle("is-live", entry.isIntersecting);
        },
        { threshold: 0.2 },
      );
      live.forEach((el) => liveObserver?.observe(el));
    }

    let frame = 0;
    const onPointerMove = (event: PointerEvent) => {
      const card = (event.target as Element | null)?.closest<HTMLElement>("[data-spot]");
      if (!card) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const rect = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${event.clientX - rect.left}px`);
        card.style.setProperty("--my", `${event.clientY - rect.top}px`);
      });
    };
    root.addEventListener("pointermove", onPointerMove, { passive: true });

    return () => {
      observer?.disconnect();
      liveObserver?.disconnect();
      root.removeEventListener("pointermove", onPointerMove);
      cancelAnimationFrame(frame);
    };
  }, []);

  return null;
}
