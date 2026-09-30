import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SHARED_FOR_CLI, transpileShared } from "../../script/sync-hypher-shared.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("packages/hypher-cli/vendor", () => {
  it.each(SHARED_FOR_CLI)("carries the current transpiled copy of shared/%s.ts", (name) => {
    const vendored = readFileSync(path.join(repoRoot, "packages/hypher-cli/vendor", `${name}.mjs`), "utf8");
    expect(vendored === transpileShared(name), "run: node script/sync-hypher-shared.mjs").toBe(true);
  });
});
