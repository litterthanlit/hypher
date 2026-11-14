# Plan 009: A checkout whose GitHub remote goes through an SSH host alias is recognised as that GitHub repository

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat d6d4090..HEAD -- packages/hypher-git packages/hypher-cli/vendor/hypher-git.mjs extensions/cursor/scripts/vendor/hypher-git.mjs script/sync-hypher-git.mjs hypher-web/shared/githubRepo.ts`
> If any of those changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `d6d4090`, 2026-11-14

## Why this matters

A developer with two GitHub accounts (work and personal) usually gives each
its own SSH key through a host alias in `~/.ssh/config`:

```
Host github-work
  HostName github.com
  IdentityFile ~/.ssh/id_work
```

and clones with `git@github-work:acme/widgets.git`. Hypher identifies a
project by its GitHub repository, read from the remote URL. That URL does not
contain `github.com`, so Hypher reads it as "no GitHub remote": `hypher
resume` says there is no note for this repository, hooks stay silent, and the
repository cannot be linked. `docs/planning/Truth-Check-Corpus.md` lists this
under Limits, and the owner decided on November 12, 2026 to fix it before the
product goes to anyone else (`docs/PLAN.md`, "Review of November 12, 2026",
decision 5).

## Current state

### Where the remote is read: `packages/hypher-git/index.mjs`

The file header (lines 1–8):

```js
/**
 * Hypher git helpers. Node built-ins only, synchronous, read-only against the
 * real repository. Git failures return null or empty values; nothing throws.
 *
 * Canonical source: packages/hypher-git/index.mjs.
 * Vendored copy: extensions/cursor/scripts/vendor/hypher-git.mjs
 * (refresh with `node script/sync-hypher-git.mjs`; do not edit the copy).
 */
import { execFileSync } from "node:child_process";
```

`normalizeGitHubRepo` (lines 46–74) turns a remote URL into `owner/repo`:

```js
export function normalizeGitHubRepo(input) {
  const raw = (input ?? "").trim();
  if (!raw) return null;

  let value = raw.replace(/\.git$/i, "");
  const sshMatch = value.match(/^git@github\.com:(.+)$/i);
  if (sshMatch?.[1]) {
    value = sshMatch[1];
  } else if (/github\.com/i.test(value)) {
    ...
  }

  value = value.replace(/^\/+/, "").replace(/\.git$/i, "");
  if (!/^[\w.-]+\/[\w.-]+$/.test(value)) return null;
  return value;
}
```

For `git@github-work:acme/widgets.git` neither branch matches, the final
pattern fails on the `@` and `:`, and the result is `null`.

**Do not change `normalizeGitHubRepo`.** Its comment says it "Mirrors
hypher-web/shared/githubRepo.ts exactly (a parity test enforces it)". It is a
pure function used on the server too, where there is no SSH configuration to
read. The alias must be resolved on the machine, before normalising.

The three places a remote is read:

```js
// lines 84–92
export function remoteUrl(cwd, { timeoutMs } = {}) {
  const origin = git(cwd, ["remote", "get-url", "origin"], { timeoutMs });
  if (origin) return origin;
  const names = (git(cwd, ["remote"], { timeoutMs }) ?? "")
    .split("\n").map((line) => line.trim()).filter(Boolean);
  if (names.length === 0) return null;
  const name = names.includes("origin") ? "origin" : names[0];
  return git(cwd, ["remote", "get-url", name], { timeoutMs }) || null;
}
```

`remoteUrl` is used by `repoIdentity` (`const remote = remoteUrl(cwd, opts);`
then `repository: normalizeGitHubRepo(remote)`) and by `truthCheck`
(`const repository = normalizeGitHubRepo(remoteUrl(cwd));`).

The third reads the config directly, in `handoffRepoSnapshot`:

```js
const HANDOFF_GITHUB_REMOTE = /(?:github\.com[:/])([^/]+\/[^/]+?)(?:\.git)?\/?$/;
...
export function handoffRepoSnapshot(cwd) {
  const remote = git(cwd, ["config", "--get", "remote.origin.url"]);
  const repository = remote?.match(HANDOFF_GITHUB_REMOTE)?.[1] ?? null;
```

The `git()` helper and its timeout constant in the same file:

```js
export const GIT_TIMEOUT_MS = 10_000;
...
export function git(cwd, args, { env, timeoutMs = GIT_TIMEOUT_MS, trim = true, input } = {}) {
  try {
    const out = execFileSync("git", args, { encoding: "utf8", timeout: timeoutMs, maxBuffer: GIT_MAX_BUFFER, stdio: [...], ... });
    return trim ? out.trim() : out;
  } catch {
    return null;
  }
}
```

### The vendored copies

`node script/sync-hypher-git.mjs` copies `packages/hypher-git/index.mjs`,
byte for byte, to `packages/hypher-cli/vendor/hypher-git.mjs` and
`extensions/cursor/scripts/vendor/hypher-git.mjs`. With `--check` it exits 1
when a copy is stale, and CI runs that. Edit only the source, then run the
script without `--check`.

### How SSH resolves an alias

`ssh -G <host>` prints the configuration OpenSSH would use for that host and
exits without connecting to anything. One of its lines is
`hostname <real host>`. With no matching entry in the user's config it prints
`hostname <host>` unchanged. `ssh` may not be installed at all (it is not on
the machine this plan was written on), so the code must treat a missing or
failing `ssh` as "cannot tell" and the tests must not depend on a real one.

### Tests

`packages/hypher-git/index.test.mjs` uses `node:test`. Its helper `tempRepo`
takes a `remote` option, and the exemplar to model on is:

```js
test("repoIdentity prefers origin, else the first remote, else null", () => {
```

and, for normalising:

```js
test("normalizeGitHubRepo reads ssh, https, .git, trailing slash, and owner/repo", () => {
  ...
  assert.equal(normalizeGitHubRepo("ssh://git@github.com/acme/widgets.git"), "acme/widgets");
  assert.equal(normalizeGitHubRepo("ssh://git@ssh.github.com:443/acme/widgets.git"), "acme/widgets");
```

## Design decisions (made in this plan)

1. **Resolve on the machine, at the three read sites.** A remote in the
   `user@host:path` form whose host is not GitHub is looked up with
   `ssh -G`. If the real host is `github.com` or `ssh.github.com`, the remote
   is treated as `git@github.com:<path>`. Anything else is left exactly as it
   was. `normalizeGitHubRepo` and the server are untouched.
2. **The lookup is injectable.** `resolveSshAlias(remote, resolve)` takes the
   lookup function as a parameter that defaults to the real one, so every
   case is tested without `ssh`.
3. **Only a plain host name is ever passed to `ssh`.** The host must match
   `^[A-Za-z0-9][A-Za-z0-9._-]*$`. A value that starts with `-` could be read
   as an option, so it is never passed.
4. **No lookup for remotes that already work.** A host of `github.com` or
   ending `.github.com`, and every URL with a scheme (`https://`, `ssh://`),
   skips the lookup. So existing checkouts spawn no extra process.
5. **Failure is silent and safe.** A missing `ssh`, a timeout, or output
   without a `hostname` line means the remote is returned unchanged, which is
   today's behaviour.

## Commands you will need

| Purpose | Command (from the repository root) | Expected on success |
|---|---|---|
| Git helper tests | `npm run test:git` | exit 0; 18 passed at planning time |
| CLI tests | `npm run test:cli` | exit 0; 207 passed at planning time |
| Cursor plugin tests | `npm run test:cursor` | exit 0, 23 passed |
| Write the vendored copies | `node script/sync-hypher-git.mjs` | exit 0 |
| Check the vendored copies | `node script/sync-hypher-git.mjs --check` | exit 0, no output |
| Truth-check corpus | `npm run baton:false-alarms` | exit 0 |
| Web parity test | `cd hypher-web && npx vitest run tools/hypher-git.test.mjs` | all pass (needs `npm ci --ignore-scripts --no-audit --no-fund` first) |

Run each command on its own; do not chain commands with `&&` or `;`.

## Scope

**In scope**:

- `packages/hypher-git/index.mjs`
- `packages/hypher-git/index.test.mjs`
- `packages/hypher-cli/vendor/hypher-git.mjs` and
  `extensions/cursor/scripts/vendor/hypher-git.mjs` — only by running
  `node script/sync-hypher-git.mjs`
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `normalizeGitHubRepo` in `packages/hypher-git/index.mjs`, and
  `hypher-web/shared/githubRepo.ts`. The parity test must pass unchanged.
- `packages/hypher-cli/package.json` (no version bump).
- `packages/hypher-cli/test/truthCorpus.mjs` and
  `docs/planning/Truth-Check-Corpus.md`. Adding a corpus scenario and
  updating that document are the reviewer's follow-up.
- Remotes on hosts other than GitHub (GitLab, Bitbucket). A project is bound
  to a GitHub repository by `docs/PRODUCT.md`.
- `url.<base>.insteadOf` rewrites. `git remote get-url` already applies them.

## Git workflow

- Branch: `advisor/009-ssh-host-alias-remotes`, or the branch your operator named.
- One commit. Plain-sentence message, for example:
  `A GitHub remote through an SSH host alias is read as that GitHub repository`
- Do NOT push or open a pull request unless the operator instructed it.

## Steps

### Step 1: Baseline

Run `npm run test:git`, `npm run test:cli`, `npm run test:cursor`, and
`node script/sync-hypher-git.mjs --check`.

**Verify**: all exit 0. If not, STOP.

### Step 2: Tests first

Add to `packages/hypher-git/index.test.mjs` (import `resolveSshAlias` and
`sshHostName` from `./index.mjs`, and `chmodSync`, `mkdirSync` from
`node:fs` if not already imported):

```js
test("an SSH host alias that stands for GitHub is read as the GitHub remote", () => {
  const github = () => "github.com";
  assert.equal(resolveSshAlias("git@github-work:acme/widgets.git", github), "git@github.com:acme/widgets.git");
  assert.equal(resolveSshAlias("github-work:acme/widgets", github), "git@github.com:acme/widgets");
  assert.equal(resolveSshAlias("git@gh:acme/widgets.git", () => "ssh.github.com"), "git@github.com:acme/widgets.git");
  assert.equal(normalizeGitHubRepo(resolveSshAlias("git@github-work:acme/widgets.git", github)), "acme/widgets");
});

test("a remote that is not an alias for GitHub is left exactly as it was", () => {
  const never = () => { throw new Error("the lookup must not run"); };
  // Already GitHub, or a URL with a scheme: no lookup at all.
  for (const remote of ["git@github.com:acme/widgets.git", "https://github.com/acme/widgets.git", "ssh://git@github.com/acme/widgets.git",
    "git@ssh.github.com:acme/widgets.git", "file:///srv/git/widgets.git", "/srv/git/widgets.git", "", null, undefined]) {
    assert.equal(resolveSshAlias(remote, never), remote);
  }
  // Looked up, and it is another host, or the lookup cannot tell.
  assert.equal(resolveSshAlias("git@gitlab-work:acme/widgets.git", () => "gitlab.com"), "git@gitlab-work:acme/widgets.git");
  assert.equal(resolveSshAlias("git@github-work:acme/widgets.git", () => null), "git@github-work:acme/widgets.git");
  assert.equal(resolveSshAlias("git@github-work:acme/widgets.git", () => "github.com.evil.example"), "git@github-work:acme/widgets.git");
});

test("a host that could be read as an option is never handed to ssh", () => {
  const seen = [];
  const record = (host) => { seen.push(host); return "github.com"; };
  assert.equal(resolveSshAlias("git@-oProxyCommand=x:acme/widgets.git", record), "git@-oProxyCommand=x:acme/widgets.git");
  assert.deepEqual(seen, []);
  assert.equal(sshHostName("-G"), null);
  assert.equal(sshHostName("bad host"), null);
});

test("sshHostName reads the hostname line of ssh -G, and says null when ssh is missing or silent", () => {
  const dir = tempDir();
  try {
    const bin = path.join(dir, "bin");
    mkdirSync(bin);
    // A stand-in for ssh: answers `-G github-work` the way OpenSSH prints a resolved config.
    writeFileSync(path.join(bin, "ssh"), [
      "#!/bin/sh",
      '[ "$1" = "-G" ] || exit 2',
      'case "$2" in',
      '  github-work) printf "user git\\nhostname github.com\\nport 22\\n" ;;',
      '  silent) printf "user git\\n" ;;',
      "  *) exit 255 ;;",
      "esac",
      "",
    ].join("\n"));
    chmodSync(path.join(bin, "ssh"), 0o755);
    const env = { PATH: bin };
    assert.equal(sshHostName("github-work", { env }), "github.com");
    assert.equal(sshHostName("silent", { env }), null);
    assert.equal(sshHostName("unknown", { env }), null);
    assert.equal(sshHostName("github-work", { env: { PATH: path.join(dir, "empty") } }), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("repoIdentity and the handoff snapshot name the repository behind an alias", () => {
  const repo = tempRepo({ remote: "git@github-work:acme/widgets.git" });
  const dir = tempDir();
  const saved = process.env.PATH;
  try {
    const bin = path.join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "ssh"), '#!/bin/sh\n[ "$1" = "-G" ] && [ "$2" = "github-work" ] && printf "hostname github.com\\n"\n');
    chmodSync(path.join(bin, "ssh"), 0o755);
    process.env.PATH = `${bin}:${saved}`;
    assert.equal(repoIdentity(repo.dir).repository, "acme/widgets");
    assert.equal(handoffRepoSnapshot(repo.dir).repository, "acme/widgets");
  } finally {
    process.env.PATH = saved;
    repo.cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
});
```

If `handoffRepoSnapshot` is not yet imported in the test file, import it.

**Verify**: `npm run test:git` → fails at import (`resolveSshAlias` is not
exported). Expected.

### Step 3: The code

In `packages/hypher-git/index.mjs`, add after `normalizeGitHubRepo` and
before `remoteUrl`:

```js
/** A host that is safe to hand to `ssh` as an argument: a plain name, never something that could be read as an option. */
const SSH_HOST = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * The real host behind an SSH host alias, from the user's own SSH configuration. `ssh -G` prints the
 * configuration it would use and connects to nothing. Null when ssh is missing, fails, or names no host.
 * @param {string} host
 * @param {{ env?: Record<string, string>, timeoutMs?: number }} [options]
 * @returns {string | null}
 */
export function sshHostName(host, { env, timeoutMs = GIT_TIMEOUT_MS } = {}) {
  if (typeof host !== "string" || !SSH_HOST.test(host)) return null;
  try {
    const out = execFileSync("ssh", ["-G", host], {
      encoding: "utf8",
      timeout: timeoutMs,
      stdio: ["ignore", "pipe", "ignore"],
      ...(env ? { env } : {}),
    });
    const line = out.split("\n").find((entry) => /^hostname\s+\S/i.test(entry));
    return line ? line.replace(/^hostname\s+/i, "").trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

/** `user@host:path` or `host:path`, the scp-like form git accepts. A URL with a scheme (`https://`) is not one. */
const SCP_LIKE_REMOTE = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/;

/**
 * A remote through an SSH host alias (`git@github-work:acme/widgets.git`, how a builder with two GitHub
 * accounts works), rewritten to GitHub's own form when the alias stands for GitHub. Every other remote,
 * and an alias ssh cannot explain, is returned unchanged.
 * @template T
 * @param {T} remote
 * @param {(host: string) => string | null} [resolve]
 * @returns {T | string}
 */
export function resolveSshAlias(remote, resolve = sshHostName) {
  if (typeof remote !== "string") return remote;
  const match = remote.trim().match(SCP_LIKE_REMOTE);
  if (!match) return remote;
  const [, host, repoPath] = match;
  // Already GitHub: nothing to resolve, and no process to start.
  if (/^(?:[\w-]+\.)*github\.com$/i.test(host)) return remote;
  if (!SSH_HOST.test(host)) return remote;
  const real = resolve(host);
  return real === "github.com" || real === "ssh.github.com" ? `git@github.com:${repoPath}` : remote;
}
```

Then use it at the three read sites:

1. In `remoteUrl`, wrap each returned URL. The simplest correct shape:

   ```js
   export function remoteUrl(cwd, { timeoutMs } = {}) {
     const origin = git(cwd, ["remote", "get-url", "origin"], { timeoutMs });
     if (origin) return resolveSshAlias(origin);
     ...unchanged...
     const url = git(cwd, ["remote", "get-url", name], { timeoutMs }) || null;
     return url ? resolveSshAlias(url) : null;
   }
   ```

   Update its JSDoc first line to:
   `URL of \`origin\`, else of the first remote, else null. An SSH host alias for GitHub reads as GitHub's own URL.`

2. In `handoffRepoSnapshot`:

   ```js
   const remote = resolveSshAlias(git(cwd, ["config", "--get", "remote.origin.url"]));
   ```

Change nothing else. In particular, leave `normalizeGitHubRepo` and
`HANDOFF_GITHUB_REMOTE` as they are.

Then run `node script/sync-hypher-git.mjs` (without `--check`).

**Verify**:
- `npm run test:git` → exit 0, 23 passing (18 plus 5).
- `node script/sync-hypher-git.mjs --check` → exit 0, no output.
- `git status --short` → exactly four files: the source, its test, and the
  two vendored copies.
- `npm run test:cli` → exit 0. `npm run test:cursor` → exit 0.
- `npm run baton:false-alarms` → exit 0, still `false alarms 1 (1.8%)`.
- After `npm ci --ignore-scripts --no-audit --no-fund`:
  `cd hypher-web && npx vitest run tools/hypher-git.test.mjs` → all pass
  (the parity test for `normalizeGitHubRepo`).

Commit.

## Test plan

Five new tests in `packages/hypher-git/index.test.mjs`:

- an alias for GitHub is rewritten, in three spellings, and normalises to `owner/repo`;
- everything that is not such an alias is returned unchanged, and remotes
  that already work trigger no lookup;
- a host that could be an option is never passed to `ssh`;
- `sshHostName` against a stand-in `ssh` on `PATH`: resolved, silent, failing, and absent;
- `repoIdentity` and `handoffRepoSnapshot` on a real temp repository whose
  remote uses an alias.

No existing test is edited.

## Done criteria

- [ ] `npm run test:git` exits 0 with 23 passing
- [ ] `npm run test:cli` and `npm run test:cursor` exit 0
- [ ] `node script/sync-hypher-git.mjs --check` exits 0
- [ ] `npm run baton:false-alarms` exits 0
- [ ] `cd hypher-web && npx vitest run tools/hypher-git.test.mjs` passes
- [ ] `git diff d6d4090..HEAD -- hypher-web/shared/githubRepo.ts packages/hypher-cli/package.json packages/hypher-cli/test` prints nothing
- [ ] `git diff d6d4090..HEAD -- packages/hypher-git/index.mjs | grep "^[-+]" | grep -c "export function normalizeGitHubRepo"` → `0`
- [ ] Only the in-scope files are modified
- [ ] `plans/README.md` status row updated

## STOP conditions

- The parity test in `hypher-web/tools/hypher-git.test.mjs` fails.
- A corpus scenario changes its verdict (`npm run baton:false-alarms` prints
  a different total, or a row other than the known shallow-clone one says
  `FALSE ALARM`).
- A CLI or Cursor test fails because a remote it sets up is now resolved
  differently. Report the test and the remote; do not edit the test.
- The test that puts a stand-in `ssh` on `PATH` cannot work on your machine
  for a reason other than the code (for example `/bin/sh` is missing).

## Maintenance notes

- **`ssh -G` reads the user's own SSH configuration**, including any `Match
  exec` line in it, exactly as git itself does when it connects. Hypher
  passes only a validated host name and reads only the `hostname` line.
- **Cost.** One short `ssh -G` process per call, and only for a remote in
  the alias form that is not already GitHub. Hooks call `repoIdentity` on
  most events, so a checkout with an alias pays it each time. If that shows
  up in the hook timing budgets, cache the answer per host for the life of
  the process.
- **Windows** is unsupported for other reasons (`docs/doors/README.md`). A
  Windows drive path such as `C:\repo` matches the alias form with host `C`;
  it is looked up, is not GitHub, and is returned unchanged.
- **Follow-up for the reviewer:** add an alias scenario to the truth-check
  corpus (`packages/hypher-cli/test/truthCorpus.mjs`) and move the SSH host
  alias line out of "Limits" in `docs/planning/Truth-Check-Corpus.md`.
- **Needs a release.** This reaches builders with the next CLI version, and
  the Cursor plugin's copy ships with the plugin.
- **Reviewer focus:** `normalizeGitHubRepo` is untouched; the host pattern
  rejects a leading `-`; a look-alike host such as `github.com.evil.example`
  is not accepted.
