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

Deploy in this order: Convex, then Vercel, then release the CLI. A CLI that ships before the server that accepts its field saves without it and says so (0.1.7: older servers refuse `evidence`). 0.1.8 changes Convex function code (`loadHead`) and the Vercel app (`mcpTools.ts`); it has no schema change.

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
