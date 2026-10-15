"use client";

import { useEffect } from "react";

// One observer for every [data-reveal] element on the page: it adds
// `.is-revealed` when the element scrolls into view, and the stylesheet turns
// that into a stepped dither dissolve. Content is only hidden before reveal when
// scripting is on and motion is allowed (see globals.css), so the page reads
// fine without JS and with reduced motion, where everything is revealed at once.
//
// A very fast scroll (End, a jump to an anchor) can carry a small element clean
// past the observer's window between two frames, and it would then stay hidden
// above the reader. While anything is pending, a throttled scroll listener
// reveals whatever has been scrolled past; it removes itself when nothing is left.
export function MarketingMotion() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".marketing-root");
    if (!root) return;

    const targets = Array.from(root.querySelectorAll<HTMLElement>("[data-reveal]"));
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reduced || !("IntersectionObserver" in window)) {
      targets.forEach((el) => el.classList.add("is-revealed"));
      return;
    }

    const pending = new Set(targets);
    let frame = 0;

    const reveal = (el: HTMLElement) => {
      el.classList.add("is-revealed");
      observer.unobserve(el);
      pending.delete(el);
      if (pending.size === 0) window.removeEventListener("scroll", onScroll);
    };

    const observer: IntersectionObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) reveal(entry.target as HTMLElement);
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
    );

    const sweep = () => {
      frame = 0;
      for (const el of Array.from(pending)) {
        if (el.getBoundingClientRect().bottom < 0) reveal(el);
      }
    };
    function onScroll() {
      if (!frame) frame = requestAnimationFrame(sweep);
    }

    targets.forEach((el) => observer.observe(el));
    window.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return null;
}
