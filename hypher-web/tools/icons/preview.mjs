/**
 * The icon review sheet: `renderPreview(sources)` returns one self-contained
 * HTML fragment (no doctype, html, head, or body; the host wraps it) with the
 * set at real sizes, in mock surfaces, on the ink panel, and at 8x over the
 * grid and keylines. Inline SVG only. The one external resource is the Google
 * Fonts stylesheet. Written by `build-icons.mjs --preview <file.html>`.
 */
import { GRIDS, KEYLINES, LARGE_GRID_MIN, byName, exportName } from "./grid.mjs";

/**
 * @typedef {import("./grid.mjs").IconNode} IconNode
 * @typedef {import("./grid.mjs").Icon} Icon
 * @typedef {import("./grid.mjs").Exploration} Exploration
 */

const esc = (value) =>
  String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** ` name="value"` pairs; undefined and false are skipped. */
const attrs = (map) =>
  Object.entries(map)
    .filter(([, value]) => value !== undefined && value !== false)
    .map(([name, value]) => ` ${name}="${esc(value)}"`)
    .join("");

/** @param {readonly IconNode[]} nodes */
const nodesMarkup = (nodes) => nodes.map(([tag, a]) => `<${tag}${attrs(a)}/>`).join("");

/** The grid createIcon picks for a size. */
const gridFor = (icon, size) => (size >= LARGE_GRID_MIN && icon[24] ? 24 : 16);

/**
 * Inline SVG for an icon at a size, using the same grid choice as createIcon.
 * @param {{ 16: readonly IconNode[], 24?: readonly IconNode[] }} icon
 */
function iconSvg(icon, size, extra = {}) {
  const grid = gridFor(icon, size);
  const g = GRIDS[grid];
  return `<svg${attrs({
    class: "icon",
    width: size,
    height: size,
    viewBox: g.viewBox,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": g.strokeText,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    focusable: "false",
    ...extra,
  })}>${nodesMarkup(icon[grid])}</svg>`;
}

const FONT_LINK =
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist+Mono:wght@400&family=Inter:opsz,wght@14..32,400;14..32,500&display=swap">';

const PREVIEW_CSS = `
:root {
  --field: #EAEBE6;
  --card: #F4F4F1;
  --recess: #E2E3DE;
  --hairline: rgba(17, 17, 17, 0.10);
  --hairline-strong: rgba(17, 17, 17, 0.20);
  --ink: #111111;
  --secondary: #4A4A46;
  --tertiary: #66665F;
  --ink-panel: #191919;
  --paper: #F4F4F1;
  --paper-dim: rgba(244, 244, 241, 0.64);
  --signal: #FD7F27;
  --grid-minor: rgba(17, 17, 17, 0.07);
  --grid-major: rgba(17, 17, 17, 0.15);
  --key-padding: #66665F;
  --key-square: #3F6FB5;
  --key-circle: #2E8C80;
  --key-horizontal: #8A5CB8;
  --key-vertical: #B0791F;
  --radius-control: 6px;
  --radius-card: 10px;
  --font-sans: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  --font-mono: "Geist Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color-scheme: light;
}

*, *::before, *::after { box-sizing: border-box; }

body {
  margin: 0;
  background: var(--field);
  color: var(--ink);
  font: 400 15px/1.55 var(--font-sans);
  font-optical-sizing: auto;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}

.sheet {
  max-width: 1120px;
  margin: 0 auto;
  padding-block: 56px 112px;
  padding-left: max(16px, env(safe-area-inset-left, 0px));
  padding-right: max(16px, env(safe-area-inset-right, 0px));
}

h1, h2, h3, p, ul, figure { margin: 0; padding: 0; }
ul { list-style: none; }

h1 { font-size: 28px; font-weight: 500; line-height: 1.2; letter-spacing: -0.011em; }
h2 { font-size: 18px; font-weight: 500; line-height: 1.3; letter-spacing: -0.011em; }

.label, .ident, .size-caption {
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.35;
  font-weight: 400;
}
.label { text-transform: uppercase; letter-spacing: 0.04em; color: var(--tertiary); }
.ident { text-transform: none; letter-spacing: 0; color: var(--ink); overflow-wrap: anywhere; }

.lede { margin-top: 12px; max-width: 58ch; color: var(--secondary); font-size: 15px; }
.facts { margin-top: 20px; display: flex; flex-wrap: wrap; gap: 8px; }
.facts li {
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.35;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--secondary);
  border: 1px solid var(--hairline);
  border-radius: var(--radius-control);
  padding: 4px 8px;
}

.block { margin-top: 72px; }
.block-head { margin-bottom: 24px; display: grid; gap: 6px; max-width: 64ch; }
.note { color: var(--secondary); font-size: 13px; line-height: 1.5; }
.block-head-row { display: flex; flex-wrap: wrap; gap: 12px 24px; justify-content: space-between; align-items: end; margin-bottom: 24px; }
.block-head-row .block-head { margin-bottom: 0; }

.card { background: var(--card); border: 1px solid var(--hairline); border-radius: var(--radius-card); }

.icon { display: block; flex: none; }

/* ── In the app ─────────────────────────────────────── */
.mocks { column-width: 300px; column-gap: 24px; }
.mock { min-width: 0; break-inside: avoid; margin-bottom: 32px; }
.mock > .label { display: block; margin-top: 10px; }
.stage { padding: 12px; }
.stage.well { background: var(--recess); border: 1px solid var(--hairline); border-radius: var(--radius-card); padding: 16px; }

.m-row {
  display: flex; align-items: center; gap: 10px;
  min-height: 32px; padding: 0 10px;
  border-radius: var(--radius-control);
  font-size: 13px; line-height: 1.2; color: var(--ink);
}
.m-row .icon { color: var(--tertiary); }
.m-row.is-active { background: var(--recess); }
.m-row.is-active .icon { color: var(--ink); }
.m-row .meta { margin-left: auto; padding-left: 12px; flex: none; }
.m-row .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.m-group { display: grid; gap: 2px; }
.m-group + .m-group { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--hairline); }
.m-group > .label { padding: 0 10px 6px; }

.m-button {
  display: inline-flex; align-items: center; gap: 8px;
  height: 32px; padding: 0 10px;
  background: var(--card); color: var(--ink);
  border: 1px solid var(--hairline-strong); border-radius: var(--radius-control);
  font-size: 13px; font-weight: 500; line-height: 1;
}
.m-button .icon { color: var(--tertiary); }
.m-button kbd { font: 400 12px/1 var(--font-mono); color: var(--tertiary); margin-left: 4px; }
.m-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; }
.m-title { font-size: 13px; font-weight: 500; }

.m-composer { padding: 16px; display: grid; gap: 28px; }
.m-composer p { color: var(--tertiary); font-size: 15px; line-height: 1.55; }
.m-send { justify-self: end; width: 32px; height: 32px; border-radius: 50%; background: var(--ink); color: var(--paper); display: grid; place-items: center; }

.m-dialog-input { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--hairline); font-size: 15px; color: var(--tertiary); }
.m-dialog-input .icon { color: var(--tertiary); }
.m-dialog-list { padding: 6px; display: grid; gap: 2px; }

.m-bars { display: grid; }
.m-bar { display: flex; align-items: center; gap: 4px; height: 48px; padding: 0 8px; }
.m-bars > .label { padding: 12px 12px 4px; }
.m-bars > .label:first-child { padding-top: 8px; }
.m-bar { border-bottom: 1px solid var(--hairline); }
.m-bar:last-child { border-bottom: 0; }
.m-bar .title { font-size: 15px; font-weight: 500; letter-spacing: -0.011em; }
.m-bar .spacer { flex: 1; }
.m-bar .is-inset { padding-left: 8px; }
.m-iconbtn { width: 32px; height: 32px; display: grid; place-items: center; color: var(--ink); border-radius: var(--radius-control); }

.m-field { display: grid; gap: 6px; }
.select { position: relative; }
.select select {
  appearance: none; -webkit-appearance: none;
  width: 100%; height: 32px; padding: 0 32px 0 10px;
  background: var(--card); color: var(--ink);
  border: 1px solid var(--hairline-strong); border-radius: var(--radius-control);
  font: 500 13px/1 var(--font-sans);
}
.select::after {
  content: ""; position: absolute; right: 9px; top: 50%; width: 14px; height: 14px; margin-top: -7px;
  background: var(--tertiary); pointer-events: none;
  -webkit-mask: var(--chevron) center / 14px 14px no-repeat;
  mask: var(--chevron) center / 14px 14px no-repeat;
}

.m-drop { display: grid; justify-items: center; gap: 12px; padding: 36px 24px; border: 1px dashed var(--hairline-strong); border-radius: var(--radius-card); background: var(--card); color: var(--secondary); font-size: 13px; text-align: center; }
.m-drop .icon { color: var(--tertiary); }

/* ── Sizes ──────────────────────────────────────────── */
.cells { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 264px), 1fr)); gap: 12px; }
.cell { padding: 14px 16px 12px; display: grid; align-content: start; gap: 14px; min-width: 0; }
.size-row { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px; align-items: end; }
.size-item { display: grid; justify-items: center; gap: 6px; }
.size-box { height: 32px; display: flex; align-items: center; justify-content: center; color: var(--ink); }
.size-caption { color: var(--tertiary); }
/* Every size column reserves the badge row, so all cards share one internal layout. */
.badge-slot { height: 16px; display: flex; justify-content: center; }
.grid-badge { height: 16px; min-width: 20px; padding: 0 4px; font: 400 12px/16px var(--font-mono); text-align: center; border-radius: 4px; background: var(--ink); color: var(--paper); }
.names { display: grid; gap: 2px; padding-top: 10px; border-top: 1px solid var(--hairline); }
.names .ident:last-child { color: var(--secondary); }
.legend { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; }
.legend li { display: flex; align-items: center; gap: 8px; }
.legend .grid-badge { display: inline-block; }
.legend-top { margin-bottom: 20px; }

/* ── Construction ───────────────────────────────────── */
.toggle {
  display: inline-flex; align-items: center; gap: 8px; min-height: 32px; padding: 0 12px;
  background: var(--card); color: var(--ink); cursor: pointer;
  border: 1px solid var(--hairline-strong); border-radius: var(--radius-control);
  font: 500 13px/1 var(--font-sans);
}
.toggle:hover { background: var(--recess); }
.toggle[aria-pressed="true"] { border-color: var(--ink); }
.toggle-dot { width: 8px; height: 8px; border-radius: 50%; border: 1px solid var(--tertiary); }
.toggle[aria-pressed="true"] .toggle-dot { background: var(--signal); border-color: var(--signal); }
.key-legend { margin-top: 12px; }
.swatch { width: 20px; height: 0; border-top: 2px solid; display: inline-block; }
.swatch.padding { border-top: 2px dashed var(--key-padding); }
.swatch.square { border-top-color: var(--key-square); }
.swatch.circle { border-top-color: var(--key-circle); }
.swatch.horizontal { border-top-color: var(--key-horizontal); }
.swatch.vertical { border-top-color: var(--key-vertical); }

.group-title { margin: 28px 0 12px; }
.figs { display: flex; flex-wrap: wrap; gap: 12px; }
.fig { padding: 12px 12px 10px; display: grid; gap: 8px; max-width: 100%; }
.fig.g16 { width: 154px; }
.fig.g24 { width: 218px; }
.fig figcaption .ident { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.construct { display: block; color: var(--ink); max-width: 100%; height: auto; }
.construct .g-minor { stroke: var(--grid-minor); }
.construct .g-major { stroke: var(--grid-major); }
.construct .g-edge { fill: none; stroke: var(--hairline-strong); }
.construct .g-minor, .construct .g-major, .construct .g-edge, .construct .k {
  stroke-width: 1; vector-effect: non-scaling-stroke; fill: none;
}
.construct .k { opacity: 0.7; }
.construct .k-padding { stroke: var(--key-padding); stroke-dasharray: 4 3; }
.construct .k-square { stroke: var(--key-square); }
.construct .k-circle { stroke: var(--key-circle); }
.construct .k-horizontal { stroke: var(--key-horizontal); }
.construct .k-vertical { stroke: var(--key-vertical); }
.keylines-off .keylines { display: none; }

/* ── On ink ─────────────────────────────────────────── */
.ink-panel {
  background: var(--ink-panel); color: var(--paper); border-radius: var(--radius-card); padding: 24px;
  display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 148px), 1fr)); gap: 20px 12px;
}
.ink-item { display: flex; align-items: center; gap: 10px; min-width: 0; font-size: 13px; }
.ink-item .ident { color: var(--paper-dim); }

/* ── Explorations ───────────────────────────────────── */
.expl-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 264px), 1fr)); gap: 12px; }
.expl { padding: 14px 16px 12px; display: grid; gap: 14px; min-width: 0; justify-items: start; }
.expl-head { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; width: 100%; }
.expl-body { display: flex; flex-wrap: wrap; align-items: center; gap: 16px 24px; }
.expl .size-row { grid-template-columns: repeat(3, 1fr); width: 132px; }

:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
.ink-panel :focus-visible { outline-color: var(--paper); }

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
}
`;

const PREVIEW_JS = `
(function () {
  var root = document.querySelector(".sheet");
  var buttons = document.querySelectorAll("[data-keylines-toggle]");
  function setKeylines(on) {
    root.classList.toggle("keylines-off", !on);
    buttons.forEach(function (button) { button.setAttribute("aria-pressed", String(on)); });
  }
  buttons.forEach(function (button) {
    button.addEventListener("click", function () {
      setKeylines(button.getAttribute("aria-pressed") !== "true");
    });
  });
})();
`;

/** Shared lookups for the preview sections. */
function previewContext(sources) {
  const icons = [...sources.icons].sort(byName);
  const explorations = [...sources.explorations].sort(byName);
  const index = new Map(icons.map((icon) => [icon.name, icon]));
  return {
    icons,
    explorations,
    has: (name) => index.has(name),
    /** The icon at a size, or "" when the set does not have it (mocks skip what is missing). */
    ic: (name, size, extra) => (index.has(name) ? iconSvg(index.get(name), size, extra) : ""),
  };
}

const section = (id, title, intro, body, headExtra = "") => {
  const head = `<div class="block-head"><h2 id="${id}">${esc(title)}</h2>${intro ? `<p class="note">${intro}</p>` : ""}</div>`;
  return `
<section class="block" aria-labelledby="${id}">
  ${headExtra ? `<div class="block-head-row">${head}${headExtra}</div>` : head}
  ${body}
</section>`;
};

const keylineToggle = () =>
  '<button type="button" class="toggle" data-keylines-toggle aria-pressed="true"><span class="toggle-dot" aria-hidden="true"></span>Keylines</button>';

function headerSection({ icons, explorations }) {
  const facts = [
    `${icons.length} ${icons.length === 1 ? "icon" : "icons"}`,
    `16 grid · ${GRIDS[16].strokeText} stroke`,
    `24 grid · ${GRIDS[24].strokeText} stroke`,
    `${explorations.length} ${explorations.length === 1 ? "exploration" : "explorations"}`,
  ];
  return `
<header>
  <h1>Hypher Icons</h1>
  <p class="lede">A hand-drawn, one-stroke icon set for the signed-in app. It sits beside Inter at 13 to 15px, takes the text&rsquo;s ink, and recedes.</p>
  <ul class="facts">${facts.map((fact) => `<li>${esc(fact)}</li>`).join("")}</ul>
</header>`;
}

// "In the app": small mocks built from the real compiled icons; anything missing is skipped.

const mockRow = (icon, name, { active = false, meta = "" } = {}) =>
  icon
    ? `<div class="m-row${active ? " is-active" : ""}">${icon}<span class="name">${esc(name)}</span>${meta ? `<span class="label meta">${esc(meta)}</span>` : ""}</div>`
    : "";

/** A captioned mock. `frame` is the wrapper class: padded card by default, "card" for edge-to-edge content, "" for none. */
const mock = (label, body, frame = "card stage") =>
  body.trim() ? `<figure class="mock">${frame ? `<div class="${frame}">${body}</div>` : body}<span class="label">${esc(label)}</span></figure>` : "";

function sidebarMock({ ic }) {
  const projects = ["hypher-demo", "hypher", "marketing-site"].map((name, i) => mockRow(ic("folder", 16), name, { active: i === 0 }));
  const projectRows = [...projects, mockRow(ic("plus", 14), "New project")].join("");
  const accountRows = [mockRow(ic("gear", 14), "Settings"), mockRow(ic("person", 14), "Beta")].join("");
  const groups = [
    projectRows && `<div class="m-group"><span class="label">Projects</span>${projectRows}</div>`,
    accountRows && `<div class="m-group">${accountRows}</div>`,
  ].filter(Boolean);
  return mock("Sidebar · 14 and 16px", groups.join(""));
}

function toolbarMock({ ic }) {
  const search = ic("search", 13);
  if (!search) return "";
  return mock(
    "Toolbar · 13px",
    `<div class="m-toolbar"><span class="m-title">hypher-demo</span><span class="m-button">${search}Search<kbd>⌘K</kbd></span></div>`,
    "card",
  );
}

function composerMock({ ic }) {
  const send = ic("arrow-right", 14);
  if (!send) return "";
  return mock(
    "Home composer · 14px",
    `<div class="m-composer"><p>Don&rsquo;t widen OAuth. Pulse stays three panels&hellip;</p><span class="m-send">${send}</span></div>`,
    "card",
  );
}

function searchDialogMock({ ic }) {
  const search = ic("search", 16);
  const rows = [
    mockRow(ic("folder", 16), "hypher-demo", { active: true, meta: "Project" }),
    mockRow(ic("page", 16), "Builder Brief", { meta: "Note" }),
    mockRow(ic("cube", 16), "launch-checklist.pdf", { meta: "Artifact" }),
    mockRow(ic("tag", 16), "oauth · 4 items", { meta: "Tag" }),
  ].join("");
  if (!search && !rows) return "";
  return mock(
    "Search dialog · 16px",
    `${search ? `<div class="m-dialog-input">${search}<span>Search projects, notes, tags...</span></div>` : ""}<div class="m-dialog-list">${rows}</div>`,
    "card",
  );
}

function mobileMock({ ic }) {
  const bar = (label, inner) => `<span class="label">${esc(label)}</span><div class="m-bar">${inner}</div>`;
  const btn = (icon) => (icon ? `<span class="m-iconbtn">${icon}</span>` : "");
  const bars = [
    ic("menu", 18) && bar("Home", `${btn(ic("menu", 18))}<span class="title">Hypher</span>`),
    ic("chevron-left", 18) && bar("Workspace", `${btn(ic("chevron-left", 18))}<span class="title">hypher-demo</span>`),
    ic("x", 18) && bar("Sidebar open", `<span class="title is-inset">Hypher</span><span class="spacer"></span>${btn(ic("x", 18))}`),
  ].filter(Boolean);
  if (!bars.length) return "";
  return mock("Mobile header · 18px", `<div class="m-bars">${bars.join("")}</div>`, "card");
}

function selectMock({ icons, ic }) {
  const chevron = icons.find((icon) => icon.name === "chevron-down");
  if (!chevron) return "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${GRIDS[16].viewBox}" fill="none" stroke="#000" stroke-width="${GRIDS[16].strokeText}" stroke-linecap="round" stroke-linejoin="round">${nodesMarkup(chevron[16])}</svg>`;
  const url = `url('data:image/svg+xml,${encodeURIComponent(svg)}')`;
  return mock(
    "Select · 14px",
    `<label class="m-field"><span class="label">Destination</span><span class="select" style="--chevron: ${esc(url)}"><select id="preview-destination"><option>Claude Code</option><option>Codex</option><option>Cursor</option></select></span></label>`,
  );
}

function dropMock({ ic }) {
  const upload = ic("upload", 32);
  if (!upload) return "";
  return mock("Drop overlay · 32px", `<div class="m-drop">${upload}<span>Drop files to create artifacts</span></div>`, "");
}

function inTheAppSection(ctx) {
  const mocks = [sidebarMock, toolbarMock, composerMock, searchDialogMock, mobileMock, selectMock, dropMock].map((build) => build(ctx)).filter(Boolean);
  return section(
    "in-the-app",
    "In the app",
    "The set where it will be used, at the sizes the app uses. These are pictures of the surfaces, not live controls.",
    mocks.length ? `<div class="mocks">${mocks.join("")}</div>` : '<p class="note">None of the icons these mocks use are drawn yet.</p>',
  );
}

// "Sizes"

const SIZES = [13, 14, 16, 18, 32];

function sizesSection({ icons }) {
  const cells = icons
    .map((icon) => {
      const items = SIZES.map((size) => {
        const uses24 = gridFor(icon, size) === 24;
        return `<div class="size-item"><div class="size-box">${iconSvg(icon, size)}</div><span class="size-caption">${size}</span><span class="badge-slot">${uses24 ? '<span class="grid-badge" title="Uses the 24 drawing">24</span>' : ""}</span></div>`;
      }).join("");
      return `<li class="card cell"><div class="size-row">${items}</div><div class="names"><span class="ident">${esc(icon.name)}.svg</span><span class="ident">${esc(exportName(icon.name))}</span></div></li>`;
    })
    .join("");
  const legend = '<ul class="legend legend-top note"><li><span class="grid-badge">24</span>This size uses the 24 drawing (22px and up, when one exists)</li></ul>';
  return section(
    "sizes",
    "Sizes",
    "Every compiled icon at 13, 14, 16, 18 and 32px, in the ink of the text. A badge marks the sizes that use the 24 drawing.",
    `${legend}<ul class="cells">${cells}</ul>`,
  );
}

// "Construction"

function gridPaths(size) {
  const minor = [];
  const major = [];
  for (let i = 1; i < size; i += 1) {
    const target = i % 4 === 0 ? major : minor;
    target.push(`M${i} 0V${size}M0 ${i}H${size}`);
  }
  return `<path class="g-minor" d="${minor.join("")}"/><path class="g-major" d="${major.join("")}"/>`;
}

function keylineShapes(grid) {
  const k = KEYLINES[grid];
  const rect = (name, [x, y, w, h]) => `<rect class="k k-${name}" x="${x}" y="${y}" width="${w}" height="${h}"/>`;
  return [
    rect("padding", k.padding),
    rect("square", k.square),
    `<circle class="k k-circle" cx="${k.circle[0]}" cy="${k.circle[1]}" r="${k.circle[2]}"/>`,
    rect("horizontal", k.horizontal),
    rect("vertical", k.vertical),
  ].join("");
}

/** One drawing at 8× over the 1-unit grid; keylines draw above the ink so alignment stays visible. */
function constructionSvg(name, grid, nodes) {
  const g = GRIDS[grid];
  const px = g.size * 8;
  return `<svg class="construct" width="${px}" height="${px}" viewBox="${g.viewBox}" role="img" aria-label="${esc(name)} on the ${grid} grid at 8 times">`
    + gridPaths(g.size)
    + `<rect class="g-edge" x="0" y="0" width="${g.size}" height="${g.size}"/>`
    + `<g fill="none" stroke="currentColor" stroke-width="${g.strokeText}" stroke-linecap="round" stroke-linejoin="round">${nodesMarkup(nodes)}</g>`
    + `<g class="keylines">${keylineShapes(grid)}</g>`
    + "</svg>";
}

const figure = (name, grid, nodes) =>
  `<figure class="card fig g${grid}">${constructionSvg(name, grid, nodes)}<figcaption><span class="ident">${esc(name)}</span></figcaption></figure>`;

const keyLegend = () => `
<ul class="legend key-legend note">
  <li><span class="swatch padding"></span>Padding (ink inside 1&ndash;15, or 1.5&ndash;22.5)</li>
  <li><span class="swatch square"></span>Square</li>
  <li><span class="swatch circle"></span>Circle</li>
  <li><span class="swatch horizontal"></span>Horizontal</li>
  <li><span class="swatch vertical"></span>Vertical</li>
</ul>`;

function constructionSection({ icons }) {
  const small = icons.map((icon) => figure(icon.name, 16, icon[16])).join("");
  const withLarge = icons.filter((icon) => icon[24]).length;
  const large = icons.filter((icon) => icon[24]).map((icon) => figure(icon.name, 24, icon[24])).join("");
  const body = `
${keyLegend()}
<h3 class="label group-title">16 grid · ${icons.length} ${icons.length === 1 ? "drawing" : "drawings"} at 8×</h3>
<div class="figs">${small}</div>
${large ? `<h3 class="label group-title">24 grid · ${withLarge} ${withLarge === 1 ? "drawing" : "drawings"} at 8×</h3><div class="figs">${large}</div>` : ""}`;
  return section(
    "construction",
    "Construction",
    "Each drawing at 8× over a 1-unit grid, in ink, with the keylines from the spec drawn faintly above it. Explorations are in the last section.",
    body,
    keylineToggle(),
  );
}

// "On ink"

function onInkSection({ icons }) {
  const items = icons.map((icon) => `<li class="ink-item">${iconSvg(icon, 16)}<span class="ident">${esc(icon.name)}</span></li>`).join("");
  return section(
    "on-ink",
    "On ink",
    "The compiled set at 16px in paper, on the ink panel.",
    `<ul class="ink-panel">${items}</ul>`,
  );
}

// "Explorations"

function explorationsSection({ explorations }) {
  const cards = explorations
    .map((icon) => {
      const items = [14, 16, 32]
        .map((size) => `<div class="size-item"><div class="size-box">${iconSvg(icon, size)}</div><span class="size-caption">${size}</span></div>`)
        .join("");
      return `<li class="card expl"><div class="expl-head"><span class="ident">${esc(icon.name)}.svg</span><span class="label">Not in the app</span></div><div class="expl-body"><div class="size-row">${items}</div>${constructionSvg(icon.name, 16, icon[16])}</div></li>`;
    })
    .join("");
  return section(
    "explorations",
    "Explorations",
    "Drafts for Hypher concepts that have no surface yet. They are checked by the same rules and are never compiled into the app.",
    explorations.length ? `<ul class="expl-grid">${cards}</ul>` : '<p class="note">No explorations yet.</p>',
    keylineToggle(),
  );
}

/**
 * The review sheet: one self-contained HTML fragment (no doctype, html, head,
 * or body; the host wraps it). Inline SVG only; the one external resource is
 * the Google Fonts stylesheet.
 *
 * @param {{ icons: readonly Icon[], explorations: readonly Exploration[] }} sources
 */
export function renderPreview(sources) {
  const ctx = previewContext(sources);
  return [
    "<title>Hypher Icons</title>",
    '<meta name="claude:viewport-fit-sides" content="cover">',
    FONT_LINK,
    `<style>${PREVIEW_CSS}</style>`,
    '<div class="sheet">',
    headerSection(ctx),
    inTheAppSection(ctx),
    sizesSection(ctx),
    constructionSection(ctx),
    onInkSection(ctx),
    explorationsSection(ctx),
    "</div>",
    `<script>${PREVIEW_JS}</script>`,
  ].join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
}
