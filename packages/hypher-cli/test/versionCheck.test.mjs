import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  compareSemver,
  readCachedLatestVersion,
  recordLatestVersionHeader,
  staleCliNotice,
  VERSION_CACHE_TTL_MS,
} from "../src/versionCheck.mjs";

function tempEnv(extra = {}) {
  const home = mkdtempSync(path.join(os.tmpdir(), "hypher-ver-"));
  return { HOME: home, HYPHER_HOME: path.join(home, ".hypher"), ...extra };
}

test("compareSemver compares major, minor, and patch accurately", () => {
  assert.equal(compareSemver("0.3.3", "0.3.2"), 1);
  assert.equal(compareSemver("0.3.2", "0.3.2"), 0);
  assert.equal(compareSemver("0.3.1", "0.3.2"), -1);
  assert.equal(compareSemver("1.0.0", "0.99.99"), 1);
  assert.equal(compareSemver("not-a-ver", "0.3.2"), null);
});

test("recordLatestVersionHeader caches valid semver and staleCliNotice reports newer versions only", () => {
  const env = tempEnv();
  const now = 1_760_000_000_000;
  assert.equal(recordLatestVersionHeader("bad-value", env, now), false);
  assert.equal(readCachedLatestVersion(env, now), null);

  assert.equal(recordLatestVersionHeader("0.3.2", env, now), true);
  assert.equal(staleCliNotice(env, "0.3.2", now), null);

  assert.equal(recordLatestVersionHeader("0.4.0", env, now), true);
  const notice = staleCliNotice(env, "0.3.2", now);
  assert.equal(notice?.latest, "0.4.0");
  assert.match(notice?.text ?? "", /0\.4\.0 is available \(you have 0\.3\.2\)/);
  assert.match(notice?.fix ?? "", /@litterthanlit\/hypher-cli@latest init/);

  // Expired cache returns null.
  assert.equal(staleCliNotice(env, "0.3.2", now + VERSION_CACHE_TTL_MS + 1), null);
});

test("HYPHER_NO_UPDATE_CHECK=1 disables caching and notices", () => {
  const env = tempEnv({ HYPHER_NO_UPDATE_CHECK: "1" });
  assert.equal(recordLatestVersionHeader("9.9.9", env, 1_000), false);
  assert.equal(staleCliNotice(env, "0.3.2", 1_000), null);
});
