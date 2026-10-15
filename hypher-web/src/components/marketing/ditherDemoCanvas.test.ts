import { describe, expect, it } from "vitest";
import { parseInk } from "./ditherDemoCanvas";

describe("parseInk", () => {
  it("reads the page ink in the forms a custom property can hold", () => {
    expect(parseInk("#000000")).toEqual([0, 0, 0]);
    expect(parseInk(" #111 ")).toEqual([17, 17, 17]);
    expect(parseInk("rgb(12, 12, 14)")).toEqual([12, 12, 14]);
    expect(parseInk("rgba(10 20 30 / 0.5)")).toEqual([10, 20, 30]);
  });

  it("gives up on anything else, so the caller can fall back", () => {
    expect(parseInk("")).toBeNull();
    expect(parseInk("var(--x)")).toBeNull();
    expect(parseInk("black")).toBeNull();
  });
});
