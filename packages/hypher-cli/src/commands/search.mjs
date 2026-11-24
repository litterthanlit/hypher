/**
 * `hypher search "<query>" [--retired] [--all] [--json]`: search decisions, constraints,
 * goals, tasks, and blockers in the linked project (or across all projects with `--all`),
 * including retired history when `--retired` is set.
 */
import { createClient, HypherRejected, HypherUnavailable } from "../api.mjs";
import { linkFor } from "../config.mjs";
import { inCodexSandbox, SANDBOX_LINE } from "../env.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";

export async function run({ args, flags, io }) {
  const query = args.join(" ").trim();
  if (!query) {
    io.err('Usage: hypher search "<query>" [--retired] [--all] [--json]');
    return 2;
  }

  const client = createClient({ env: io.env });
  if (!client.apiKey) {
    io.err(inCodexSandbox(io.env) ? SANDBOX_LINE : "This computer is not connected. Run `hypher init`.");
    return 1;
  }

  const identity = repoIdentity(io.cwd);
  const link = identity.repository ? linkFor(identity.repository, io.env) : null;
  const scope = flags.all
    ? {}
    : link?.projectId
      ? { projectId: link.projectId }
      : identity.repository
        ? { repository: identity.repository }
        : {};

  try {
    const answer = await client.tool("search_ledger", {
      query,
      ...scope,
      ...(flags.retired ? { includeRetired: true } : {}),
    });
    if (flags.json) {
      io.out(JSON.stringify(answer.structured));
      return 0;
    }
    const matches = Array.isArray(answer.structured?.matches) ? answer.structured.matches : null;
    if (matches && matches.length === 0) {
      io.out(`No ledger matches for "${query}"${flags.retired ? " (including retired)" : ""}.`);
      return 0;
    }
    if (answer.text) {
      io.out(answer.text);
      return 0;
    }
    for (const m of matches ?? []) {
      const status = m.status ? `, ${m.status}` : "";
      io.out(`[${m.projectName ?? "Project"}${m.branch ? ` · ${m.branch}` : ""}] ${m.id ?? m.kind} (${m.kind}${status}): ${m.text}`);
    }
    return 0;
  } catch (error) {
    if (error instanceof HypherUnavailable) {
      io.err(inCodexSandbox(io.env) ? SANDBOX_LINE : "Hypher unavailable. Run `hypher doctor`.");
      return 1;
    }
    if (error instanceof HypherRejected) {
      io.err(error.message);
      return 1;
    }
    throw error;
  }
}
