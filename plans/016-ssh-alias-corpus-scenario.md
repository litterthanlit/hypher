# Plan 016: The truth-check corpus has a scenario for a GitHub remote behind an SSH host alias

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index. Read `VERIFY.md` and `REVIEW.md` first.
>
> **Drift check (run first)**: `git diff --stat 9419b4e..HEAD -- packages/hypher-cli/test/truthCorpus.mjs packages/hypher-cli/test/truthCorpus.test.mjs packages/hypher-git/index.mjs docs/planning/Truth-Check-Corpus.md`
> If any of those changed, compare the "Current state" excerpts against the
> live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW (a test fixture and the numbers that describe it)
- **Depends on**: plans/009-ssh-host-alias-remotes.md (done)
- **Category**: tests
- **Planned at**: commit `9419b4e`, 2026-11-18

## Why this matters

A builder with two GitHub accounts writes their remote as
`git@github-work:acme/widgets.git`. Before plan 009, Hypher did not read
that as GitHub, so a resume in such a checkout stopped with "no remote".
Plan 009 fixed it with unit tests in `packages/hypher-git`.

The corpus is the place that measures what a resume concludes, with the
code `hypher resume` runs, and it has no alias scenario. If the fix
regressed in the path a resume takes, the false-alarm number would not
move. This plan adds the scenario.

## Current state

`packages/hypher-cli/test/truthCorpus.mjs` holds the scenarios. The group
for remote URL forms (lines 332–346) looks like this:

```js
  // The same repository under another remote URL form.
  { id: "url-https", group: "remote-url", story: "Remote switched from SSH to HTTPS",
    after: (w) => sh(w.laptop, "remote", "set-url", "origin", "https://github.com/acme/widgets.git"), expect: { stop: false, kind: "identical" } },
  ...
  { id: "url-renamed-remote", group: "remote-url", story: "The GitHub remote is named github, not origin",
    after: (w) => sh(w.laptop, "remote", "rename", "origin", "github"), expect: { stop: false, kind: "identical" } },
```

A scenario runs like this (line 438):

```js
function runScenario(scenario) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-corpus-"));
  try {
    const w = createWorld(root);
    (scenario.before ?? dirtyWork)(w);
    const saved = save(w.laptop);
    scenario.after?.(w);
    return grade(scenario, resume(w.dest ?? w.laptop, saved));
  } catch (error) {
    throw new Error(`${scenario.id}: ${error.stderr?.toString().trim() || error.message}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
```

and `resume` stops before the truth check when the checkout has no GitHub
remote:

```js
  if (!snapshot.repository) return { kind: "no-remote", stop: true };
```

The alias is resolved by asking `ssh -G <host>` (`sshHostName` in
`packages/hypher-git/index.mjs`, line 88). `ssh` reads the real user's
configuration whatever `HOME` says, so a test cannot give it a config file.
The existing unit test puts a fake `ssh` first on `PATH` instead
(`packages/hypher-git/index.test.mjs`, lines 527–537):

```js
    writeFileSync(path.join(bin, "ssh"), '#!/bin/sh\n[ "$1" = "-G" ] && [ "$2" = "github-work" ] && printf "hostname github.com\\n"\n');
    chmodSync(path.join(bin, "ssh"), 0o755);
    process.env.PATH = `${bin}:${saved}`;
    ...
    process.env.PATH = saved;
```

The corpus size is stated in these places at `9419b4e` (57 scenarios, 1
false alarm):

| Where | What it is | Change it? |
|---|---|---|
| `docs/planning/Truth-Check-Corpus.md`, line 7 and the table ending `\| **Total** \| **57** \| **12 (21.1%)** \| **1 (1.8%)** \|` | The corpus's own description | Yes |
| `VERIFY.md`, line 76: "Its rate is a rate over 57 scenarios" | A present-tense statement | Yes, the number only |
| `AGENTS.md`, line 13, and `docs/PLAN.md`, lines 74 and 223 | The owner's decision of October 13, 2026, with the numbers of that day | **No.** Dated history |

`packages/hypher-cli/test/truthCorpus.test.mjs` and
`.audit/fix-agent-context/check-docs.sh` do not state the number.

## Commands you will need

| Purpose | Command (from the repository root) | Expected on success |
|---|---|---|
| Install | `npm ci --ignore-scripts --no-audit --no-fund` | exit 0 |
| The corpus | `npm run baton:false-alarms` | exit 0; the totals line |
| CLI tests | `npm run test:cli` | exit 0 |
| Docs check | `bash .audit/fix-agent-context/check-docs.sh` | `ok agent-facing docs match shipped loop` |

Run each command on its own; do not chain commands.

## Scope

**In scope**:

- `packages/hypher-cli/test/truthCorpus.mjs` — one scenario, and the few lines that let a scenario put a fake `ssh` on `PATH`
- `docs/planning/Truth-Check-Corpus.md` — the size, the table, and one line for the new scenario
- `VERIFY.md` — the number on line 76, nothing else
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `packages/hypher-git/` and every `vendor/` copy. The behaviour is not changing.
- A scenario for an alias that `ssh` cannot explain. Today that resume stops
  with "no remote". Adding it would record a second false alarm and change a
  number `AGENTS.md` states; that is the owner's call (see Maintenance notes).
- `script/baton-false-alarms.mjs`.

## Git workflow

- Branch: `advisor/016-ssh-alias-corpus-scenario`, or the branch your operator named.
- One commit. A plain-sentence message ending with a `Verified:` line. The
  message says at the top that a check's fixture changed and why
  (`REVIEW.md`, item 19).
- Do NOT push or open a pull request unless the operator instructed it.

## Steps

### Step 1: Baseline

Install. Run `npm run baton:false-alarms` and `npm run test:cli`.

**Verify**: both exit 0; the totals line says 57 scenarios and 1 false
alarm. Copy the totals line. If not, STOP.

### Step 2: Add the scenario, and see it fail without the fake `ssh`

After `url-renamed-remote`, add:

```js
  { id: "url-ssh-alias", group: "remote-url", story: "Remote through an SSH host alias for GitHub (two accounts)",
    after: (w) => sh(w.laptop, "remote", "set-url", "origin", "git@github-work:acme/widgets.git"), expect: { stop: false, kind: "identical" } },
```

Run `npm run baton:false-alarms`.

**Verify**: the new row reads `no-remote (stop)` and `FALSE ALARM`, and the
command exits 0 or 1 depending on the rate. This shows the scenario notices
when the alias is not understood. (If the machine's own `ssh` configuration
happens to define `github-work`, the row passes already; say so and use a
host name that it does not define.)

### Step 3: Give the scenario its `ssh`

Let a scenario carry `ssh: { "<host>": "<real host>" }`. In `runScenario`,
when it does: write a fake `ssh` under the scenario's temp `root` that
prints `hostname <real host>` for `-G <host>` and nothing otherwise, make it
executable, put its folder first on `process.env.PATH` before `save`, and
restore `PATH` in the existing `finally`. Add
`ssh: { "github-work": "github.com" }` to the new scenario.

**Verify**: `npm run baton:false-alarms` → exit 0; the new row reads
`identical` and `ok`; totals: 58 scenarios, 1 false alarm, 0 missed alarms,
0 missed edits. Every other row is unchanged from Step 1.

### Step 4: The numbers

Confirm the table under "Current state" is complete:

`grep -rnE "\b57\b" AGENTS.md VERIFY.md REVIEW.md docs/PLAN.md docs/planning/Truth-Check-Corpus.md packages/hypher-cli/README.md`

In `docs/planning/Truth-Check-Corpus.md` and on `VERIFY.md` line 76, change
57 to 58 and any rate computed from it (1 of 58 is 1.7%). In the table,
the `remote-url` row becomes 8 scenarios and names the alias; the total
becomes 58 and `1 (1.7%)`. Leave the "False alarms before" column as it is
(`2` for the row, `12 (21.1%)` for the total): it records the 57 scenarios
measured before M1's fixes. Under the table add one line saying that the
alias scenario was added after that measurement, and that before the fix of
November 14, 2026 it stopped with "no remote". Bring the SSH alias note
(line 50) up to date. Leave `AGENTS.md` and
`docs/PLAN.md` alone: they record the numbers of October 13, 2026.

**Verify**:
- `npm run test:cli` → exit 0.
- The docs check passes.
- `git status --short` → only in-scope files.

Commit.

## Test plan

- The scenario itself, shown failing in Step 2 without the fake `ssh` and
  passing in Step 3 with it.
- `npm run test:cli` covers the pinned count.

## Done criteria

- [ ] `npm run baton:false-alarms` exits 0 with 58 scenarios, 1 false alarm, 0 missed alarms, 0 missed edits
- [ ] `npm run test:cli` exits 0; the docs check passes
- [ ] `git diff 9419b4e..HEAD --stat -- packages/hypher-git packages/hypher-cli/src packages/hypher-cli/vendor` prints nothing
- [ ] `docs/planning/Truth-Check-Corpus.md` and `VERIFY.md` say 58; `AGENTS.md` and `docs/PLAN.md` are untouched
- [ ] The commit says a check's fixture changed, and ends with a `Verified:` line
- [ ] `plans/README.md` status row updated

## STOP conditions

- Any other scenario's row changes.
- The fake `ssh` cannot be made to apply to one scenario only (it leaks into
  the next scenario's run).
- The search in Step 4 finds a present-tense statement of the size in a file this plan does not list.

## Maintenance notes

- **Owner decision this plan leaves open:** an alias that `ssh` cannot
  explain still stops a resume with "no remote". As a scenario it would be a
  second known false alarm (2 of 59, 3.4%). Honest, and it changes a number
  stated in `AGENTS.md`.
- **Reviewer focus:** `REVIEW.md` items 9 and 19. Only one row was added; no
  expectation of an existing scenario changed; `PATH` is restored.
