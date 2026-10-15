import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_MARK_NAMES } from "./agentLogos";
import { LANDING_DOORS } from "./landingCopy";

const css = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");
const landing = readFileSync(path.resolve(__dirname, "./LandingPage.tsx"), "utf8");

function tokens(): Record<string, string> {
  const start = css.indexOf(".marketing-root.marketing-root--dark {");
  expect(start).toBeGreaterThan(0);
  const body = css.slice(start, css.indexOf("\n}\n", start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/^\s*--([\w-]+):\s*(.+?);\s*$/gm)) out[m[1]] = m[2];
  return out;
}

const channel = (v: number): number => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string): number => {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe("dark landing tokens", () => {
  const t = tokens();

  it("keeps the palette monochrome: every colour token is a grey or a white alpha", () => {
    for (const name of ["m-bg", "m-warm", "m-surface", "m-ink", "m-muted", "m-faint", "m-mark", "m-accent", "m-accent-deep"]) {
      const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(t[name]);
      expect(m, name).not.toBeNull();
      expect(m![1].toLowerCase()).toBe(m![2].toLowerCase());
      expect(m![2].toLowerCase()).toBe(m![3].toLowerCase());
    }
    expect(t["m-line"]).toMatch(/^rgba\(255, 255, 255, 0\.\d+\)$/);
    expect(t["m-line-strong"]).toMatch(/^rgba\(255, 255, 255, 0\.\d+\)$/);
  });

  it("is near-black with ink about #ededed and lifted surfaces", () => {
    expect(t["m-bg"]).toBe("#0a0a0a");
    expect(t["m-ink"]).toBe("#ededed");
    expect(luminance(t["m-surface"])).toBeGreaterThan(luminance(t["m-bg"]));
    expect(luminance(t["m-warm"])).toBeGreaterThan(luminance(t["m-surface"]));
  });

  it("meets WCAG AA for text on the page and on every card surface", () => {
    for (const fg of ["m-ink", "m-muted", "m-faint"]) {
      for (const bg of ["m-bg", "m-surface", "m-warm"]) {
        expect(contrast(t[fg], t[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrast(t["m-bg"], t["m-ink"]), "dark text on an ink fill (CTA, chip)").toBeGreaterThanOrEqual(4.5);
  });

  it("is not applied to any other page", () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(p);
        else if (/\.(tsx|ts)$/.test(entry.name) && readFileSync(p, "utf8").includes("marketing-root--dark")) hits.push(path.relative(path.resolve(__dirname, "../.."), p));
      }
    };
    walk(path.resolve(__dirname, "../.."));
    expect(hits.filter((p) => !p.endsWith(".test.ts"))).toEqual([path.join("components", "marketing", "LandingPage.tsx")]);
  });
});

describe("dark landing page", () => {
  it("mounts the dither hero and leaves the long-exposure hero unmounted", () => {
    expect(landing).toContain("<DitherField");
    expect(landing).not.toContain("LongExposureField");
  });

  it("has a mark for every door, with no brand names drawn as text", () => {
    for (const door of LANDING_DOORS.items) expect(AGENT_MARK_NAMES, door.name).toContain(door.name);
    expect(landing).toContain("sr-only");
  });

  it("only moves things in the no-preference media block", () => {
    const uses = [...css.matchAll(/animation: dk-(resolve|sweep)/g)];
    expect(uses.length).toBeGreaterThan(0);
    for (const use of uses) {
      const before = css.slice(0, use.index);
      expect(before.lastIndexOf("@media (prefers-reduced-motion: no-preference)")).toBeGreaterThan(before.lastIndexOf("\n}\n\n@"));
    }
  });
});
