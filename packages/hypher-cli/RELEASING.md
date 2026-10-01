# Releasing @litterthanlit/hypher-cli

Releases go out from GitHub Actions with npm trusted publishing: [`.github/workflows/publish-hypher-cli.yml`](../../.github/workflows/publish-hypher-cli.yml). GitHub gives that job a short-lived OIDC identity, npm checks it against the trusted-publisher entry below, and hands back a credential that works for one publish. No npm token is stored in GitHub, and nothing can publish from a laptop once tokens are disallowed.

## One-time setup (owner)

Done on npmjs.com, signed in as an owner of `@litterthanlit/hypher-cli`. An agent cannot do this.

1. Open the package → **Settings** → **Trusted publishing** → **GitHub Actions**, and enter exactly:

   | Field | Value |
   |---|---|
   | Organization or user | `litterthanlit` |
   | Repository | `hypher` |
   | Workflow filename | `publish-hypher-cli.yml` |
   | Environment name | `npm` |

   The filename is the file name only, not the path. All four must match, or the publish fails with a 404 or "not authorized" error.

2. After the first release through the workflow succeeds, on the same Settings page under **Publishing access**, choose **Require two-factor authentication and disallow tokens**. From then on, only this workflow can publish. Revoke any automation or publish token made for the 0.1.0 hand release.

3. Optional, in GitHub: **Settings** → **Environments** → `npm` (the first run creates it) → add yourself as a **required reviewer**, and limit deployment to tags matching `hypher-cli-v*`. Every publish then waits for one click from you.

## Each release

1. On a branch, bump `version` in `packages/hypher-cli/package.json`, and merge to `main`.
2. Optional: **Actions** → **Publish hypher-cli** → **Run workflow** on `main`. It runs every check and `npm publish --dry-run`. A manual run never publishes.
3. Tag the merge commit and push the tag:

   ```sh
   git checkout main && git pull
   git tag hypher-cli-v0.1.2   # the version from package.json
   git push origin hypher-cli-v0.1.2
   ```

4. The workflow refuses to publish when the tag does not match `package.json`, when the tagged commit is not on `main`, or when that version is already on npm. Then it checks the vendored copies (`script/sync-hypher-git.mjs --check`, `script/sync-hypher-shared.mjs --check`), runs `test:git`, `test:cli`, and `npm run baton:rehearse` (which runs the `npm pack` copy, the bytes that get published), and publishes.

If the repository is public, npm attaches a provenance statement to each release on its own. A private repository publishes without one.

## After the first workflow release

- Set `HYPHER_CLI_PUBLISHED` to `true` in `hypher-web/src/lib/agentCliSetup.ts` (and its test) so Settings → Integrations shows the installer command. That ships with the next web deploy.
- `npm view @litterthanlit/hypher-cli` should list the new version.
