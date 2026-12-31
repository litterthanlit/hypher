/**
 * `hypher link`: bind this repository to a Hypher project. A human picks the
 * project in the browser; Hypher never creates one on its own.
 */
import { createClient, HypherRejected, HypherUnavailable } from "../api.mjs";
import { accountProjects, ambiguousLinkLine, reconcileLink } from "../cloud.mjs";
import { linkFor, saveLink } from "../config.mjs";
import { runDeviceFlow } from "../device.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";
import { readManifest, writeManifest } from "../manifest.mjs";
import { addRepositoryBlock, displayPath } from "../repoBlock.mjs";
import { inCodexSandbox, paths, SANDBOX_LINE } from "../env.mjs";

/** Link saved: add the AGENTS.md block and say what changed. */
function linked(io, identity, link) {
  io.out(`✓ ${identity.repository} → project "${link.projectName}"`);
  const manifest = readManifest(io.env);
  const block = addRepositoryBlock(manifest, identity.root);
  writeManifest(manifest, io.env);
  const shown = displayPath(block.file, { cwd: io.cwd, home: paths(io.env).home });
  if (block.change === "skipped") io.out(`  ${shown} already tells agents to use Hypher; left as is`);
  else if (block.change !== "unchanged") io.out(`  ${shown}: + Hypher block (resume first, save at the end). Commit it so teammates' agents see it; \`hypher uninstall\` removes it.`);
  for (const item of block.claudeImports ?? []) {
    if (item.change !== "unchanged" && item.change !== "skipped") {
      const shownClaude = displayPath(item.file, { cwd: io.cwd, home: paths(io.env).home });
      io.out(`  ${shownClaude}: + @AGENTS.md import so Claude loads Hypher's block.`);
    }
  }
  return 0;
}

export async function run({ flags, io }) {
  const identity = repoIdentity(io.cwd);
  if (!identity.root) {
    io.err("hypher link: run this inside a git repository.");
    return 2;
  }
  if (!identity.repository) {
    io.err("hypher link: this repository has no GitHub remote, so Hypher cannot link it.");
    return 2;
  }
  const client = createClient({ env: io.env });
  if (!client.apiKey) {
    io.err(inCodexSandbox(io.env) ? SANDBOX_LINE : "hypher link: this computer is not connected. Run `hypher init` first.");
    return 1;
  }
  try {
    // Already linked in Hypher (for example in Settings → Integrations)? Then no click is needed.
    const known = linkFor(identity.repository, io.env);
    const found = reconcileLink(io.env, identity.repository, await accountProjects(client));
    if (found.status === "ambiguous" || found.multiple) {
      io.out(`✗ ${ambiguousLinkLine(identity.repository)}`);
      return 1;
    }
    if (found.link) return linked(io, identity, found.link);
    if (known) io.out(`${identity.repository} was linked to "${known.projectName}" on this computer, but Hypher no longer has that link.`);
    const flow = await runDeviceFlow(client, { purpose: "link", repository: identity.repository, io, noBrowser: flags["no-browser"] });
    if (!flow.ok) {
      io.out(`✗ ${flow.error}`);
      return 1;
    }
    const link = flow.result.link;
    if (!link?.projectId) {
      io.out("✗ No project was picked.");
      return 1;
    }
    const picked = { projectId: link.projectId, projectName: link.projectName };
    saveLink(identity.repository, picked, io.env);
    return linked(io, identity, picked);
  } catch (error) {
    if (error instanceof HypherRejected) {
      io.out(`✗ ${error.message}`);
      return 1;
    }
    if (!(error instanceof HypherUnavailable)) throw error;
    io.out("Hypher unavailable. Run `hypher doctor`.");
    return 1;
  }
}
