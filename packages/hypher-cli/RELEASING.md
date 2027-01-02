# Releasing @litterthanlit/hypher-cli

Releases are staged from GitHub Actions with npm trusted publishing, then approved by the owner: [`.github/workflows/publish-hypher-cli.yml`](../../.github/workflows/publish-hypher-cli.yml). GitHub gives that job a short-lived OIDC identity, npm checks it against the trusted-publisher entry below and lets it run `npm stage publish` once. The staged version is not installable until the owner approves it with 2FA. No npm token is stored in GitHub, so a stolen workflow run can at most stage a version nobody approves.

## One-time setup (owner)

Done on npmjs.com, signed in as an owner of `@litterthanlit/hypher-cli`. An agent cannot do this.

1. Open the package → **Settings** → **Trusted publishing** → **GitHub Actions**, and enter exactly:

   | Field | Value |
   |---|---|
   | Organization or user | `litterthanlit` |
   | Repository | `hypher` |
   | Workflow filename | `publish-hypher-cli.yml` |
   | Environment name | `npm` |

   The filename is the file name only, not the path. All four must match, or the job fails with a 404 or "not authorized" error. They cannot be edited later; a mistake means deleting the entry and making a new one.

   Under **Allowed actions**, leave **Allow npm publish** and **Allow npm dist-tag** unchecked. `npm stage publish` is always allowed, and it is all the workflow runs.

2. After the first release through the workflow is approved, on the same Settings page under **Publishing access**, choose **Require two-factor authentication and disallow tokens**. From then on, a new version reaches npm only as a stage from this workflow that you approve. Revoke any automation or publish token made for the 0.1.0 hand release.

3. Optional, in GitHub: **Settings** → **Environments** → `npm` (the first run creates it) → add yourself as a **required reviewer**, and limit deployment to tags matching `hypher-cli-v*`. Every staging run then also waits for one click from you in GitHub.

## Each release

Merging to `main` deploys Convex and the web app together. Vercel's production build runs `npx convex deploy --cmd 'npm run build'` (`hypher-web/vercel.json`): it builds the app, then pushes the Convex functions and schema from the same commit, and only then does the deployment go live. If either step fails, the deployment fails and the live site and Convex stay as they were. Preview builds only build the app. Do not run `npx convex deploy` by hand: it ships whatever the local folder holds, and on October 14, 2026 a deploy from a folder still on 0.1.8's commit removed the ledger's indexes until a redeploy. Release the CLI after the production deployment is Ready, so the server already accepts any field the CLI sends (0.1.7: older servers refuse `evidence`). **0.2.0 needs that deployment**: the server change that ships with it is one field, `ledgerNote`, in the structured answer of `prepare_handoff` for a project whose decision ledger is on. 0.2.0 learns that the ledger is on from that field alone, and never from the words of the note. A 0.2.0 released before the deployment would save the v1 way in every project, which works but does not use the ledger. Before you tag, check that production serves the field: resume `hypher-demo` (mode `on`) with the new CLI from a checkout and look for `Ledger: on for this project.` in the note and `ledger` in `hypher resume --json --full`. An installed CLI never updates itself, so what 0.2.0 sends is permanent: the `record_ops` call (`source`, `projectId`, `baseRevision`, `repo`, `ops`, and no key) and the reads of `GET /api/cli/ledger` (`section`, `kind`, `limit`, `cursor`, `projectId`, `branch`).

**0.3.0 needs no new server change:** it sends what 0.2.1 sends (`PostToolUse` and `SessionStart` checkpoints) and asks `resolve_project_for_repo`, which `hypher link` already asks. A repo kit pins the exact version that wrote it, so approve 0.3.0 on npm before anyone commits a kit.

**0.3.1 needs no server change:** it sends what 0.3.0 sends, a cloud session start only waits longer (10 seconds a request) and may ask the same two questions once more, and the new outcome record stays on the computer. A repo kit pins an exact version, so after the release the owner reruns `hypher init --repo` in `hypher-demo` (`npx @litterthanlit/hypher-cli@latest init --repo`) and commits the new pin; until then a cloud session installs 0.3.0.

**0.3.2 needs no server change:** it sends what 0.3.1 sends; only the repo kit's script changes (it replaces an installed CLI whose `hypher --version` is not exactly its pin) and `hypher doctor` in a cloud session fails when the running CLI differs from the pin. After the release, rerun `npx @litterthanlit/hypher-cli@latest init --repo` in `hypher-demo` and commit the new pin: the script that does the replacing is part of the kit, so a repository still on the 0.3.0 or 0.3.1 script keeps whatever CLI its container already has.

**0.4.0 requires the production deployment of PR #158 (`ee8bf0a`) first:** wait until Vercel's production build and Convex deploy for `main` are Ready before tagging `hypher-cli-v0.4.0`. New permanent wire contracts in `0.4.0`: `POST /api/cli/verdicts` (truth-check verdict counts and flags on resume receipts), `evidence` items and `PostToolUseFailure` on `POST /api/cli/checkpoints` (gracefully retried without them against older servers), RFC 8628 browser-confirmed `purpose: "approve" | "retire"` on `POST /api/cli/device` for `hypher approve` / `hypher retire`, and reading `x-hypher-latest-cli` for non-blocking stale-CLI notices. Also ships Plans `004`, `007`, `009`, `010`, `012`, `014`, `015`, shallow-clone clean-tree truth checks, hook evidence capture, shell-free `hypher verify`, and `WHAT-LEAVES.md`. After approving `0.4.0` on npm, rerun `npx @litterthanlit/hypher-cli@latest init --repo` in repositories using the cloud kit and commit the new pin.

**0.5.0** adds local Claude Code and Codex skills and preserves custom edits during updates and uninstall. Wait for the production deployment before tagging. On `prepare_handoff` the CLI sends `x-hypher-no-baseline: 1`, which the server handles since #196. If a save response is lost or unreadable, the CLI retries `post_agent_event` or `record_ops` once with identical arguments and the same idempotency key (see [WHAT-LEAVES.md](WHAT-LEAVES.md)). After npm approval, verify that `latest` is 0.5.0 before raising `HYPHER_LATEST_CLI_VERSION` in the web app. In repositories using the cloud kit, rerun `npx @litterthanlit/hypher-cli@latest init --repo` and commit the new pin. The kit does not install local skills.

**0.6.0** carries:

- A repository's project is found through the account ([#260](https://github.com/litterthanlit/hypher/pull/260)). Rules can be retired, and old notes say they are old ([#259](https://github.com/litterthanlit/hypher/pull/259)).
- A cancelled or failed first `init` changes no shell or agent settings ([#262](https://github.com/litterthanlit/hypher/pull/262), [#263](https://github.com/litterthanlit/hypher/pull/263)). A revoked key gets one new approval from `init`, and a first save works through the bridge's `seal` tool ([#264](https://github.com/litterthanlit/hypher/pull/264)).
- Session starts show nothing when they work, and `Stop` asks once, in one sentence, only about the session's own unsaved work ([#273](https://github.com/litterthanlit/hypher/pull/273)).
- `init` installs the Cursor plugin and moves an older cloud kit to the new version. `init --repo` asks for the one yes at the end ([#268](https://github.com/litterthanlit/hypher/pull/268)).
- A save asks for a `resume` first when it would overwrite something this session never read, and a decision without text is refused instead of dropped ([#274](https://github.com/litterthanlit/hypher/pull/274)).

Wait for the production deployment of all of these before tagging: with the ledger off, the server is what refuses to retire a rule the owner wrote, and `Stop` reads `lastSave` from the server to know that work was already saved elsewhere.

New permanent wire behavior, all in [WHAT-LEAVES.md](WHAT-LEAVES.md):

- A session start, resume, `init` or `hypher link` with no local link sends `list_projects` with empty arguments. `init` also sends it to check a stored key, and a session start or resume sends it again when Hypher refuses a saved link with `wrong-project`. In a Claude Code cloud session (`CLAUDE_CODE_REMOTE=true`) with no saved link, any other hook or a `seal` can send it too. The CLI no longer sends `resolve_project_for_repo`.
- `Stop` sends one `GET /api/cli/ledger` with the project ID and branch, just before it would ask for a save. On a project with the ledger on, the first save after a branch switch, with no resume in between, sends one too.
- On a project with the ledger on, `seal` sends `GET /api/cli/ledger?section=items&kind=constraint` when a rule is retired by its words, or when a retirement comes with new rules.
- The bridge's `seal` tool sends `prepare_handoff`, and uploads this repository's queued checkpoints, when nothing was resumed here yet, or when the CLI itself stops the save because this session must resume first (a save the server refuses as out of date, or an earlier save that is still unconfirmed, does not trigger this).
- A save that retires a rule adds `body` to `post_agent_event`, or sends `constraint.retire` to `record_ops` when the ledger is on.
- The Cursor plugin's two hooks send their own requests, which are not in `sent.jsonl`.

**0.6.1** replaces 0.6.0 and adds [#282](https://github.com/litterthanlit/hypher/pull/282): `hypher approve` and `hypher retire` report a change only when the server's receipt confirms it, and a save no longer tells the agent to put every approval link to the user. It also carries the shared copies from [#280](https://github.com/litterthanlit/hypher/pull/280): a plainer line for a note without a Git baseline, and a `workstream.close` op that the server refuses from an agent. It also stops a token kept in a repository's remote URL from reaching Hypher: the Cursor plugin now gives the agent `owner/repo`, and the bridge removes a credential from the repository URL of a forwarded call. The plugin's end-of-session text no longer asks for a handoff from a repository nobody linked, unless the user asked for one. 0.6.0 was staged on December 31, 2026, before its automatic review arrived. That review found that the packaged [WHAT-LEAVES.md](WHAT-LEAVES.md) left out when the bridge's `seal` tool sends `prepare_handoff`. The reviews of [#283](https://github.com/litterthanlit/hypher/pull/283) found more: other times a request is sent, that `hypher init` sends the name of an unlinked repository when it connects a computer, that `hypher init --repo` runs `hypher link`, what the Cursor plugin's text asks an agent to send, the local copy of the working tree under `refs/hypher/`, and wrong `verdict.kind` values. Both versions were approved on January 1, 2027, seconds apart, so 0.6.0 is public too. `latest` is 0.6.1. Do not pin 0.6.0.

**0.7.0** carries:

- Two agents can work in one folder. Each keeps its own record of what it read, its receipt, its checks and its retry key. An agent that edited files itself is asked for its own save, even after another agent saved. The Cursor plugin also tells its chats apart ([#278](https://github.com/litterthanlit/hypher/pull/278)).
- A token that follows a user name starting with `git@` in a remote URL (`https://git@example.com:<token>@…`) is removed too. 0.6.1 kept it ([#284](https://github.com/litterthanlit/hypher/pull/284)).
- In a shallow clone the note still says stop, and now tells the agent to fetch the rest and resume ([#285](https://github.com/litterthanlit/hypher/pull/285)).
- The first save in a new project works like every later one, also through the bridge ([#288](https://github.com/litterthanlit/hypher/pull/288)). Older versions save there too, but their bridge asks for a second `seal` first.
- `hypher resume --full` lists the decisions the owner turned down, with the reasons ([#287](https://github.com/litterthanlit/hypher/pull/287)).
- The start text and the bridge now tell the agent not to save when the user said so ([#294](https://github.com/litterthanlit/hypher/pull/294)). The block in `AGENTS.md` does not say it. `Stop` still asks once.
- The fixed text of a ledger note is shorter, and the next action stands alone ([#289](https://github.com/litterthanlit/hypher/pull/289)). The note says how to read rules of other branches, and names the installed command after a conversation switch ([#291](https://github.com/litterthanlit/hypher/pull/291)).

Wait for the production deployments of #288 and #291 before tagging: [WHAT-LEAVES.md](WHAT-LEAVES.md) describes the first save and how many checks the server keeps from then on. The CLI itself needs no newer server than the one 0.6.1 needs.

Changed wire behavior, all in [WHAT-LEAVES.md](WHAT-LEAVES.md). There is no new route and no new tool:

- `record_ops` sends an `idempotencyKey` when the session is known. It is a hash of the session and the request. The key of `post_agent_event` now includes the session in its hash too.
- `hypher resume --full` sends `includeRetired=true` for the items. When retired ones fill the 20 pages, it reads the active items once more, alone.
- The first save of a project that starts on the ledger goes through `record_ops`, not `post_agent_event`. The server decides this, so 0.6.1 does the same there.
- The bridge drops every `_meta` field of a forwarded request except `progressToken`.

What changes for the person who updates:

- Codex gets a third hook, so it asks for trust again in `/hooks`. Until then it runs the two it already trusts.
- In a plain terminal with no session ID, run `hypher resume` once before `hypher seal`. The refusal says so.
- Restart agents that were open during the update. An open MCP bridge stays on the old version until then: it still saves, without keeping two agents apart, and nothing says so. An agent that runs `hypher seal` in a shell must resume once first, and the refusal says so. `Stop` does not ask about edits from before the update.

Tried once before the release, on January 2, 2027, on a Mac with Claude Code 2.1.358 and Codex 0.180.0, in a test folder with a new project. It was a private try, not a recording. The first save worked. The two agents worked at the same time, and each saved its own work on the first attempt. Codex ran the new hook after an edit. A question alone caused no save. Codex once saved although the user had said not to. With the fix from #294 it did not, and `Stop` asked once. Not seen live: a save refused because another agent saved first.

Mark a release pull request ready and read its automatic review before merging and tagging it. The review does not run on a draft or on later pushes. After pushing a fix, convert the pull request to a draft, mark it ready again, and check that the review names the commit you will merge.

After npm approval, verify that `latest` is 0.7.0, then raise `HYPHER_LATEST_CLI_VERSION` in the web app. In repositories using the cloud kit, run `npx @litterthanlit/hypher-cli@latest init` there and commit the new pin.

Updating an installed CLI: `npx @litterthanlit/hypher-cli@latest init`. Running `hypher init` from an installed copy finds itself already at its own path and keeps the same version, so it does not update. Once a save carries evidence, a CLI older than 0.1.7 cannot read that handoff, and its error line wrongly says to run `hypher init`; CLIs at 0.1.6 and older cannot be fixed from the server. From 0.1.8 the CLI reads a handoff with fields it does not know, and its own error line names the `npx` command.

1. On a branch, bump `version` in `packages/hypher-cli/package.json`, and merge to `main`.
2. Optional: **Actions** → **Publish hypher-cli** → **Run workflow** on `main`. It runs every check and `npm stage publish --dry-run`. A manual run never stages anything.
3. Tag the merge commit and push the tag:

   ```sh
   git checkout main && git pull
   git tag hypher-cli-v0.1.2   # the version from package.json
   git push origin hypher-cli-v0.1.2
   ```

4. The workflow refuses when the tag does not match `package.json`, when the tagged commit is not on `main`, or when that version is already on npm. Then it checks the vendored copies (`script/sync-hypher-git.mjs --check`, `script/sync-hypher-shared.mjs --check`), runs `test:git`, `test:cli`, and `npm run baton:rehearse` (which runs the `npm pack` copy, the bytes that get published), installs npm 12.1 or later (the first with `npm stage`), and stages the version.
5. Approve it: on npmjs.com, or from a terminal with `npm stage list`, optionally `npm stage download <stage-id>` to inspect the tarball, then `npm stage approve <stage-id>` (asks for 2FA). `npm stage reject <stage-id>` throws it away; if npm then refuses to stage the same version again, bump it.

If the repository is public, npm attaches a provenance statement to each release on its own. A private repository publishes without one.

## After the first approved release

- `HYPHER_CLI_PUBLISHED` in `hypher-web/src/lib/agentCliSetup.ts` is `true` since 0.1.1, so Settings → Integrations shows the installer command. Turn it off there (and in its test) only to hide the installer again.
- `npm view @litterthanlit/hypher-cli` should list the new version.
