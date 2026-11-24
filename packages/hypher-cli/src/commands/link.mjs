/**
 * `hypher link`: bind this repository to a Hypher project. A human picks the
 * project in the browser; Hypher never creates one on its own.
 */
import { createClient, HypherUnavailable } from "../api.mjs";
import { linkFor, saveLink } from "../config.mjs";
import { runDeviceFlow } from "../device.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";
import { readManifest, writeManifest } from "../manifest.mjs";
import { addRepositoryBlock, displayPath } from "../repoBlock.mjs";
import { inCodexSandbox, paths, SANDBOX_LINE } from "../env.mjs";
import { discoverRepoRules } from "../seedRules.mjs";
import { seedDiscoveredRules } from "./seed.mjs";

/** Link saved: add the AGENTS.md block and say what changed. */
async function linked(io, identity, link, flags = {}) {
  saveLink(identity.repository, link, io.env);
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
  if (io.isTTY && !flags.yes && !flags.json) {
    const candidateRules = discoverRepoRules(identity.root);
    if (candidateRules.length > 0) {
      io.out("");
      io.out(`  Found ${candidateRules.length} candidate rule${candidateRules.length === 1 ? "" : "s"} in repo docs:`);
      for (const rule of candidateRules) io.out(`    - [${rule.file}] ${rule.text}`);
      try {
        const seeded = await seedDiscoveredRules({ env: io.env, cwd: io.cwd, io, rules: candidateRules, yes: false, json: false });
        if (seeded.ok && !seeded.skipped) io.out(`  ${seeded.message}`);
      } catch {
        // Optional warm-start prompt; never fail link.
      }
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
    const resolved = await client.tool("resolve_project_for_repo", { repo: identity.repository });
    if (resolved.structured.matched && resolved.structured.projectId) {
      return await linked(io, identity, { projectId: resolved.structured.projectId, projectName: resolved.structured.projectName }, flags);
    }
    const known = linkFor(identity.repository, io.env);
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
    return await linked(io, identity, { projectId: link.projectId, projectName: link.projectName }, flags);
  } catch (error) {
    if (!(error instanceof HypherUnavailable)) throw error;
    io.out("Hypher unavailable. Run `hypher doctor`.");
    return 1;
  }
}
