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
  'xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"';
const ROOT_24 =
  'xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"';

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

const SEARCH = svg('<circle cx="7" cy="7" r="5"/>\n<path d="M10.75 10.75 14 14"/>');
const PLUS = svg('<path d="M8 3V13M3 8H13"/>');
const UPLOAD_24 = svg('<path d="M12 18V4M6 10L12 4L18 10"/>', ROOT_24);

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
    const result = validateIconSource(example as string, { grid: 16, file: "icons/16/search.svg" });
    expect(result.errors).toEqual([]);
    expect(result.nodes).toEqual([
      ["circle", { cx: 7, cy: 7, r: 5 }],
      ["path", { d: "M10.75 10.75 14 14" }],
    ]);
  });

  it("accepts a 24 grid drawing, dots, rect, line, and polyline", () => {
    expect(check24('<path d="M12 18V4M6 10L12 4L18 10"/>').errors).toEqual([]);
    const result = check16(
      [
        '<rect x="2.5" y="3.5" width="11" height="9" rx="1.5"/>',
        '<line x1="4" y1="8" x2="12" y2="8"/>',
        '<polyline points="5.5 3.5 10 8 5.5 12.5"/>',
        '<circle cx="8" cy="8" r="0.875" fill="currentColor" stroke="none"/>',
      ].join("\n"),
    );
    expect(result.errors).toEqual([]);
    expect(result.nodes).toHaveLength(4);
    expect(result.nodes[3]).toEqual(["circle", { cx: 8, cy: 8, r: 0.875, fill: "currentColor", stroke: "none" }]);
  });

  it("rejects the wrong stroke-width for the grid", () => {
    const result = check16('<path d="M3 8H13"/>', ROOT_16.replace('stroke-width="1.25"', 'stroke-width="1.5"'));
    expect(messages(result)).toContain('icons/16/test.svg: <svg> stroke-width must be "1.25" on the 16 grid (found "1.5")');
    expect(check24('<path d="M3 12H21"/>', ROOT_24.replace('stroke-width="1.5"', 'stroke-width="1.25"')).errors.join()).toContain(
      'stroke-width must be "1.5" on the 24 grid',
    );
  });

  it("rejects missing and extra root attributes", () => {
    const missing = check16('<path d="M3 8H13"/>', ROOT_16.replace(' stroke-linecap="round"', ""));
    expect(messages(missing)).toContain('<svg> is missing stroke-linecap="round"');
    const extra = check16('<path d="M3 8H13"/>', `${ROOT_16} class="icon"`);
    expect(messages(extra)).toContain('<svg> has unexpected attribute "class"');
    const wrongViewBox = check16('<path d="M3 8H13"/>', ROOT_16.replace('viewBox="0 0 16 16"', 'viewBox="0 0 24 24"'));
    expect(messages(wrongViewBox)).toContain('viewBox must be "0 0 16 16"');
  });

  it("rejects a transform", () => {
    const result = check16('<path d="M3 8H13" transform="rotate(10)"/>');
    expect(messages(result)).toContain('<path> #1: attribute "transform" is not allowed on <path>');
  });

  it("rejects a <g> group, and still checks what is inside it", () => {
    const result = check16('<g>\n<path d="M3 8H13"/>\n</g>');
    expect(messages(result)).toContain("<g> #1: <g> is not allowed");
    expect(messages(result)).not.toContain("unexpected closing tag </g>");
    const inner = check16('<g><path d="M0 8H13"/></g>');
    expect(messages(inner)).toContain("<g> is not allowed");
    expect(messages(inner)).toContain("outside 1.625–14.375");
  });

  it("rejects an off-grid circle", () => {
    const result = check16('<circle cx="7.1" cy="7" r="5"/>');
    expect(messages(result)).toContain('<circle> #1: cx="7.1" is off the 0.25 grid');
    expect(messages(check16('<rect x="2.5" y="3.3" width="11" height="9"/>'))).toContain('y="3.3" is off the 0.25 grid');
    expect(messages(check16('<line x1="3" y1="8" x2="12.9" y2="8"/>'))).toContain('x2="12.9" is off the 0.25 grid');
  });

  it("rejects a path point outside the padding and names it", () => {
    const result = check16('<path d="M0.5 8H14"/>');
    expect(messages(result)).toContain("d: point outside 1.625–14.375: (0.5, 8) from M");
    // A control point counts, an arc is checked at its endpoint only.
    expect(messages(check16('<path d="M3 8C3 2 20 2 13 8"/>'))).toContain("(20, 2) from C control 2");
    expect(check16('<path d="M3 8A5 5 0 0 1 13 8"/>').errors).toEqual([]);
    // 24 grid: centerline range is 2.25–21.75.
    expect(messages(check24('<path d="M2 12H20"/>'))).toContain("outside 2.25–21.75");
    expect(check24('<path d="M2.25 12H21.75"/>').errors).toEqual([]);
  });

  it("rejects circles and rects whose ink would cross the padding", () => {
    expect(messages(check16('<circle cx="8" cy="8" r="6.5"/>'))).toContain("cx - r = 1.5 is outside 1.625–14.375");
    expect(check16('<circle cx="8" cy="8" r="6"/>').errors).toEqual([]);
    expect(messages(check16('<rect x="2.5" y="2.5" width="12" height="9"/>'))).toContain("x + width = 14.5 is outside");
    // A dot has no stroke, so it may reach the 1–15 ink box itself.
    expect(check16('<circle cx="2" cy="8" r="1" fill="currentColor" stroke="none"/>').errors).toEqual([]);
    expect(messages(check16('<circle cx="1.5" cy="8" r="1" fill="currentColor" stroke="none"/>'))).toContain("cx - r = 0.5 is outside 1–15");
  });

  it("rejects fill without stroke=\"none\", and the reverse", () => {
    const fillOnly = check16('<circle cx="8" cy="8" r="1" fill="currentColor"/>');
    expect(messages(fillOnly)).toContain('fill without stroke="none"');
    const strokeOnly = check16('<circle cx="8" cy="8" r="1" stroke="none"/>');
    expect(messages(strokeOnly)).toContain('stroke without fill="currentColor"');
    const wrongValue = check16('<circle cx="8" cy="8" r="1" fill="#000" stroke="none"/>');
    expect(messages(wrongValue)).toContain('a dot is exactly fill="currentColor" stroke="none"');
    const onPath = check16('<path d="M3 8H13" fill="currentColor" stroke="none"/>');
    expect(messages(onPath)).toContain("only a <circle> can be a dot");
  });

  it("rejects an unknown attribute", () => {
    const result = check16('<circle cx="8" cy="8" r="3" id="lens" class="a" style="fill:red"/>');
    for (const name of ["id", "class", "style"]) expect(messages(result)).toContain(`attribute "${name}" is not allowed on <circle>`);
    expect(messages(check16('<path d="M3 8H13" stroke-width="2"/>'))).toContain('attribute "stroke-width" is not allowed');
  });

  it("rejects unknown elements, comments, text, and non-self-closing shapes", () => {
    expect(messages(check16('<text>hi</text>'))).toContain("<text> #1: <text> is not allowed");
    expect(messages(check16('<!-- lens -->\n<path d="M3 8H13"/>'))).toContain("comments are not allowed");
    expect(messages(check16('<path d="M3 8H13"/>\nhello'))).toContain('text content is not allowed (found "hello")');
    expect(messages(check16('<path d="M3 8H13"></path>'))).toContain("<path> must be self-closing");
    expect(messages(check16(""))).toContain("the icon has no shapes");
    expect(messages(validateIconSource('<?xml version="1.0"?>' + svg('<path d="M3 8H13"/>'), { grid: 16, file: "a.svg" }))).toContain(
      "XML declarations",
    );
  });

  it("rejects missing geometry and non-numeric values", () => {
    expect(messages(check16('<circle cx="8" cy="8"/>'))).toContain('missing attribute "r"');
    expect(messages(check16('<circle cx="8px" cy="8" r="3"/>'))).toContain('cx="8px" is not a plain number');
    expect(messages(check16('<path/>'))).toContain('missing attribute "d"');
  });

  it("limits path numbers to 3 decimals", () => {
    expect(messages(check16('<path d="M3 8H12.3456"/>'))).toContain('"12.3456" has more than 3 decimals');
    expect(check16('<path d="M3 8H12.345"/>').errors).toEqual([]);
  });

  it("rejects file names that are not kebab-case", () => {
    for (const file of ["icons/16/SearchLens.svg", "icons/16/search_lens.svg", "icons/16/search lens.svg", "icons/16/3d.svg"]) {
      const result = check16('<path d="M3 8H13"/>', ROOT_16, file);
      expect(messages(result), file).toContain("must be kebab-case");
      expect(messages(result), file).toContain(file);
    }
    expect(check16('<path d="M3 8H13"/>', ROOT_16, "icons/16/chevron-left.svg").errors).toEqual([]);
  });

  it("collects every error, each with the file name", () => {
    const result = check16(
      [
        '<g><circle cx="7.1" cy="7" r="5" id="a"/></g>',
        '<path d="M0.5 8H14" transform="scale(2)"/>',
        '<circle cx="8" cy="8" r="1" fill="currentColor"/>',
      ].join("\n"),
      ROOT_16.replace("1.25", "1"),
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
      "icons/24/plus.svg": svg('<path d="M12 4V20M4 12H20"/>', ROOT_24),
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
      "icons/explorations/16/dump.svg": svg('<path d="M0 8H13"/>'),
    });
    expect(loadIconSources(root).errors.join("\n")).toContain("icons/explorations/16/dump.svg: <path> #1: d: point outside");
  });

  it("reports a missing or empty required folder, and stray files", () => {
    expect(loadIconSources(tempRoot({})).errors).toEqual(["icons/16: directory is missing"]);
    const stray = loadIconSources(tempRoot({ "icons/16/plus.svg": PLUS, "icons/16/notes.txt": "x", "icons/16/.DS_Store": "x" }));
    expect(stray.errors).toEqual(["icons/16/notes.txt: only .svg drawings belong in this folder"]);
  });

  it("reports errors from every file, not just the first", () => {
    const bad = svg('<path d="M0.5 8H13"/>');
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
    const b = { name: "b-icon", 16: [["circle", { cx: 8, cy: 8, r: 3, fill: "currentColor", stroke: "none" }]] } as const;
    expect(renderModule([a, b])).toBe(renderModule([b, a]));
    expect(renderModule([a, b])).toContain('{ cx: 8, cy: 8, r: 3, fill: "currentColor", stroke: "none" }');
  });
});

describe("build-icons CLI", () => {
  const sources = { "icons/16/search.svg": SEARCH, "icons/16/plus.svg": PLUS, "icons/24/plus.svg": svg('<path d="M12 4V20M4 12H20"/>', ROOT_24) };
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

    writeFileSync(path.join(root, "icons/16/plus.svg"), svg('<path d="M8 2.5V13.5M2.5 8H13.5"/>'));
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
      "icons/16/a-one.svg": svg('<path d="M0.5 8H13"/>'),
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
  const chevron = [["path", { d: "M3.5 5.75L8 10.25L12.5 5.75" }]] as const;
  const html = renderPreview({
    icons: [
      { name: "upload", 16: [["path", { d: "M3 10V13H13V10M8 11V3" }]], 24: [["path", { d: "M12 18V4M6 10L12 4L18 10" }]] },
      { name: "chevron-down", 16: chevron },
      { name: "folder", 16: [["path", { d: "M2 4H14V12H2Z" }]] },
      { name: "search", 16: [["circle", { cx: 7, cy: 7, r: 5 }], ["path", { d: "M10.75 10.75 14 14" }]] },
    ],
    explorations: [{ name: "handoff", 16: [["path", { d: "M3 8H13M9 4L13 8L9 12" }]] }],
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
    expect(html).toContain("<li>16 grid · 1.25 stroke</li>");
    expect(html).toContain("<li>24 grid · 1.5 stroke</li>");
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

  it("gives the keyline toggle a real button with aria-pressed, and draws every keyline", () => {
    expect(html).toMatch(/<button type="button" class="toggle" data-keylines-toggle aria-pressed="true">/);
    for (const name of ["padding", "square", "circle", "horizontal", "vertical"]) expect(html).toContain(`k k-${name}`);
    expect(html).toContain('<rect class="k k-padding" x="1.5" y="1.5" width="21" height="21"/>');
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
    16: [["circle", { cx: 8, cy: 8, r: 5 }], ["path", { d: "M3 8H13" }]],
    24: [["circle", { cx: 12, cy: 12, r: 8 }]],
  });
  const SmallOnly = createIcon("small-only", { 16: [["path", { d: "M3 8H13" }]] });

  it("uses the 16 grid and 1.25 stroke below 22px", () => {
    const html = renderToStaticMarkup(<Test size={14} />);
    expect(html).toContain('width="14"');
    expect(html).toContain('height="14"');
    expect(html).toContain('viewBox="0 0 16 16"');
    expect(html).toContain('stroke-width="1.25"');
    expect(html).toContain('<circle cx="8" cy="8" r="5"></circle>');
  });

  it("uses the 24 grid and 1.5 stroke from 22px up when a 24 drawing exists", () => {
    const html = renderToStaticMarkup(<Test size={32} />);
    expect(html).toContain('width="32"');
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).toContain('stroke-width="1.5"');
    expect(html).toContain('r="8"');
    expect(html).not.toContain("M3 8H13");
    expect(renderToStaticMarkup(<Test size={LARGE_GRID_MIN} />)).toContain('viewBox="0 0 24 24"');
    expect(renderToStaticMarkup(<Test size={LARGE_GRID_MIN - 1} />)).toContain('viewBox="0 0 16 16"');
  });

  it("scales the 16 drawing when there is no 24 drawing", () => {
    const html = renderToStaticMarkup(<SmallOnly size={32} />);
    expect(html).toContain('width="32"');
    expect(html).toContain('viewBox="0 0 16 16"');
    expect(html).toContain('stroke-width="1.25"');
  });

  it("defaults to 16px and draws with the text color", () => {
    const html = renderToStaticMarkup(<Test />);
    expect(html).toContain('width="16"');
    expect(html).toContain('fill="none"');
    expect(html).toContain('stroke="currentColor"');
    expect(html).toContain('stroke-linecap="round"');
    expect(html).toContain('stroke-linejoin="round"');
    expect(html).toContain('data-icon="test-shape"');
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

  it("passes other props through but cannot change the stroke or the label contract", () => {
    const html = renderToStaticMarkup(<Test className="kind-icon" style={{ color: "red" }} data-testid="x" />);
    expect(html).toContain('class="kind-icon"');
    expect(html).toContain("color:red");
    expect(html).toContain('data-testid="x"');
    // @ts-expect-error strokeWidth is not a prop: one stroke per grid.
    expect(renderToStaticMarkup(<Test strokeWidth={3} />)).toContain('stroke-width="1.25"');
  });

  it("names the component from the file name", () => {
    expect(Test.displayName).toBe("TestShapeIcon");
    expect(createIcon("chevron-left", { 16: [["path", { d: "M10 3L5 8L10 13" }]] }).displayName).toBe("ChevronLeftIcon");
  });
});
