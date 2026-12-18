(function (root, factory) {
  const exported = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = exported;
  } else {
    root.HYPHER_DEMO_DATA = exported;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const REPO_URL = "https://github.com/litterthanlit/hypher";

  const SOURCES = {
    originalItem01: {
      label: "Original Item 01 in docs/PLAN.md (89ee155)",
      url: `${REPO_URL}/blob/89ee1552ecf1b455f4b1b67a59b742325d84048e/docs/PLAN.md#known-gaps`,
      sha: "89ee155",
    },
    initialPatch: {
      label: "Initial PR #179 patch (aba905b)",
      url: `${REPO_URL}/commit/aba905be23607f47808c8006186fc8a66891389d`,
      sha: "aba905b",
    },
    followUpPatch: {
      label: "Follow-up correction (4281f17)",
      url: `${REPO_URL}/commit/4281f17f723c1159914235bf39631bb41c36b2d5`,
      sha: "4281f17",
    },
    pr179: {
      label: "Pull Request #179",
      url: `${REPO_URL}/pull/179`,
      sha: "0c7181c",
    },
    mergeCommit: {
      label: "Merge commit on main (0c7181c)",
      url: `${REPO_URL}/commit/0c7181cb6a193166474fc37b74f6dc88ded4d2f1`,
      sha: "0c7181c",
    },
    prCiRun: {
      label: "GitHub PR CI run #49044511796",
      url: `${REPO_URL}/actions/runs/49044511796`,
      sha: "4281f17",
    },
    npmRelease: {
      label: "npm @litterthanlit/hypher-cli@0.4.0",
      url: "https://registry.npmjs.org/@litterthanlit%2fhypher-cli/0.4.0",
      sha: "1eea939",
    },
    npmCommit: {
      label: "Published CLI source commit (1eea939)",
      url: `${REPO_URL}/commit/1eea939e17b92c357d490849e0fb65ad8563cb30`,
      sha: "1eea939",
    },
  };

  const ORIGINAL_REQUIREMENTS = [
    {
      id: "req-1",
      title: "Block sensitive command data before persistence",
      plain: "A synthetic sensitive value in a check command must never enter a new evidence buffer, outbox queue, request, or log — while ordinary safe checks still pass.",
      statusByRevision: {
        initial: { tone: "warn", label: "Partial gap" },
        merged: { tone: "ok", label: "Met in code" },
      },
      evidenceByRevision: {
        initial: "Shared check-command allowlist blocked credential URLs and non-allowlisted env vars, but directory prefixes (`cd <dir>`) skipped `isSafeArg` token checks.",
        merged: "Directory tokens tightened (`isSafeArg && isSafeRelativeDir`) in `4281f17`; synthetic sensitive marker tests passed across CLI and server suites.",
      },
      sourceKey: "originalItem01",
    },
    {
      id: "req-2",
      title: "Permit only explicitly safe check commands — never rewrite",
      plain: "Allow only explicitly safe command forms and environment values. Drop ambiguous commands outright instead of rewriting them. Revalidate previously queued evidence and enforce independently on the server.",
      statusByRevision: {
        initial: { tone: "fail", label: "Gap found" },
        merged: { tone: "ok", label: "Met in code" },
      },
      evidenceByRevision: {
        initial: "Review caught two gaps in `aba905b`: `playwright --list` (a list-only command that runs zero tests) was still allowlisted, and legacy V1 hook evidence wasn't re-filtered before carry-forward or V1/ledger seal writes.",
        merged: "Removed `--list` from Playwright flags and added allowlist revalidation across legacy carry-forward, V1 handoff writes, and ledger writes in `4281f17`, backed by 129 focused regression tests + PR CI.",
      },
      sourceKey: "originalItem01",
    },
    {
      id: "req-3",
      title: "Keep pairing codes out of logs & reconcile WHAT-LEAVES.md",
      plain: "Redact temporary device/user pairing codes across normal, failed, and truncated local request logs, and align WHAT-LEAVES.md with actual routine (3) vs. pre-seal (8) limits and ledger fields.",
      statusByRevision: {
        initial: { tone: "ok", label: "Met in code" },
        merged: { tone: "ok", label: "Met in code" },
      },
      evidenceByRevision: {
        initial: "`sentLogLine` in `packages/hypher-cli/src/api.mjs` redacts `deviceCode` and `userCode` to `\"[redacted]\"` before serialization; `WHAT-LEAVES.md` updated and covered by `whatLeaves.test.mjs`.",
        merged: "Unchanged from initial patch; `WHAT-LEAVES.md` updated with two additional lines documenting V1/ledger hook revalidation in `4281f17`.",
      },
      sourceKey: "originalItem01",
    },
    {
      id: "req-4",
      title: "Verify focused tests and keep release approval separate",
      plain: "Run focused CLI, web checkpoint, and packaged stub rehearsal checks. The founder handles release publication and the installed-candidate live trial separately.",
      statusByRevision: {
        initial: { tone: "warn", label: "Release pending" },
        merged: { tone: "warn", label: "Release pending" },
      },
      evidenceByRevision: {
        initial: "Local tests and stub rehearsal ran on `aba905b`, before review fixes were applied. No package published.",
        merged: "Follow-up `4281f17` passed PR CI (`49044511796`) before PR #179 merged (`0c7181c`), but when checked on December 14, 2026, npm `latest` still pointed to `0.4.0` from `1eea939` (Nov 19). Live install and customer use remain unverified.",
      },
      sourceKey: "originalItem01",
    },
  ];

  const FINDINGS = [
    {
      id: "finding-playwright-list",
      scope: "in-scope",
      scopeLabel: "Item 01 · Privacy & safe check commands",
      title: "Playwright list-only flag (`--list`) still accepted as a passing check",
      summary: "The initial patch removed `pytest --collect-only` as a non-running command, but left `playwright test --list` in the allowlist — allowing a listing-only command that executes zero tests to be recorded as exit 0.",
      statusByRevision: {
        initial: { tone: "fail", label: "Open on aba905b" },
        merged: { tone: "ok", label: "Closed on 4281f17" },
      },
      openReason: "Still open on aba905b: `RUNNER_FLAGS.playwright` permits `--list`, so a non-running command can pass `isCheckCommand`. Requires both a fix commit and a passing regression check to close.",
      closureReason: "Closed by code change + passing regression check (a code edit alone never closes a finding): removed `--list` from `RUNNER_FLAGS.playwright` in `hypher-web/shared/checkCommand.ts` (and vendored CLI copy) AND verified rejection in `hookEvidence.test.mjs` + `handoffCheckpoint.test.ts` under PR CI run `49044511796`.",
      codeSnippet: {
        file: "hypher-web/shared/checkCommand.ts (line 97)",
        before: '- playwright: flags(["--list", "-x"], ["--project", "--grep", ...]),',
        after: '+ playwright: flags(["-x"], ["--project", "--grep", ...]),',
      },
      supportingCheck: {
        command: "node --test packages/hypher-cli/test/hookEvidence.test.mjs && npx vitest run shared/handoffCheckpoint.test.ts",
        initialObserved: "Not yet covered on aba905b: no regression test rejected `playwright test --list`.",
        observed: "Observed in GitHub PR CI run #49044511796 on commit 4281f17 (checks, node-20, node-22 passed). Positive control `npx playwright test` remains accepted; `npx playwright test --list` is rejected.",
      },
      initialSourceKey: "initialPatch",
      sourceKey: "followUpPatch",
    },
    {
      id: "finding-cd-prefix",
      scope: "in-scope",
      scopeLabel: "Item 01 · Privacy & safe check commands",
      title: "Directory prefix (`cd <dir>`) skipped safe-token validation",
      summary: "`parseCdPrefix` checked `isSafeRelativeDir(parts[1])` without also checking `isSafeArg(parts[1])`, leaving a narrower check than ordinary positional arguments against `@` userinfo or unexpected characters.",
      statusByRevision: {
        initial: { tone: "fail", label: "Open on aba905b" },
        merged: { tone: "ok", label: "Closed on 4281f17" },
      },
      openReason: "Still open on aba905b: `parseCdPrefix` does not run `isSafeArg(parts[1])`. Requires both the tightened check and passing regression tests.",
      closureReason: "Closed by code change + passing check: `parseCdPrefix` now requires both `isSafeArg(parts[1])` and `isSafeRelativeDir(parts[1])`, verified by focused CLI/web suites and PR CI run `49044511796`.",
      codeSnippet: {
        file: "hypher-web/shared/checkCommand.ts (line 336)",
        before: '- return isSafeRelativeDir(parts[1]) ? parts[1] : null;',
        after: '+ return isSafeArg(parts[1]) && isSafeRelativeDir(parts[1]) ? parts[1] : null;',
      },
      supportingCheck: {
        command: "node script/sync-hypher-shared.mjs --check && npm run test:cli && npm run test:web",
        initialObserved: "Not yet tightened on aba905b.",
        observed: "Observed in PR CI run #49044511796 on commit 4281f17; vendored CLI copy verified in sync.",
      },
      initialSourceKey: "initialPatch",
      sourceKey: "followUpPatch",
    },
    {
      id: "finding-legacy-seal-evidence",
      scope: "in-scope",
      scopeLabel: "Item 01 · Privacy & safe check commands",
      title: "Older hook evidence could carry forward into V1 and ledger seals unvalidated",
      summary: "The initial patch enforced `isCheckCommand` on new extraction, outbox flush, and `/api/cli/checkpoints`, but did not re-filter legacy hook evidence carried into V1 seals or check the allowlist on new V1 and ledger writes before provenance downgrade.",
      statusByRevision: {
        initial: { tone: "fail", label: "Open on aba905b" },
        merged: { tone: "ok", label: "Closed on 4281f17" },
      },
      openReason: "Still open on aba905b: allowlist validation covered checkpoints and outbox, not V1 carry-forward or V1/ledger seal writes.",
      closureReason: "Closed by code change + passing check: added allowlist filtering in `handoffSeal.ts`, `structuredHandoffs.ts`, and `ledgerApi.ts`, covered by new regression tests in `handoffSeal.test.ts`, `structuredHandoffs.test.ts`, and `ledgerHuman.test.ts` (1,674 web tests passed in PR CI run `49044511796`). Note: existing historical rows already stored in production were not scrubbed.",
      codeSnippet: {
        file: "hypher-web/shared/handoffSeal.ts · convex/structuredHandoffs.ts · convex/ledgerApi.ts",
        before: "- Legacy V1 hook evidence carried forward without re-checking isCheckCommand.",
        after: "+ Filtered legacy V1 hook evidence before carry-forward; validated new V1 & ledger writes while keeping explicit agent reports and historic reads compatible.",
      },
      supportingCheck: {
        command: "cd hypher-web && npx vitest run shared/handoffSeal.test.ts convex/structuredHandoffs.test.ts convex/ledgerHuman.test.ts",
        initialObserved: "Not yet covered on aba905b.",
        observed: "Observed in PR CI run #49044511796 on commit 4281f17 (114 focused web tests + 1,674 full web suite passed).",
      },
      initialSourceKey: "initialPatch",
      sourceKey: "followUpPatch",
    },
    {
      id: "finding-background-launch",
      scope: "separate-issue",
      scopeLabel: "Separate open issue · Prior Item 05 (outside #179 scope)",
      title: "Background check launch without confirmed completion still appears as exit 0",
      summary: "General evidence accuracy is tracked separately from Item 01's privacy scope. In `packages/hypher-cli/src/evidence.mjs`, a `PostToolUse` hook event for a backgrounded test launch returns successfully before the test finishes, which can be recorded as exit 0 instead of Unknown.",
      statusByRevision: {
        initial: { tone: "unknown", label: "Separate · Remains unknown" },
        merged: { tone: "unknown", label: "Separate · Remains unknown" },
      },
      openReason: "Not closed by PR #179. A test launch without confirmed completion must remain Unknown even when the launch command itself returned exit 0.",
      closureReason: "Not closed by PR #179. A test launch without confirmed completion must remain Unknown even when the launch command itself returned exit 0.",
      codeSnippet: {
        file: "packages/hypher-cli/src/evidence.mjs (extractBashEvidence)",
        before: 'if (event === "PostToolUse") {\n  if (input.tool_response?.interrupted === true) return null;\n  return { command, exitCode: 0 }; // launch return != test completion\n}',
        after: "Required future behavior (Item 05): stay Unknown until actual process completion is observed, and preserve conflicting later failures.",
      },
      supportingCheck: {
        command: "Reproduced in isolated synthetic hook check (see docs/PLAN.md · Known gaps · 05)",
        initialObserved: "Outcome: Unresolved outside PR #179. Kept visible so a green launch is never mistaken for a completed test run.",
        observed: "Outcome: Unresolved outside PR #179. Kept visible so a green launch is never mistaken for a completed test run.",
      },
      initialSourceKey: "originalItem01",
      sourceKey: "originalItem01",
    },
  ];

  const CHECKS_BY_REVISION = {
    initial: [
      {
        id: "chk-init-agent",
        provenance: "Agent report",
        tone: "warn",
        status: "Superseded by follow-up",
        name: "Local test suites on initial patch (aba905b)",
        detail: "Author commit reported 1,671 web tests, 263 CLI tests, typecheck, rule lints, sync checks, and 18/18 baton:rehearse against a stub service.",
        limit: "Ran before review findings (`playwright --list`, `parseCdPrefix`, V1/ledger carry-forward) were fixed.",
        sourceKey: "initialPatch",
      },
      {
        id: "chk-init-bg",
        provenance: "Evidence rule · open limitation",
        tone: "unknown",
        status: "Unknown · completion unconfirmed",
        name: "Test launch without completion (e.g., backgrounded `npm test`)",
        detail: "Required outcome: an uncompleted background test launch must remain Unknown — never Passed — even when the launch command returns exit 0. Known current limitation: legacy hook extraction in `packages/hypher-cli/src/evidence.mjs` can still falsely record that launch as exit 0.",
        limit: "Separate open issue (Prior Item 05); do not count a launch return as proof that tests passed until completion is observed.",
        sourceKey: "originalItem01",
      },
    ],
    merged: [
      {
        id: "chk-ci",
        provenance: "Observed CI",
        tone: "ok",
        status: "Passed on 4281f17",
        name: "GitHub Actions PR CI (#49044511796)",
        detail: "All 3 CI jobs (`checks`, `node-20`, `node-22`) passed on PR head `4281f17` before merge into `main` (`0c7181c`).",
        limit: "Covers automated suites only. Does not test the live deployed site, published npm package, or a real Claude Code / Codex session.",
        sourceKey: "prCiRun",
      },
      {
        id: "chk-rehearse",
        provenance: "Agent report",
        tone: "warn",
        status: "Passed against stub service",
        name: "Packaged CLI rehearsal (`npm run baton:rehearse` · 18/18)",
        detail: "Commit `4281f17` reported 1,674 web tests, 263 CLI tests, shared sync checks, and 18/18 packaged CLI rehearsal checks passing.",
        limit: "Rehearsal uses a local stub service, not the intended hosted service. A stub pass cannot substitute for an installed-candidate live trial.",
        sourceKey: "followUpPatch",
      },
      {
        id: "chk-bg-unknown",
        provenance: "Evidence rule · open limitation",
        tone: "unknown",
        status: "Unknown · completion unconfirmed",
        name: "Test launch without confirmed completion",
        detail: "Required outcome: a command that launches a test runner in the background without confirmed completion must remain Unknown — never Passed — even when the launch returns exit 0.",
        limit: "Known current limitation: legacy hook extraction in `packages/hypher-cli/src/evidence.mjs` can still falsely record that launch as exit 0 (tracked separately in Prior Item 05).",
        sourceKey: "originalItem01",
      },
      {
        id: "chk-live-missing",
        provenance: "Missing proof",
        tone: "unknown",
        status: "Not verified",
        name: "Clean npm install, deployed service & external builder use",
        detail: "No verified install of a post-#179 npm package, no live production check, and no real Claude Code / Codex session recorded for this fix.",
        limit: "Hypher never infers live customer availability from a merged commit or passing CI.",
        sourceKey: "npmRelease",
      },
    ],
  };

  const RELEASE_FACT = {
    observedDate: "December 14, 2026",
    mainCommit: "0c7181cb6a193166474fc37b74f6dc88ded4d2f1",
    mainShort: "0c7181c",
    prHeadCommit: "4281f17f723c1159914235bf39631bb41c36b2d5",
    prHeadShort: "4281f17",
    npmPackage: "@litterthanlit/hypher-cli",
    npmVersion: "0.4.0",
    npmGitHead: "1eea939e17b92c357d490849e0fb65ad8563cb30",
    npmGitHeadShort: "1eea939",
    npmPublishedNote: "PR #159 · November 19, 2026 (predates PR #179)",
    npmIntegrity: "sha512-z2xhy2fCQf9+BH7ZDofRs7BcfV59TP85Hco8wdKFASBzj1Sq0Q3WZyZjRL0r0H/mQCaHRByHP5+gLMPnzlaGSg==",
    recheckCommand: "npm view @litterthanlit/hypher-cli@latest version gitHead --json",
  };

  const REVISIONS = {
    merged: {
      id: "merged",
      tabLabel: "Corrected & merged · 0c7181c",
      shortSha: "0c7181c",
      prHeadSha: "4281f17",
      date: "Merged Dec 13, 2026 · Checked Dec 14, 2026",
      verdictTone: "warn",
      verdictBadge: "Release hold · Unresolved",
      headline: "Privacy fix merged. Published CLI still predates it.",
      subhead: "On December 13, 2026, follow-up 4281f17 closed all three review findings and passed PR CI (#49044511796) before PR #179 merged into main as 0c7181c. When checked on December 14, 2026, npm latest (@litterthanlit/hypher-cli@0.4.0) still pointed to 1eea939 from November 19 — before #179 — and live user availability was unverified.",
      stages: [
        { id: "requested", label: "Requested", state: "Approved", tone: "ok", target: "section-request" },
        { id: "reviewed", label: "Reviewed", state: "3 closed", tone: "ok", target: "section-findings" },
        { id: "tested", label: "Tested", state: "PR CI passed", tone: "ok", target: "section-checks" },
        { id: "merged", label: "Merged", state: "0c7181c", tone: "ok", target: "section-release" },
        { id: "published", label: "Published", state: "Old 0.4.0", tone: "warn", target: "section-release" },
        { id: "available", label: "Available to users", state: "Unverified", tone: "unknown", target: "section-release" },
      ],
      decision: {
        title: "One unresolved decision: release and verify a new CLI candidate",
        explanation: "Code review and PR CI (#49044511796) passed on tested head 4281f17 before PR #179 merged into main as 0c7181c, but when checked on December 14, 2026, npm latest still served 0.4.0 (commit 1eea939) without the privacy allowlist or pairing-code log redaction. Recheck npm before making any current release claim — a version string alone cannot prove the fix shipped; compare source ancestry and package digest.",
        nextInstructions: "Prepare a release candidate containing #179. Identify its source and package digest. Verify a clean install and the original privacy cases against the intended service. Report remaining unknowns. Wait for release approval.",
        recheckButtonLabel: "Simulate recheck (missing release evidence)",
      },
    },
    initial: {
      id: "initial",
      tabLabel: "Initial patch · aba905b",
      shortSha: "aba905b",
      prHeadSha: "aba905b",
      date: "Opened Dec 12, 2026 · Before follow-up fix",
      verdictTone: "fail",
      verdictBadge: "Hold before merge · 3 findings open",
      headline: "Initial patch leaves three privacy and command-check gaps.",
      subhead: "The first PR #179 patch (aba905b) added the shared command allowlist and pairing-code redaction, but independent review caught Playwright --list acceptance, an incomplete cd-prefix token check, and unvalidated legacy hook evidence in V1/ledger seals.",
      stages: [
        { id: "requested", label: "Requested", state: "Approved", tone: "ok", target: "section-request" },
        { id: "reviewed", label: "Reviewed", state: "3 open", tone: "fail", target: "section-findings" },
        { id: "tested", label: "Tested", state: "Pre-fix only", tone: "warn", target: "section-checks" },
        { id: "merged", label: "Merged", state: "Not yet", tone: "unknown", target: "section-release" },
        { id: "published", label: "Published", state: "Old 0.4.0", tone: "warn", target: "section-release" },
        { id: "available", label: "Available to users", state: "Unverified", tone: "unknown", target: "section-release" },
      ],
      decision: {
        title: "Hold merge: close three review findings with regression checks",
        explanation: "Before merging PR #179, reject Playwright --list, tighten parseCdPrefix with isSafeArg, and revalidate legacy/new hook evidence across V1 and ledger seal writes. A code edit alone will not close these findings — each needs a passing regression check on the new commit.",
        nextInstructions: "Fix the three review findings on #179 (aba905b): reject Playwright --list, apply isSafeArg in parseCdPrefix, and revalidate legacy and new hook evidence on V1 and ledger seals. Add failing-first regression tests, sync vendored files, rerun CLI/web/rehearsal checks, and push a new commit for recheck.",
        recheckButtonLabel: "Simulate recheck (code edited without checks)",
      },
    },
  };

  function runSimulatedRecheck(revisionId, scenario) {
    if (revisionId === "initial") {
      return {
        resolved: false,
        tone: "fail",
        badge: "Still unresolved · Hold",
        headline: "Code edits alone cannot close review findings.",
        summary: "Simulated recheck on aba905b: without a new commit AND passing regression checks covering Playwright --list, parseCdPrefix, and V1/ledger seal evidence, all 3 findings stay Open.",
        missing: [
          "New commit addressing all 3 findings (switch to “Corrected & merged · 0c7181c” to see them closed with CI proof)",
          "Observed PR CI run passing on the updated commit",
          "Published CLI package built from a commit containing #179",
        ],
      };
    }

    if (scenario === "background-launch") {
      return {
        resolved: false,
        tone: "unknown",
        badge: "Unknown · Unresolved",
        headline: "Background test launch returned 0, but completion is unconfirmed.",
        summary: "Simulated recheck: a background check launch returned a successful tool call without confirmed test completion, and npm latest still points to 1eea939. Hypher keeps the outcome Unknown and the release Unresolved.",
        missing: [
          "Confirmed completion exit code (a launch returning 0 does not prove tests finished or passed)",
          "Published npm package with gitHead descending from 0c7181c and recorded SHA-512 digest",
          "Clean-environment install and live privacy check against the intended service",
        ],
      };
    }

    return {
      resolved: false,
      tone: "warn",
      badge: "Still unresolved · Release missing",
      headline: "Recheck stayed unresolved: npm still serves 0.4.0 from 1eea939.",
      summary: "Simulated recheck (missing release evidence): npm metadata still reports version 0.4.0 at commit 1eea939 (predating merge 0c7181c), and no clean install or live service verification was recorded. Hypher refuses to clear the release.",
      missing: [
        "Published CLI artifact descending from 0c7181c (source ancestry + package SHA-512 digest)",
        "Clean-environment install verification (browser approval, doctor, privacy checks)",
        "Live deployed service check and real Claude Code / Codex session observation",
      ],
    };
  }

  return {
    PROTOTYPE_LABEL: "Prototype · historical example",
    OBSERVED_DATE: "December 14, 2026",
    PR_NUMBER: 179,
    PR_TITLE: "Safe command evidence allowlist and private request logs",
    SCOPE_NOTE: "Scope: privacy and safe command capture (original Item 01). General evidence accuracy (background launches, skipped tests) is tracked separately in Prior Item 05.",
    SOURCES,
    ORIGINAL_REQUIREMENTS,
    FINDINGS,
    CHECKS_BY_REVISION,
    RELEASE_FACT,
    REVISIONS,
    runSimulatedRecheck,
  };
});
