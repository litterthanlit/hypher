import { describe, expect, it } from "vitest";
import { mayFocusNote } from "./noteFocus";

const returning = { choosingProject: false, firstRun: false, projectsLoaded: true, noteSaved: false, focusElsewhere: false };
const firstRun = { ...returning, firstRun: true };

describe("the cursor on the home page", () => {
  it("starts in the note box for a returning person, once their projects are known", () => {
    expect(mayFocusNote(returning)).toBe(true);
    expect(mayFocusNote({ ...returning, projectsLoaded: false })).toBe(false);
  });

  it("stays out of the note box on the first run, and comes back after a save", () => {
    expect(mayFocusNote(firstRun)).toBe(false);
    expect(mayFocusNote({ ...firstRun, noteSaved: true, choosingProject: true })).toBe(false);
    expect(mayFocusNote({ ...firstRun, noteSaved: true })).toBe(true);
  });

  it("never leaves an open dialog or another field", () => {
    expect(mayFocusNote({ ...returning, focusElsewhere: true })).toBe(false);
    expect(mayFocusNote({ ...firstRun, noteSaved: true, focusElsewhere: true })).toBe(false);
  });
});
