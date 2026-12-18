import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const dir = path.dirname(fileURLToPath(import.meta.url));
const data = require("./data.js");

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flushMicrotasks() {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * Minimal zero-dependency simulated DOM that executes the actual `app.js`
 * inside a `node:vm` sandbox, destroying and recreating elements inside
 * `#demo-root` whenever `innerHTML` is replaced (matching real browser focus loss).
 */
function mountDemo({ clipboardWriteText, execCommandResult = false, execCommandThrows = false } = {}) {
  const appSource = fs.readFileSync(path.join(dir, "app.js"), "utf8");
  const dataSource = fs.readFileSync(path.join(dir, "data.js"), "utf8");

  const documentState = {
    activeElement: null,
    execCommandCalls: 0,
  };

  function makeElement(tag, attrs = {}, text = "", insideDemoRoot = false) {
    const attrMap = new Map(Object.entries(attrs));
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      insideDemoRoot,
      selected: false,
      focusCalls: 0,
      textContent: text,
      value: text,
      getAttribute(name) {
        return attrMap.has(name) ? attrMap.get(name) : null;
      },
      setAttribute(name, val) {
        attrMap.set(name, String(val));
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      click() {
        for (const fn of listeners.get("click") ?? []) fn();
      },
      focus() {
        el.focusCalls += 1;
        documentState.activeElement = el;
      },
      select() {
        el.selected = true;
      },
      scrollIntoView() {},
    };
    return el;
  }

  function parseAttrs(raw) {
    const out = {};
    for (const m of raw.matchAll(/([a-zA-Z0-9_-]+)="([^"]*)"/g)) {
      out[m[1]] = m[2];
    }
    return out;
  }

  const staticElements = new Map([
    ["rev-initial", makeElement("button", { id: "rev-initial", "aria-pressed": "false" })],
    ["rev-merged", makeElement("button", { id: "rev-merged", "aria-pressed": "true" })],
    ["theme-toggle", makeElement("button", { id: "theme-toggle", "aria-pressed": "false" })],
    ["live-status", makeElement("div", { id: "live-status" })],
  ]);

  let dynamicById = new Map();
  let dynamicAll = [];

  function parseDemoRootHtml(html) {
    // Replacing innerHTML destroys child nodes and drops focus if activeElement was inside #demo-root.
    if (documentState.activeElement?.insideDemoRoot) {
      documentState.activeElement = null;
    }
    dynamicById = new Map();
    dynamicAll = [];

    const tagRe = /<(button|textarea|span)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
    for (const m of html.matchAll(tagRe)) {
      const tag = m[1];
      const attrs = parseAttrs(m[2]);
      const inner = m[3].replace(/<[^>]+>/g, "").trim();
      if (attrs.id || attrs["data-toggle-finding"] || attrs["data-jump"]) {
        const el = makeElement(tag, attrs, inner, true);
        if (attrs.id) dynamicById.set(attrs.id, el);
        dynamicAll.push(el);
      }
    }
  }

  let demoRootHtml = "";
  const demoRoot = {
    id: "demo-root",
    get innerHTML() {
      return demoRootHtml;
    },
    set innerHTML(val) {
      demoRootHtml = String(val);
      parseDemoRootHtml(demoRootHtml);
    },
  };
  staticElements.set("demo-root", demoRoot);

  function matchesSelector(el, selector) {
    const attrEq = /^\[([a-zA-Z0-9_-]+)="([^"]*)"\]$/.exec(selector);
    if (attrEq) return el.getAttribute(attrEq[1]) === attrEq[2];
    const attrHas = /^\[([a-zA-Z0-9_-]+)\]$/.exec(selector);
    if (attrHas) return el.getAttribute(attrHas[1]) !== null;
    return false;
  }

  const doc = {
    readyState: "complete",
    documentElement: makeElement("html"),
    get activeElement() {
      return documentState.activeElement;
    },
    getElementById(id) {
      return dynamicById.get(id) ?? staticElements.get(id) ?? null;
    },
    querySelector(selector) {
      return dynamicAll.find((el) => matchesSelector(el, selector)) ?? null;
    },
    querySelectorAll(selector) {
      return dynamicAll.filter((el) => matchesSelector(el, selector));
    },
    addEventListener() {},
    execCommand(cmd) {
      if (cmd !== "copy") return false;
      documentState.execCommandCalls += 1;
      if (execCommandThrows) throw new Error("execCommand blocked");
      return execCommandResult;
    },
  };

  const sandbox = {
    window: null,
    document: doc,
    navigator: clipboardWriteText ? { clipboard: { writeText: clipboardWriteText } } : {},
    Set,
    Map,
    Promise,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.window.matchMedia = () => ({ matches: false });

  vm.runInNewContext(dataSource, sandbox, { filename: "data.js" });
  vm.runInNewContext(appSource, sandbox, { filename: "app.js" });

  return {
    doc,
    documentState,
    getHtml: () => demoRootHtml,
    clickId: (id) => {
      const el = doc.getElementById(id);
      assert.ok(el, `expected element #${id}`);
      el.click();
    },
  };
}

test("opens with the required historical label, headline, date, and release discrepancy", () => {
  assert.equal(data.PROTOTYPE_LABEL, "Prototype · historical example");
  assert.equal(data.OBSERVED_DATE, "December 14, 2026");
  assert.equal(
    data.REVISIONS.merged.headline,
    "Privacy fix merged. Published CLI still predates it."
  );
  assert.equal(data.RELEASE_FACT.mainShort, "0c7181c");
  assert.equal(data.RELEASE_FACT.prHeadShort, "4281f17");
  assert.equal(data.RELEASE_FACT.npmVersion, "0.4.0");
  assert.equal(data.RELEASE_FACT.npmGitHeadShort, "1eea939");
});

test("switching between initial and corrected revisions reflects real review closures without hiding separate unknowns", () => {
  const inScope = data.FINDINGS.filter((f) => f.scope === "in-scope");
  const separate = data.FINDINGS.filter((f) => f.scope === "separate-issue");

  assert.equal(inScope.length, 3);
  assert.equal(separate.length, 1);

  for (const finding of inScope) {
    assert.equal(finding.statusByRevision.initial.tone, "fail");
    assert.equal(finding.statusByRevision.merged.tone, "ok");
    assert.ok(finding.supportingCheck.command.length > 0);
    assert.ok(finding.supportingCheck.observed.includes("49044511796"));
  }

  // Separate background-launch issue remains unknown in both revisions.
  assert.equal(separate[0].statusByRevision.initial.tone, "unknown");
  assert.equal(separate[0].statusByRevision.merged.tone, "unknown");
});

test("simulated recheck with missing release evidence or uncompleted launch stays unresolved", () => {
  const missingRelease = data.runSimulatedRecheck("merged", "missing-release");
  assert.equal(missingRelease.resolved, false);
  assert.equal(missingRelease.tone, "warn");
  assert.match(missingRelease.headline, /unresolved/i);
  assert.match(missingRelease.headline, /1eea939/);

  const bgLaunch = data.runSimulatedRecheck("merged", "background-launch");
  assert.equal(bgLaunch.resolved, false);
  assert.equal(bgLaunch.tone, "unknown");
  assert.match(bgLaunch.badge, /Unknown/i);

  const editOnly = data.runSimulatedRecheck("initial", "missing-release");
  assert.equal(editOnly.resolved, false);
  assert.equal(editOnly.tone, "fail");
  assert.match(editOnly.headline, /Code edits alone cannot close/i);
});

test("F1: initial background-launch check distinguishes required Unknown from legacy false-pass bug", () => {
  const initBg = data.CHECKS_BY_REVISION.initial.find((c) => c.id === "chk-init-bg");
  assert.ok(initBg, "expected chk-init-bg in initial checks");
  assert.doesNotMatch(initBg.detail, /\bHypher treats an uncompleted test launch as Unknown\b/i);
  assert.match(initBg.detail, /\brequired\b/i);
  assert.match(initBg.detail, /\bunknown\b/i);
  assert.match(`${initBg.detail} ${initBg.limit}`, /legacy|currently|can still|false/i);
  assert.match(`${initBg.detail} ${initBg.limit}`, /evidence\.mjs|exit 0/i);
});

test("F2: merged release copy dates npm observation to December 14, 2026 and separates PR CI head from merge commit", () => {
  const merged = data.REVISIONS.merged;
  const combined = `${merged.subhead} ${merged.decision.explanation}`;

  assert.doesNotMatch(combined, /\btoday\b/i);
  assert.match(merged.decision.explanation, /December 14, 2026/);
  assert.doesNotMatch(merged.decision.explanation, /CI (?:is|are) complete on main/i);
  assert.match(merged.decision.explanation, /4281f17/);
  assert.match(merged.decision.explanation, /0c7181c/);
});

test("F3: expanding and collapsing a finding keeps keyboard focus on the matching toggle button", () => {
  const app = mountDemo();
  const targetId = "finding-cd-prefix";

  // Expand: initially collapsed, focus button then click.
  const beforeExpand = app.doc.querySelector(`[data-toggle-finding="${targetId}"]`);
  assert.ok(beforeExpand);
  assert.equal(beforeExpand.getAttribute("aria-expanded"), "false");
  beforeExpand.focus();
  beforeExpand.click();

  const afterExpand = app.doc.querySelector(`[data-toggle-finding="${targetId}"]`);
  assert.ok(afterExpand);
  assert.equal(afterExpand.getAttribute("aria-expanded"), "true");
  assert.equal(app.doc.activeElement, afterExpand, "focus must remain on toggle button after expanding");

  // Collapse: click again and verify focus stays on the same button.
  afterExpand.click();
  const afterCollapse = app.doc.querySelector(`[data-toggle-finding="${targetId}"]`);
  assert.ok(afterCollapse);
  assert.equal(afterCollapse.getAttribute("aria-expanded"), "false");
  assert.equal(app.doc.activeElement, afterCollapse, "focus must remain on toggle button after collapsing");
});

test("F4: delayed clipboard completion cannot misreport across revision switch, switching back, or concurrent copies", async () => {
  // Case A: Copy on Merged, switch to Initial before resolve -> Initial must NOT show copied success.
  const writesA = [];
  const appA = mountDemo({
    clipboardWriteText: (text) => {
      const d = createDeferred();
      writesA.push({ text, ...d });
      return d.promise;
    },
  });
  appA.clickId("btn-copy-instructions");
  assert.equal(writesA.length, 1);
  appA.clickId("rev-initial");
  writesA[0].resolve();
  await flushMicrotasks();

  assert.equal(appA.doc.getElementById("copy-status").textContent, "");
  assert.equal(appA.doc.getElementById("next-instructions-box").textContent, data.REVISIONS.initial.decision.nextInstructions);

  // Case B: Copy on Merged, switch to Initial before reject -> stale fallback must NOT run on Initial.
  const writesB = [];
  const appB = mountDemo({
    clipboardWriteText: (text) => {
      const d = createDeferred();
      writesB.push({ text, ...d });
      return d.promise;
    },
    execCommandResult: true,
  });
  appB.clickId("btn-copy-instructions");
  appB.clickId("rev-initial");
  writesB[0].reject(new Error("clipboard denied"));
  await flushMicrotasks();

  assert.equal(appB.documentState.execCommandCalls, 0);
  assert.equal(appB.doc.getElementById("copy-status").textContent, "");

  // Case C: Copy on Merged, switch to Initial, then switch BACK to Merged before first promise settles -> still stale!
  const writesC = [];
  const appC = mountDemo({
    clipboardWriteText: (text) => {
      const d = createDeferred();
      writesC.push({ text, ...d });
      return d.promise;
    },
    execCommandResult: true,
  });
  appC.clickId("btn-copy-instructions");
  appC.clickId("rev-initial");
  appC.clickId("rev-merged");
  writesC[0].resolve();
  await flushMicrotasks();

  assert.equal(appC.doc.getElementById("copy-status").textContent, "");

  // Also guard a delayed rejection after switching Merged -> Initial -> Merged.
  const writesC2 = [];
  const appC2 = mountDemo({
    clipboardWriteText: (text) => {
      const d = createDeferred();
      writesC2.push({ text, ...d });
      return d.promise;
    },
    execCommandResult: true,
  });
  appC2.clickId("btn-copy-instructions");
  appC2.clickId("rev-initial");
  appC2.clickId("rev-merged");
  writesC2[0].reject(new Error("late failure after round-trip"));
  await flushMicrotasks();

  assert.equal(appC2.documentState.execCommandCalls, 0);
  assert.equal(appC2.doc.getElementById("copy-status").textContent, "");

  // Case D: Concurrent copies on Merged — Copy #2 settles first, Copy #1 rejects later -> #2 status stands and names the revision.
  const writesD = [];
  const appD = mountDemo({
    clipboardWriteText: (text) => {
      const d = createDeferred();
      writesD.push({ text, ...d });
      return d.promise;
    },
    execCommandResult: false,
  });
  appD.clickId("btn-copy-instructions");
  appD.clickId("btn-copy-instructions");
  assert.equal(writesD.length, 2);

  writesD[1].resolve();
  await flushMicrotasks();
  const statusAfterSecond = appD.doc.getElementById("copy-status").textContent;
  assert.match(statusAfterSecond, /0c7181c/);
  assert.match(statusAfterSecond, /Copied/i);

  writesD[0].reject(new Error("stale failure"));
  await flushMicrotasks();
  assert.equal(appD.doc.getElementById("copy-status").textContent, statusAfterSecond);
  assert.equal(appD.documentState.execCommandCalls, 0);

  // Case E: Active revision clipboard reject preserves visible fallback and names the revision.
  const appE = mountDemo({
    clipboardWriteText: () => Promise.reject(new Error("no clipboard")),
    execCommandResult: false,
  });
  appE.clickId("btn-copy-instructions");
  await flushMicrotasks();
  const boxE = appE.doc.getElementById("next-instructions-box");
  assert.equal(boxE.selected, true);
  assert.match(appE.doc.getElementById("copy-status").textContent, /0c7181c/);
  assert.match(appE.doc.getElementById("copy-status").textContent, /Selected/i);

  // Case F: Initial revision without navigator.clipboard uses visible fallback and names Initial (aba905b).
  const appF = mountDemo({ execCommandResult: false });
  appF.clickId("rev-initial");
  appF.clickId("btn-copy-instructions");
  const boxF = appF.doc.getElementById("next-instructions-box");
  assert.equal(boxF.selected, true);
  assert.match(appF.doc.getElementById("copy-status").textContent, /Initial \(aba905b\)/);
  assert.match(appF.doc.getElementById("copy-status").textContent, /Selected/i);
});

test("prototype files stay isolated with zero network calls or production imports", () => {
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  const appJs = fs.readFileSync(path.join(dir, "app.js"), "utf8");
  const dataJs = fs.readFileSync(path.join(dir, "data.js"), "utf8");

  assert.match(html, /Prototype · historical example/);
  assert.match(data.REVISIONS.merged.date, /Dec 14, 2026/);
  assert.match(data.REVISIONS.merged.subhead, /December 14, 2026/);
  assert.doesNotMatch(html, /https?:\/\/fonts\.|cdn\./i);

  for (const src of [appJs, dataJs]) {
    assert.doesNotMatch(src, /\bfetch\s*\(/);
    assert.doesNotMatch(src, /\b(?:XMLHttpRequest|WebSocket|EventSource)\b/);
    assert.doesNotMatch(src, /(?:import\s+.*from|require\s*\()\s*["'][^"']*(?:hypher-web|convex|packages\/)/);
  }
});
