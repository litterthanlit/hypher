export function normalizeGitHubRepo(input: string | undefined | null): string | null {
  const raw = (input ?? "").trim();
  if (!raw) return null;

  let value = raw.replace(/\.git$/i, "");
  const sshMatch = value.match(/^git@github\.com:(.+)$/i);
  if (sshMatch?.[1]) {
    value = sshMatch[1];
  } else if (/github\.com/i.test(value)) {
    try {
      const url = new URL(value.startsWith("http") ? value : `https://${value.replace(/^git\+/, "")}`);
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts.length >= 2) {
        value = `${parts[0]}/${parts[1]}`;
      }
    } catch {
      return null;
    }
  }

  value = value.replace(/^\/+/, "").replace(/\.git$/i, "");
  if (!/^[\w.-]+\/[\w.-]+$/.test(value)) return null;
  return value;
}

/** The project bound to this repository, by exact owner/repo (case-insensitive). No fuzzy name match. */
export function projectForRepository<T extends { githubRepo?: string | null }>(projects: T[], repository: string | undefined | null): T | null {
  const wanted = normalizeGitHubRepo(repository ?? "")?.toLowerCase();
  if (!wanted) return null;
  return projects.find((project) => project.githubRepo && normalizeGitHubRepo(project.githubRepo)?.toLowerCase() === wanted) ?? null;
}
