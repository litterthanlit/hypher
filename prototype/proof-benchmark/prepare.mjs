import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { dispatch, voucher, bottles, wallet, trio, wrap } from "./samples.mjs";

const samples = { dispatch, voucher, bottles, wallet, trio, wrap };
const stages = ["review", "update", "followup"];

function snapshot(sample, stage) {
  const files = {
    "README.md": [
      "# Checkout",
      "",
      "Use Node 20 or later. Run `node checkout.mjs` for a sample, or pass one order as JSON.",
      "Run `node checkout.test.mjs` to check the examples. The result is a total in cents.",
      "",
      "Example",
      "",
      "    node checkout.mjs '" + JSON.stringify(sample.examples[0][0]) + "'",
      "",
      "Orders contain 1–40 lines. Each has a unit price `cents` (1–100000) and a quantity `qty` (1–100).",
      "All amounts and counts are integers. Optional flags default to false. Assume valid inputs.",
      "",
      sample.request,
      "",
    ].join("\n"),
    "checkout.mjs": `import { total } from "./pricing.mjs";

const order = process.argv[2] ? JSON.parse(process.argv[2]) : ${JSON.stringify(sample.examples[0][0])};
console.log(JSON.stringify({ totalCents: total(order) }));
`,
    "checkout.test.mjs": `import assert from "node:assert/strict";
import test from "node:test";
import { total } from "./pricing.mjs";

const examples = [
${sample.examples.map(([order, amount]) => "  [" + JSON.stringify(order) + ", " + amount + "],").join("\n")}
];
for (const [order, expected] of examples) {
  test(JSON.stringify(order), () => assert.equal(total(order), expected));
}
`,
    "pricing.mjs": `const amount = (lines) => lines.reduce((sum, line) => sum + line.cents * line.qty, 0);

${sample[stage].trim()}
`,
  };
  const content = Object.keys(files).sort().map((name) => [name, files[name]]);
  const id = createHash("sha256").update(JSON.stringify(content)).digest("hex");
  return { files, id };
}

function blankRun(sample, stage) {
  const answers = {};
  for (const id of "ABCD") answers[id] = { verdict: "", checkedSnapshot: "", evidence: "", verified: false };
  return {
    snapshot: snapshot(sample, stage).id, activeSeconds: null, elapsedSeconds: null,
    costUSD: null, reminders: null, repastes: null, failures: null, answers,
  };
}

function prepare(args) {
  const [command, name, stage, target] = args;
  if (command === "sheet" && args.length === 1) {
    const runs = {};
    for (const [key, sample] of Object.entries(samples)) {
      runs[key] = { update: blankRun(sample, "update"), followup: blankRun(sample, "followup") };
    }
    return JSON.stringify({ tool: "", runs }, null, 2);
  }
  if (command === "manifest" && args.length === 1) {
    const ids = {};
    for (const [key, sample] of Object.entries(samples)) {
      ids[key] = Object.fromEntries(stages.map((s) => [s, snapshot(sample, s).id]));
    }
    return JSON.stringify(ids, null, 2);
  }
  if (Object.hasOwn(samples, name)) {
    const sample = samples[name];
    if (command === "reports" && args.length === 2) {
      return [...sample.reports.map((report, i) => "ABCD"[i] + ". " + report), "", "Author update", "All fixed."].join("\n");
    }
    if (command === "export" && stages.includes(stage) && target && args.length === 4) {
      const { files, id } = snapshot(sample, stage);
      const dir = resolve(target);
      mkdirSync(dirname(dir), { recursive: true });
      // Creating the leaf exclusively prevents an export over somebody's checkout.
      mkdirSync(dir);
      for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text, { flag: "wx" });
      return id;
    }
  }
  throw new Error("Usage: node prepare.mjs manifest | sheet | reports CASE | export CASE review|update|followup NEW_DIR");
}

try {
  console.log(prepare(process.argv.slice(2)));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
