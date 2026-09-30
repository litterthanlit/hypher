/**
 * `hypher link`: bind this repository to a Hypher project. A human picks the
 * project in the browser; Hypher never creates one on its own.
 */
import { createClient, HypherUnavailable } from "../api.mjs";
import { linkFor, saveLink } from "../config.mjs";
import { runDeviceFlow } from "../device.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";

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
    io.err("hypher link: this computer is not connected. Run `hypher init` first.");
    return 1;
  }
  try {
    // Already linked in Hypher (for example in Settings → Integrations)? Then no click is needed.
    const resolved = await client.tool("resolve_project_for_repo", { repo: identity.repository });
    if (resolved.structured.matched && resolved.structured.projectId) {
      saveLink(identity.repository, { projectId: resolved.structured.projectId, projectName: resolved.structured.projectName }, io.env);
      io.out(`✓ ${identity.repository} → project "${resolved.structured.projectName}"`);
      return 0;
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
    saveLink(identity.repository, { projectId: link.projectId, projectName: link.projectName }, io.env);
    io.out(`✓ ${identity.repository} → project "${link.projectName}"`);
    return 0;
  } catch (error) {
    if (!(error instanceof HypherUnavailable)) throw error;
    io.out("Hypher unavailable. Run `hypher doctor`.");
    return 1;
  }
}
