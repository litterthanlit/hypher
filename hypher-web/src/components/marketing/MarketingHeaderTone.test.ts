import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toneFor, watchHeaderTone } from "./MarketingHeaderTone";

const source = readFileSync(path.resolve(__dirname, "./MarketingHeaderTone.tsx"), "utf8");

describe("toneFor", () => {
  it("is clear while the hero is under the header, and solid once it has gone", () => {
    expect(toneFor(true)).toBe("clear");
    expect(toneFor(false)).toBe("solid");
  });
});

/** A header and a hero as the tone logic sees them: a dataset, attributes, and where the hero's bottom edge is. */
function fakes(heroBottom: number) {
  const attributes = new Map<string, string>();
  const header = {
    dataset: { tone: "clear" } as Record<string, string>,
    getBoundingClientRect: () => ({ height: 65 }),
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    removeAttribute: (name: string) => void attributes.delete(name),
  };
  const hero = { getBoundingClientRect: () => ({ bottom: heroBottom }) };
  return { header: header as unknown as HTMLElement, hero: hero as unknown as HTMLElement, attributes, dataset: header.dataset };
}

describe("watchHeaderTone", () => {
  const observers: { callback: IntersectionObserverCallback; options: IntersectionObserverInit | undefined; target: unknown; disconnected: boolean }[] = [];
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 1;

  beforeEach(() => {
    observers.length = 0;
    frames.clear();
    nextFrame = 1;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        record: (typeof observers)[number];
        constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
          this.record = { callback, options, target: null, disconnected: false };
          observers.push(this.record);
        }
        observe(target: unknown) {
          this.record.target = target;
        }
        disconnect() {
          this.record.disconnected = true;
        }
      },
    );
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.set(nextFrame, callback);
      return nextFrame++;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => void frames.delete(id));
  });
  afterEach(() => vi.unstubAllGlobals());

  const flushFrame = () => {
    const [id, callback] = [...frames][0];
    frames.delete(id);
    callback(0);
  };
  const report = (record: (typeof observers)[number], isIntersecting: boolean) =>
    record.callback([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);

  it("watches the hero with one observer: the window's top moved down by the header's height, no threshold but 0", () => {
    const { header, hero } = fakes(900);
    watchHeaderTone(header, hero);
    expect(observers).toHaveLength(1);
    expect(observers[0].target).toBe(hero);
    // The root is the window; the hero stops intersecting what is left once its bottom reaches the header's bottom edge, 65px down.
    expect(observers[0].options).toEqual({ root: null, rootMargin: "-65px 0px 0px 0px", threshold: 0 });
  });

  it("sets the right tone at once, from where the hero is: clear at the top, solid when the page opens below the hero", () => {
    const top = fakes(900);
    watchHeaderTone(top.header, top.hero);
    expect(top.dataset.tone).toBe("clear");

    // A reload part-way down, or a restored scroll position: the hero's bottom edge is above the header's (an edge on it still counts as under).
    const down = fakes(-400);
    watchHeaderTone(down.header, down.hero);
    expect(down.dataset.tone).toBe("solid");
    const justPast = fakes(64);
    watchHeaderTone(justPast.header, justPast.hero);
    expect(justPast.dataset.tone).toBe("solid");
    const touching = fakes(65);
    watchHeaderTone(touching.header, touching.hero);
    expect(touching.dataset.tone).toBe("clear");
  });

  it("follows the observer after that, both ways, and writes the attribute only when it changes", () => {
    const { header, hero, dataset } = fakes(900);
    const writes: string[] = [];
    let tone = dataset.tone;
    Object.defineProperty(dataset, "tone", { get: () => tone, set: (value: string) => (writes.push(value), (tone = value)), configurable: true });
    watchHeaderTone(header, hero);
    expect(writes).toEqual([]); // the server rendered "clear" and the hero is at the top: nothing to write
    report(observers[0], false);
    expect(dataset.tone).toBe("solid");
    report(observers[0], false);
    report(observers[0], true);
    expect(dataset.tone).toBe("clear");
    expect(writes).toEqual(["solid", "clear"]);
    // Entries can come batched: the last one is the latest.
    observers[0].callback([{ isIntersecting: true }, { isIntersecting: false }] as IntersectionObserverEntry[], {} as IntersectionObserver);
    expect(dataset.tone).toBe("solid");
  });

  it("turns the transitions on two frames later, so the first tone is set without a fade", () => {
    const { header, hero, attributes } = fakes(-400);
    watchHeaderTone(header, hero);
    expect(attributes.has("data-tone-ready")).toBe(false);
    flushFrame();
    expect(attributes.has("data-tone-ready")).toBe(false);
    flushFrame();
    expect(attributes.get("data-tone-ready")).toBe("");
  });

  it("is solid if the browser has no IntersectionObserver, or the page has no hero", () => {
    vi.unstubAllGlobals();
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    const none = fakes(900);
    watchHeaderTone(none.header, none.hero);
    expect(none.dataset.tone).toBe("solid");
    vi.stubGlobal("IntersectionObserver", class {});
    const noHero = fakes(900);
    watchHeaderTone(noHero.header, null);
    expect(noHero.dataset.tone).toBe("solid");
  });

  it("cleans up: the observer is disconnected, pending frames are cancelled and the transitions are off again", () => {
    const { header, hero, attributes } = fakes(900);
    const stop = watchHeaderTone(header, hero);
    flushFrame();
    flushFrame();
    expect(attributes.has("data-tone-ready")).toBe(true);
    stop();
    expect(observers[0].disconnected).toBe(true);
    expect(attributes.has("data-tone-ready")).toBe(false);

    const early = fakes(900);
    const stopEarly = watchHeaderTone(early.header, early.hero);
    expect(frames.size).toBe(1);
    stopEarly();
    expect(frames.size).toBe(0);
  });
});

describe("the tone's mechanism, in its source", () => {
  it("uses an observer and no scroll listener, and measures nothing on scroll", () => {
    expect(source).toContain("new IntersectionObserver(");
    expect(source).not.toMatch(/addEventListener\(\s*["'](?:scroll|resize|wheel|touchmove)/);
    expect(source).not.toMatch(/\bonscroll\b|scrollY|pageYOffset|offsetTop|setInterval|setTimeout/);
    // The one measure of the header and the hero is on mount (above the callback), never inside it.
    const callback = source.slice(source.indexOf("(entries) => {"), source.indexOf("{ root: null"));
    expect(callback).not.toMatch(/getBoundingClientRect|offsetHeight|clientHeight|getComputedStyle/);
  });

  it("is a client component that renders nothing, and finds the hero by its data attribute", () => {
    expect(source.startsWith('"use client";')).toBe(true);
    expect(source).toContain("return null;");
    expect(source).toContain('"[data-header-overlay]"');
    expect(source).toContain('".marketing-header[data-overlay]"');
    expect(source).toContain("return watchHeaderTone(");
  });
});
