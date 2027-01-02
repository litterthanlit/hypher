"use client";

import { useEffect } from "react";

// One observer for every [data-reveal] element on the page. Content is only hidden before reveal when scripting is on (see
// globals.css), so the page reads fine without JS and with reduced motion. An element shows as soon as any of it is on the screen:
// waiting for more left a phone looking at a blank screen between two tall sections.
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
        { threshold: 0 },
      );
      targets.forEach((el) => observer?.observe(el));
    }

    return () => observer?.disconnect();
  }, []);

  return null;
}
