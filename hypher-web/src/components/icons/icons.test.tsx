import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { loadIconSources, main, parsePathData, renderModule, validateIconSource } from "../../../tools/icons/build-icons.mjs";
import { LARGE_GRID_MIN as BUILD_LARGE_GRID_MIN, exportName } from "../../../tools/icons/grid.mjs";
import { renderPreview } from "../../../tools/icons/preview.mjs";
import * as icons from "./index";
import { LARGE_GRID_MIN, createIcon, type IconProps } from "./index";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const ROOT_16 =
  'xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" fill-rule="evenodd"';
const ROOT_24 =
  'xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd"';

const svg = (body: string, root = ROOT_16) => `<svg ${root}>\n${body}\n</svg>\n`;
const check16 = (body: string, root = ROOT_16, file = "icons/16/test.svg") =>
  validateIconSource(svg(body, root), { grid: 16, file });
const check24 = (body: string, root = ROOT_24, file = "icons/24/test.svg") =>
  validateIconSource(svg(body, root), { grid: 24, file });
const messages = (result: { errors: string[] }) => result.errors.join("\n");

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A throwaway app root with the given files, e.g. { "icons/16/dot.svg": "<svg…" }. */
function tempRoot(files: Record<string, string>) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-icons-"));
  tempDirs.push(root);
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}

/** A lens (circle) and a cut handle (path), solid. */
const SEARCH = svg('<circle cx="7" cy="7" r="5.5"/>\n<path d="M10.5 12.25L12.25 10.5L14.5 12.75L12.75 14.5Z"/>');
const PLUS = svg('<path d="M7 2H9V7H14V9H9V14H7V9H2V7H7Z"/>');
const PLUS_24 = svg('<path d="M10.5 3H13.5V10.5H21V13.5H13.5V21H10.5V13.5H3V10.5H10.5Z"/>', ROOT_24);
const UPLOAD_24 = svg('<path d="M10.5 3H13.5V13.5H10.5Z"/>', ROOT_24);

function captureIo() {
  const logs: string[] = [];
  const errors: string[] = [];
  return { logs, errors, io: { log: (line: string) => logs.push(line), error: (line: string) => errors.push(line) } };
}

describe("real icon sources", () => {
  const sources = loadIconSources(webRoot);

  it("all validate against docs/icons.md", () => {
    expect(sources.errors).toEqual([]);
    expect(sources.icons.length).toBeGreaterThan(0);
  });

  it("generated.tsx is in sync with them (npm run icons:check)", () => {
    const generated = readFileSync(path.join(webRoot, "src/components/icons/generated.tsx"), "utf8");
    // On failure the diff is the whole file; the fix is always `npm run icons`.
    expect(generated === renderModule(sources.icons), "generated.tsx is stale: run `npm run icons`").toBe(true);
  });

  it("exports one component per source icon, named from the file name", () => {
    const exported = icons as unknown as Record<string, ComponentType<IconProps> | undefined>;
    for (const icon of sources.icons) {
      const name = exportName(icon.name);
      const Component = exported[name];
      expect(Component, `${name} is exported`).toBeDefined();
      if (!Component) continue;
      expect(Component.displayName).toBe(name);
      expect(renderToStaticMarkup(<Component />)).toContain(`data-icon="${icon.name}"`);
    }
  });

  it("keeps the large-grid threshold the same in tools/icons/grid.mjs and the component", () => {
    expect(BUILD_LARGE_GRID_MIN).toBe(LARGE_GRID_MIN);
  });
});

describe("validateIconSource", () => {
  it("accepts the example file from docs/icons.md verbatim", () => {
    const doc = readFileSync(path.join(webRoot, "docs/icons.md"), "utf8");
    const example = /```svg\n([\s\S]*?)```/.exec(doc)?.[1];
    expect(example, "docs/icons.md has an svg example").toBeTruthy();
    const result = validateIconSource(example as string, { grid: 16, file: "icons/16/folder.svg" });
    expect(result.errors).toEqual([]);
    const d = /\sd="([^"]*)"/.exec(example as string)?.[1];
    expect(d, "the example has a path").toBeTruthy();
    expect(result.nodes).toEqual([["path", { d }]]);
  });

  it("accepts a 24 grid drawing, a rect with rx, a circle, and a path with arcs and a hole", () => {
    expect(check24('<path d="M10.5 3H13.5V13.5H10.5Z"/>').errors).toEqual([]);
    const result = check16(
      [
        '<rect x="2" y="3.5" width="12" height="9" rx="0.75"/>',
        '<circle cx="8" cy="8" r="1.125"/>',
        '<path d="M1 6.75A0.75 0.75 0 0 1 1.75 6H14.25A0.75 0.75 0 0 1 15 6.75V13A0.75 0.75 0 0 1 14.25 13.75H1.75A0.75 0.75 0 0 1 1 13ZM4 8H12V10H4Z"/>',
      ].join("\n"),
    );
    expect(result.errors).toEqual([]);
    expect(result.nodes).toHaveLength(3);
    expect(result.nodes[0]).toEqual(["rect", { x: 2, y: 3.5, width: 12, height: 9, rx: 0.75 }]);
    expect(result.nodes[1]).toEqual(["circle", { cx: 8, cy: 8, r: 1.125 }]);
  });

  it("lets ink reach the padding line itself, and no further", () => {
    expect(check16('<path d="M1 1H15V15H1Z"/>').errors).toEqual([]);
    expect(check16('<rect x="1" y="1" width="14" height="14"/>').errors).toEqual([]);
    expect(check16('<circle cx="8" cy="8" r="7"/>').errors).toEqual([]);
    expect(check24('<rect x="1.5" y="1.5" width="21" height="21"/>').errors).toEqual([]);
  });

  it("rejects a root that is not solid: the wrong fill, the wrong fill-rule, the wrong viewBox, extra attributes", () => {
    const outline = check16('<path d="M3 3H13V13H3Z"/>', ROOT_16.replace('fill="currentColor"', 'fill="none"'));
    expect(messages(outline)).toContain('<svg> fill must be "currentColor" on the 16 grid (found "none")');
    const nonzero = check16('<path d="M3 3H13V13H3Z"/>', ROOT_16.replace("evenodd", "nonzero"));
    expect(messages(nonzero)).toContain('<svg> fill-rule must be "evenodd"');
    const extra = check16('<path d="M3 3H13V13H3Z"/>', `${ROOT_16} class="icon"`);
    expect(messages(extra)).toContain('<svg> has unexpected attribute "class"');
    const wrongViewBox = check16('<path d="M3 3H13V13H3Z"/>', ROOT_16.replace('viewBox="0 0 16 16"', 'viewBox="0 0 24 24"'));
    expect(messages(wrongViewBox)).toContain('viewBox must be "0 0 16 16"');
    expect(messages(check24('<path d="M3 3H21V21H3Z"/>', ROOT_16))).toContain('width must be "24" on the 24 grid');
  });

  it("rejects a stroke attribute on the root", () => {
    for (const stroke of ['stroke="currentColor"', 'stroke-width="1.25"', 'stroke-linecap="round"']) {
      const result = check16('<path d="M3 3H13V13H3Z"/>', `${ROOT_16} ${stroke}`);
      const name = stroke.split("=")[0];
      expect(messages(result), stroke).toContain(`<svg> has "${name}": the set is solid, so stroke attributes are not allowed anywhere`);
    }
  });

  it("rejects a missing fill-rule", () => {
    const result = check16('<path d="M3 3H13V13H3Z"/>', ROOT_16.replace(' fill-rule="evenodd"', ""));
    expect(messages(result)).toContain('<svg> is missing fill-rule="evenodd"');
  });

  it("rejects fill, fill-rule, and stroke on a child", () => {
    const fill = check16('<path d="M3 3H13V13H3Z" fill="currentColor"/>');
    expect(messages(fill)).toContain('<path> #1: attribute "fill" is not allowed on <path>');
    const rule = check16('<path d="M3 3H13V13H3Z" fill-rule="nonzero"/>');
    expect(messages(rule)).toContain('attribute "fill-rule" is not allowed on <path>');
    const stroke = check16('<circle cx="8" cy="8" r="3" stroke="none"/>');
    expect(messages(stroke)).toContain('attribute "stroke" is not allowed on <circle>');
    const width = check16('<rect x="3" y="3" width="10" height="10" stroke-width="1"/>');
    expect(messages(width)).toContain('attribute "stroke-width" is not allowed on <rect>');
    // The old dot pair is gone with the outline set.
    expect(check16('<circle cx="8" cy="8" r="1" fill="currentColor" stroke="none"/>').errors).toHaveLength(2);
  });

  it("rejects a line or polyline, since nothing is stroked", () => {
    const line = check16('<line x1="3" y1="8" x2="13" y2="8"/>');
    expect(messages(line)).toContain("<line> #1: <line> is not allowed; children are <path>, <circle>, <rect> only");
    expect(messages(check16('<polyline points="3 3 8 8 13 3"/>'))).toContain("<polyline> is not allowed");
  });

  it("rejects a transform", () => {
    const result = check16('<path d="M3 3H13V13H3Z" transform="rotate(10)"/>');
    expect(messages(result)).toContain('<path> #1: attribute "transform" is not allowed on <path>');
  });

  it("rejects a <g> group, and still checks what is inside it", () => {
    const result = check16('<g>\n<path d="M3 3H13V13H3Z"/>\n</g>');
    expect(messages(result)).toContain("<g> #1: <g> is not allowed");
    expect(messages(result)).not.toContain("unexpected closing tag </g>");
    const inner = check16('<g><path d="M0 8H13V13H0Z"/></g>');
    expect(messages(inner)).toContain("<g> is not allowed");
    expect(messages(inner)).toContain("outside 1–15");
  });

  it("rejects circle and rect numbers off the 0.125 grid", () => {
    expect(messages(check16('<rect x="2.1" y="3" width="10" height="9"/>'))).toContain('<rect> #1: x="2.1" is off the 0.125 grid');
    expect(messages(check16('<circle cx="7.1" cy="7" r="5"/>'))).toContain('<circle> #1: cx="7.1" is off the 0.125 grid');
    expect(messages(check16('<rect x="2" y="3" width="10" height="9" rx="0.3"/>'))).toContain('rx="0.3" is off the 0.125 grid');
    expect(messages(check16('<circle cx="8" cy="8" r="2.0625"/>'))).toContain('r="2.0625" has more than 3 decimals');
    // An eighth is on the grid; a quarter is a multiple of it.
    expect(check16('<rect x="2.125" y="3.25" width="10.375" height="9" rx="0.375"/>').errors).toEqual([]);
  });

  it("rejects a path point outside the padding and names it", () => {
    const result = check16('<path d="M0.5 8H14V13Z"/>');
    expect(messages(result)).toContain("d: point outside 1–15: (0.5, 8) from M");
    expect(messages(check16('<path d="M3 8L15.25 8L8 13Z"/>'))).toContain("d: point outside 1–15: (15.25, 8) from L");
    // A control point counts, an arc is checked at its endpoint only.
    expect(messages(check16('<path d="M3 8C3 2 20 2 13 8Z"/>'))).toContain("(20, 2) from C control 2");
    expect(check16('<path d="M3 8A5 5 0 0 1 13 8Z"/>').errors).toEqual([]);
    // 24 grid: the padding is 1.5–22.5.
    expect(messages(check24('<path d="M1 12H20V18Z"/>'))).toContain("outside 1.5–22.5");
    expect(check24('<path d="M1.5 12H22.5V18Z"/>').errors).toEqual([]);
  });

  it("rejects circles and rects whose ink would cross the padding", () => {
    expect(messages(check16('<circle cx="8" cy="8" r="7.5"/>'))).toContain("cx - r = 0.5 is outside 1–15");
    expect(messages(check16('<circle cx="14" cy="8" r="2"/>'))).toContain("cx + r = 16 is outside 1–15");
    expect(check16('<circle cx="8" cy="8" r="6.5"/>').errors).toEqual([]);
    expect(messages(check16('<rect x="2" y="2" width="13.5" height="9"/>'))).toContain("x + width = 15.5 is outside 1–15");
    expect(messages(check16('<rect x="0.875" y="2" width="9" height="9"/>'))).toContain("x = 0.875 is outside 1–15");
    expect(messages(check16('<rect x="2" y="2" width="9" height="13.25"/>'))).toContain("y + height = 15.25 is outside 1–15");
    expect(messages(check24('<circle cx="12" cy="12" r="11"/>'))).toContain("cx - r = 1 is outside 1.5–22.5");
  });

  it("rejects an unknown attribute", () => {
    const result = check16('<circle cx="8" cy="8" r="3" id="lens" class="a" style="fill:red"/>');
    for (const name of ["id", "class", "style"]) expect(messages(result)).toContain(`attribute "${name}" is not allowed on <circle>`);
    expect(messages(check16('<rect x="3" y="3" width="10" height="10" x1="2"/>'))).toContain('attribute "x1" is not allowed on <rect>');
  });

  it("rejects unknown elements, comments, text, and non-self-closing shapes", () => {
    expect(messages(check16('<text>hi</text>'))).toContain("<text> #1: <text> is not allowed");
    expect(messages(check16('<!-- lens -->\n<path d="M3 3H13V13H3Z"/>'))).toContain("comments are not allowed");
    expect(messages(check16('<path d="M3 3H13V13H3Z"/>\nhello'))).toContain('text content is not allowed (found "hello")');
    expect(messages(check16('<path d="M3 3H13V13H3Z"></path>'))).toContain("<path> must be self-closing");
    expect(messages(check16(""))).toContain("the icon has no shapes");
    expect(messages(validateIconSource('<?xml version="1.0"?>' + svg('<path d="M3 3H13V13H3Z"/>'), { grid: 16, file: "a.svg" }))).toContain(
      "XML declarations",
    );
    // Names that exist on every object are still unknown elements.
    expect(messages(check16('<constructor/>'))).toContain("<constructor> is not allowed");
  });

  it("rejects missing geometry and non-numeric values", () => {
    expect(messages(check16('<circle cx="8" cy="8"/>'))).toContain('missing attribute "r"');
    expect(messages(check16('<circle cx="8px" cy="8" r="3"/>'))).toContain('cx="8px" is not a plain number');
    expect(messages(check16('<path/>'))).toContain('missing attribute "d"');
    expect(messages(check16('<rect x="3" y="3" width="0" height="4"/>'))).toContain("width must be greater than 0");
  });

  it("limits path numbers to 3 decimals", () => {
    expect(messages(check16('<path d="M3 8H12.3456V13Z"/>'))).toContain('"12.3456" has more than 3 decimals');
    expect(check16('<path d="M3 8H12.345V13Z"/>').errors).toEqual([]);
  });

  it("rejects file names that are not kebab-case", () => {
    for (const file of ["icons/16/SearchLens.svg", "icons/16/search_lens.svg", "icons/16/search lens.svg", "icons/16/3d.svg"]) {
      const result = check16('<path d="M3 3H13V13H3Z"/>', ROOT_16, file);
      expect(messages(result), file).toContain("must be kebab-case");
      expect(messages(result), file).toContain(file);
    }
    expect(check16('<path d="M3 3H13V13H3Z"/>', ROOT_16, "icons/16/chevron-left.svg").errors).toEqual([]);
  });

  it("collects every error, each with the file name", () => {
    const result = check16(
      [
        '<g><circle cx="7.1" cy="7" r="5" id="a"/></g>',
        '<path d="M0.5 8H14" transform="scale(2)"/>',
        '<circle cx="8" cy="8" r="1" fill="currentColor"/>',
      ].join("\n"),
      ROOT_16.replace("evenodd", "nonzero"),
    );
    expect(result.nodes).toEqual([]);
    expect(result.errors.length).toBeGreaterThanOrEqual(7);
    for (const error of result.errors) expect(error.startsWith("icons/16/test.svg: ")).toBe(true);
  });
});

describe("loadIconSources", () => {
  it("rejects a 24 drawing without a 16 drawing", () => {
    const root = tempRoot({ "icons/16/plus.svg": PLUS, "icons/24/upload.svg": UPLOAD_24 });
    const { errors } = loadIconSources(root);
    expect(errors).toEqual([
      "icons/24/upload.svg: no matching icons/16/upload.svg; every icon needs a 16 drawing, and a 24 drawing only adds to it",
    ]);
  });

  it("pairs 24 drawings with their 16 drawing, sorts by name, and keeps explorations out of icons", () => {
    const root = tempRoot({
      "icons/16/search.svg": SEARCH,
      "icons/16/plus.svg": PLUS,
      "icons/24/plus.svg": PLUS_24,
      "icons/explorations/16/dump.svg": PLUS,
    });
    const sources = loadIconSources(root);
    expect(sources.errors).toEqual([]);
    expect(sources.icons.map((icon) => icon.name)).toEqual(["plus", "search"]);
    expect(sources.icons[0][24]).toBeDefined();
    expect(sources.icons[1][24]).toBeUndefined();
    expect(sources.explorations.map((icon) => icon.name)).toEqual(["dump"]);
  });

  it("validates explorations by the same rules", () => {
    const root = tempRoot({
      "icons/16/plus.svg": PLUS,
      "icons/explorations/16/dump.svg": svg('<path d="M0 8H13V13Z"/>'),
    });
    expect(loadIconSources(root).errors.join("\n")).toContain("icons/explorations/16/dump.svg: <path> #1: d: point outside");
  });

  it("reports a missing or empty required folder, and stray files", () => {
    expect(loadIconSources(tempRoot({})).errors).toEqual(["icons/16: directory is missing"]);
    const stray = loadIconSources(tempRoot({ "icons/16/plus.svg": PLUS, "icons/16/notes.txt": "x", "icons/16/.DS_Store": "x" }));
    expect(stray.errors).toEqual(["icons/16/notes.txt: only .svg drawings belong in this folder"]);
  });

  it("reports errors from every file, not just the first", () => {
    const bad = svg('<path d="M0.5 8H13V13Z"/>');
    const root = tempRoot({ "icons/16/a-one.svg": bad, "icons/16/b-two.svg": bad, "icons/16/plus.svg": PLUS });
    const { errors } = loadIconSources(root);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain("icons/16/a-one.svg");
    expect(errors[1]).toContain("icons/16/b-two.svg");
  });
});

describe("parsePathData", () => {
  const bounds = (d: string) => {
    const { points, errors } = parsePathData(d);
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    return { errors, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], points };
  };

  it("resolves relative commands, H/V, implicit repeats, and close, to a known bounding box", () => {
    // M2 2 → h4 (6,2) → v3 (6,5) → l1 1 (7,6) → implicit l 2 0 (9,6) → H12 (12,6) → V4 (12,4) → z
    const { errors, box, points } = bounds("M2 2 h4 v3 l1 1 2 0 H12 V4 z");
    expect(errors).toEqual([]);
    expect(points.map((p) => [p.x, p.y])).toEqual([[2, 2], [6, 2], [6, 5], [7, 6], [9, 6], [12, 6], [12, 4]]);
    expect(box).toEqual([2, 2, 12, 6]);
  });

  it("treats extra pairs after M as lineto, and after m as relative lineto", () => {
    expect(bounds("M1 1 3 3 5 2").points.map((p) => [p.x, p.y])).toEqual([[1, 1], [3, 3], [5, 2]]);
    expect(bounds("m1 1 2 2 2 -1").points.map((p) => [p.x, p.y])).toEqual([[1, 1], [3, 3], [5, 2]]);
  });

  it("resolves relative curves from the current point, segment by segment", () => {
    // Second c starts from the end of the first: (5,5), so its end is (8,6).
    const { points, errors } = bounds("M2 2 c1 0 2 1 3 3 1 0 2 -1 3 1");
    expect(errors).toEqual([]);
    expect(points.map((p) => [p.x, p.y])).toEqual([[2, 2], [3, 2], [4, 3], [5, 5], [6, 5], [7, 4], [8, 6]]);
  });

  it("includes the reflected control point of S and T", () => {
    const smooth = bounds("M2 2C3 2 4 3 4 4S5 6 6 6").points;
    expect(smooth.map((p) => [p.x, p.y])).toEqual([[2, 2], [3, 2], [4, 3], [4, 4], [4, 5], [5, 6], [6, 6]]);
    const quad = bounds("M2 8Q4 4 6 8T10 8").points;
    expect(quad.map((p) => [p.x, p.y])).toEqual([[2, 8], [4, 4], [6, 8], [8, 12], [10, 8]]);
  });

  it("reads arc endpoints only, including flags written without separators", () => {
    expect(bounds("M2 2a2 2 0 014 4").points.map((p) => [p.x, p.y])).toEqual([[2, 2], [6, 6]]);
    expect(bounds("M2 2A2 2 0 0 1 6 6").points).toHaveLength(2);
  });

  it("reports malformed data", () => {
    expect(parsePathData("L2 2").errors).toEqual(["path data must start with M"]);
    expect(parsePathData("M2 2 X").errors[0]).toContain('unexpected "X"');
    expect(parsePathData("M2").errors[0]).toContain("expected a number");
    expect(parsePathData("M2 2 L3").errors[0]).toContain("expected a number");
    expect(parsePathData("M2 2 A1 1 0 2 1 4 4").errors[0]).toContain("arc flag");
    expect(parsePathData("").errors).toEqual(["path data is empty"]);
    expect(parsePathData("M2 2 Z 3 3").errors[0]).toContain("unexpected");
  });
});

describe("renderModule", () => {
  it("writes the header, a sorted export per icon, and a 24 key only when one exists", () => {
    const text = renderModule([
      { name: "search", 16: [["circle", { cx: 7, cy: 7, r: 5 }], ["path", { d: "M10.75 10.75 14 14" }]] },
      {
        name: "chevron-left",
        16: [["path", { d: "M10 3L5 8L10 13" }]],
        24: [["path", { d: "M15 4L7 12L15 20" }]],
      },
    ]);
    expect(text.startsWith("// Generated by tools/icons/build-icons.mjs from icons/. Do not edit. Run `npm run icons`.\n")).toBe(true);
    expect(text).toContain('import { createIcon } from "./createIcon";');
    expect(text.indexOf("ChevronLeftIcon")).toBeLessThan(text.indexOf("SearchIcon"));
    expect(text).toContain(
      [
        'export const SearchIcon = createIcon("search", {',
        "  16: [",
        '    ["circle", { cx: 7, cy: 7, r: 5 }],',
        '    ["path", { d: "M10.75 10.75 14 14" }],',
        "  ],",
        "});",
      ].join("\n"),
    );
    expect(text).toContain("  24: [\n");
    expect(text.match(/ 24: \[/g)).toHaveLength(1);
    expect(text.endsWith("});\n")).toBe(true);
  });

  it("is deterministic, whatever order the icons arrive in", () => {
    const a = { name: "a-icon", 16: [["path", { d: "M3 8H13" }]] } as const;
    const b = { name: "b-icon", 16: [["circle", { cx: 8, cy: 8, r: 3 }]] } as const;
    expect(renderModule([a, b])).toBe(renderModule([b, a]));
    expect(renderModule([a, b])).toContain('["circle", { cx: 8, cy: 8, r: 3 }]');
  });
});

describe("build-icons CLI", () => {
  const sources = { "icons/16/search.svg": SEARCH, "icons/16/plus.svg": PLUS, "icons/24/plus.svg": PLUS_24 };
  const generated = (root: string) => path.join(root, "src/components/icons/generated.tsx");

  it("writes generated.tsx, then --check passes until a source changes", () => {
    const root = tempRoot(sources);
    const write = captureIo();
    expect(main(["--root", root], write.io)).toBe(0);
    expect(write.logs).toHaveLength(1);
    expect(write.logs[0]).toContain("2 on the 16 grid, 1 on the 24 grid, 0 explorations");
    expect(readFileSync(generated(root), "utf8")).toContain("export const SearchIcon");

    const ok = captureIo();
    expect(main(["--check", "--root", root], ok.io)).toBe(0);
    expect(ok.logs[0]).toContain("is up to date");

    writeFileSync(path.join(root, "icons/16/plus.svg"), svg('<path d="M7.25 2H8.75V7.25H14V8.75H8.75V14H7.25V8.75H2V7.25H7.25Z"/>'));
    const stale = captureIo();
    expect(main(["--check", "--root", root], stale.io)).toBe(1);
    expect(stale.errors.join("\n")).toContain("is out of date. Run `npm run icons`.");
  });

  it("--check fails when generated.tsx is missing", () => {
    const run = captureIo();
    expect(main(["--check", "--root", tempRoot(sources)], run.io)).toBe(1);
    expect(run.errors.join("\n")).toContain("is missing");
  });

  it("lists every error, exits 1, and writes nothing", () => {
    const root = tempRoot({
      "icons/16/a-one.svg": svg('<path d="M0.5 8H13V13Z"/>'),
      "icons/16/b-two.svg": svg('<circle cx="7.1" cy="7" r="5"/>'),
      "icons/24/c-three.svg": UPLOAD_24,
    });
    const preview = path.join(root, "preview.html");
    const run = captureIo();
    expect(main(["--root", root, "--preview", preview], run.io)).toBe(1);
    expect(run.errors[0]).toContain("3 icon errors; nothing was written");
    expect(run.errors.join("\n")).toContain("icons/16/a-one.svg");
    expect(run.errors.join("\n")).toContain("icons/16/b-two.svg");
    expect(run.errors.join("\n")).toContain("icons/24/c-three.svg");
    expect(() => readFileSync(generated(root))).toThrow();
    expect(() => readFileSync(preview)).toThrow();
  });

  it("--preview alone writes the sheet only; with --write it does both", () => {
    const root = tempRoot(sources);
    const preview = path.join(root, "out/preview.html");
    expect(main(["--root", root, "--preview", preview], captureIo().io)).toBe(0);
    expect(readFileSync(preview, "utf8").startsWith("<title>Hypher Icons</title>\n")).toBe(true);
    expect(() => readFileSync(generated(root))).toThrow();
    expect(main(["--root", root, "--write", "--preview", preview], captureIo().io)).toBe(0);
    expect(readFileSync(generated(root), "utf8")).toContain("PlusIcon");
  });

  it("rejects unknown flags and conflicting modes", () => {
    const run = captureIo();
    expect(main(["--bogus"], run.io)).toBe(2);
    expect(main(["--check", "--write"], run.io)).toBe(2);
    expect(main(["--preview"], run.io)).toBe(2);
  });
});

describe("renderPreview", () => {
  const chevron = [["path", { d: "M2.5 5.5L4 4L8 8L12 4L13.5 5.5L8 11Z" }]] as const;
  const html = renderPreview({
    icons: [
      { name: "upload", 16: [["path", { d: "M7 2H9V9H7Z" }]], 24: [["path", { d: "M10.5 3H13.5V13.5H10.5Z" }]] },
      { name: "chevron-down", 16: chevron },
      { name: "folder", 16: [["path", { d: "M1 4H15V13H1Z" }]] },
      { name: "search", 16: [["circle", { cx: 7, cy: 7, r: 5.5 }], ["path", { d: "M10.5 12.25L12.25 10.5L14.5 12.75L12.75 14.5Z" }]] },
    ],
    explorations: [{ name: "handoff", 16: [["path", { d: "M3 7H9V4L13 8L9 12V9H3Z" }]] }],
  });

  it("is a fragment the host can wrap: title, viewport meta, fonts, style first; no document tags", () => {
    const lines = html.split("\n");
    expect(lines[0]).toBe("<title>Hypher Icons</title>");
    expect(lines[1]).toBe('<meta name="claude:viewport-fit-sides" content="cover">');
    expect(lines[2]).toMatch(/^<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2\?/);
    expect(lines[2]).toContain("Geist+Mono:wght@400");
    expect(lines[2]).toContain("Inter:opsz,wght@14..32,400;14..32,500");
    expect(lines[3].startsWith("<style>")).toBe(true);
    expect(html).not.toMatch(/<!doctype|<html[\s>]|<head[\s>]|<body[\s>]/i);
    expect(html.indexOf("<script>")).toBeGreaterThan(html.indexOf('<div class="sheet">'));
  });

  it("loads nothing but the Google Fonts stylesheet", () => {
    const urls = html.match(/https?:\/\/[^\s"')]+/g) ?? [];
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(url).toMatch(/^https:\/\/fonts\.googleapis\.com\//);
    expect(html).not.toMatch(/<img|<iframe|url\(["']?https?:|@import/);
  });

  it("keeps colors in :root tokens, sets the field on body, and pads the gutters with the safe area", () => {
    const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
    const outsideRoot = css.replace(/:root\s*\{[^}]*\}/, "");
    expect(outsideRoot).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    expect(css).toMatch(/body\s*\{[^}]*background:\s*var\(--field\);[^}]*color:\s*var\(--ink\)/);
    expect(css).toContain("padding-left: max(16px, env(safe-area-inset-left, 0px));");
    expect(css).toContain("padding-right: max(16px, env(safe-area-inset-right, 0px));");
    expect(css).toContain("prefers-reduced-motion");
    expect(css).toContain(":focus-visible");
  });

  it("has the sections in order, with the facts and the real icons", () => {
    const order = ["In the app", "Sizes", "Construction", "On ink", "Explorations"].map((title) => html.indexOf(`>${title}</h2>`));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain(">Hypher Icons</h1>");
    expect(html).toContain("<li>4 icons</li>");
    expect(html).toContain("<li>16 grid · cut 1.25 · bar 2</li>");
    expect(html).toContain("<li>24 grid · cut 1.75 · bar 3</li>");
    expect(html).toContain("A solid icon set");
    expect(html).toContain("<li>1 exploration</li>");
    expect(html).toContain("UploadIcon");
    expect(html).toContain("ChevronDownIcon");
    expect(html).toContain("Drop files to create artifacts");
    expect(html).toContain("handoff.svg");
    expect(html).toContain("Not in the app");
  });

  it("marks the sizes that use the 24 drawing, and draws the 32px upload from it", () => {
    expect(html).toContain('title="Uses the 24 drawing"');
    expect(html.match(/title="Uses the 24 drawing"/g)).toHaveLength(1);
    // Every size column reserves the badge row, so all cards lay out the same.
    expect(html.match(/class="badge-slot"/g)).toHaveLength(4 * 5);
    expect(html).toContain('width="32" height="32" viewBox="0 0 24 24"');
  });

  it("gives the keyline toggle a real button with aria-pressed, and draws every keyline as an ink box", () => {
    expect(html).toMatch(/<button type="button" class="toggle" data-keylines-toggle aria-pressed="true">/);
    for (const name of ["padding", "square", "circle", "horizontal", "vertical"]) expect(html).toContain(`k k-${name}`);
    // 16 grid, from docs/icons.md "Keylines".
    expect(html).toContain('<rect class="k k-padding" x="1" y="1" width="14" height="14"/>');
    expect(html).toContain('<rect class="k k-square" x="2" y="2" width="12" height="12"/>');
    expect(html).toContain('<circle class="k k-circle" cx="8" cy="8" r="6.5"/>');
    expect(html).toContain('<rect class="k k-horizontal" x="1" y="2.25" width="14" height="11.5"/>');
    expect(html).toContain('<rect class="k k-vertical" x="3" y="1" width="10" height="14"/>');
    // 24 grid: the same boxes times 1.5.
    expect(html).toContain('<rect class="k k-padding" x="1.5" y="1.5" width="21" height="21"/>');
    expect(html).toContain('<rect class="k k-square" x="3" y="3" width="18" height="18"/>');
    expect(html).toContain('<circle class="k k-circle" cx="12" cy="12" r="9.75"/>');
    expect(html).toContain('<rect class="k k-horizontal" x="1.5" y="3.375" width="21" height="17.25"/>');
    expect(html).toContain('<rect class="k k-vertical" x="4.5" y="1.5" width="15" height="21"/>');
  });

  it("draws every icon solid: fill and evenodd, never a stroke", () => {
    expect(html).toContain('fill="currentColor" fill-rule="evenodd" aria-hidden="true" focusable="false"');
    expect(html).toContain('<g fill="currentColor" fill-rule="evenodd">');
    for (const attribute of ['stroke="currentColor"', 'stroke="#000"', "stroke-width=", "stroke-linecap", "stroke-linejoin", 'fill="none"']) {
      // The grid and keylines are CSS-stroked outlines; no icon markup is.
      const inMarkup = html.replace(/<style>[\s\S]*?<\/style>/, "");
      expect(inMarkup, attribute).not.toContain(attribute);
    }
    // The select mock's chevron data URI is the solid chevron-down drawing.
    expect(html).toContain(encodeURIComponent('fill="#000" fill-rule="evenodd"'));
  });

  it("skips mocks whose icons are missing instead of failing", () => {
    const sparse = renderPreview({ icons: [{ name: "plus", 16: [["path", { d: "M8 3V13M3 8H13" }]] }], explorations: [] });
    expect(sparse).toContain(">In the app</h2>");
    expect(sparse).toContain("No explorations yet.");
    expect(sparse).not.toContain("Drop files to create artifacts");
    expect(sparse).not.toContain("Search dialog");
    expect(sparse).toContain("New project");
    expect(renderPreview({ icons: [], explorations: [] })).toContain("None of the icons these mocks use are drawn yet.");
  });
});

describe("createIcon", () => {
  const Test = createIcon("test-shape", {
    16: [["circle", { cx: 8, cy: 8, r: 5 }], ["path", { d: "M3 7H13V9H3Z" }]],
    24: [["circle", { cx: 12, cy: 12, r: 8 }]],
  });
  const SmallOnly = createIcon("small-only", { 16: [["path", { d: "M3 7H13V9H3Z" }]] });

  it("uses the 16 grid below 22px, solid", () => {
    const html = renderToStaticMarkup(<Test size={14} />);
    expect(html).toContain('width="14"');
    expect(html).toContain('height="14"');
    expect(html).toContain('viewBox="0 0 16 16"');
    expect(html).toContain('<circle cx="8" cy="8" r="5"></circle>');
  });

  it("uses the 24 grid from 22px up when a 24 drawing exists", () => {
    const html = renderToStaticMarkup(<Test size={32} />);
    expect(html).toContain('width="32"');
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).toContain('r="8"');
    expect(html).not.toContain("M3 7H13V9H3Z");
    expect(renderToStaticMarkup(<Test size={LARGE_GRID_MIN} />)).toContain('viewBox="0 0 24 24"');
    expect(renderToStaticMarkup(<Test size={LARGE_GRID_MIN - 1} />)).toContain('viewBox="0 0 16 16"');
  });

  it("scales the 16 drawing when there is no 24 drawing", () => {
    const html = renderToStaticMarkup(<SmallOnly size={32} />);
    expect(html).toContain('width="32"');
    expect(html).toContain('viewBox="0 0 16 16"');
  });

  it("defaults to 16px and fills with the text color, evenodd, with no stroke at either size", () => {
    for (const html of [renderToStaticMarkup(<Test />), renderToStaticMarkup(<Test size={32} />)]) {
      expect(html).toContain('fill="currentColor"');
      expect(html).toContain('fill-rule="evenodd"');
      expect(html).not.toContain("stroke");
      expect(html).toContain('data-icon="test-shape"');
    }
    expect(renderToStaticMarkup(<Test />)).toContain('width="16"');
  });

  it("is decorative without a label", () => {
    const html = renderToStaticMarkup(<Test />);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('focusable="false"');
    expect(html).not.toContain("role=");
    expect(html).not.toContain("aria-label");
  });

  it("is an image with a name when labelled", () => {
    const html = renderToStaticMarkup(<Test label="Search" />);
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Search"');
    expect(html).not.toContain("aria-hidden");
  });

  it("passes other props through but cannot change the fill or the label contract", () => {
    const html = renderToStaticMarkup(<Test className="kind-icon" style={{ color: "red" }} data-testid="x" />);
    expect(html).toContain('class="kind-icon"');
    expect(html).toContain("color:red");
    expect(html).toContain('data-testid="x"');
    const overridden = renderToStaticMarkup(<Test fill="red" fillRule="nonzero" aria-hidden={false} data-icon="other" />);
    expect(overridden).toContain('fill="currentColor"');
    expect(overridden).toContain('fill-rule="evenodd"');
    expect(overridden).toContain('aria-hidden="true"');
    expect(overridden).toContain('data-icon="test-shape"');
    expect(overridden).not.toContain("red");
    // @ts-expect-error strokeWidth is not a prop: the icons are solid.
    expect(renderToStaticMarkup(<Test strokeWidth={3} />)).toContain('fill="currentColor"');
  });

  it("names the component from the file name", () => {
    expect(Test.displayName).toBe("TestShapeIcon");
    expect(createIcon("chevron-left", { 16: [["path", { d: "M10 3L5 8L10 13Z" }]] }).displayName).toBe("ChevronLeftIcon");
  });
});
