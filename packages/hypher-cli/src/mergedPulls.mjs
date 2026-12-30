/**
 * The pull requests a note is still waiting for that have already merged, read from the local git history.
 * No network: it sees what this clone has fetched. A pull request closed without merging leaves no trace
 * in git, so it is not found here.
 */
import { git } from "../vendor/hypher-git.mjs";

const MAX_COMMITS = 5_000;
/** "PR 92", "PRs 92, 89 and 79", "pull request #92", "#92", ".../pull/92". */
const NAMED = /(?:\bPRs?|\bpull requests?|\/pull\/|#)\s*#?\d+(?:(?:\s*,\s*|\s*,?\s+and\s+)#?\d+)*/gi;
/** A pull request named with its repository: "acme/checkout#92", ".../acme/checkout/pull/92". */
const QUALIFIED = /([\w.-]+\/[\w.-]+)(?:#|\/pull\/)\d+/g;
/** GitHub's own subjects: a merge commit, or a squash that ends in "(#92)". */
const MERGED = /^Merge pull request #(\d+)\b|\(#(\d+)\)$/;

/** The numbers named in `texts`, without those that say they belong to a repository other than `repository`. */
function pullsNamed(texts, repository) {
  const own = repository?.toLowerCase();
  const named = texts.flatMap((text) =>
    String(text ?? "").replace(QUALIFIED, (words, repo) => (repo.toLowerCase() === own ? words : "")).match(NAMED) ?? []);
  return new Set(named.flatMap((words) => words.match(/\d+/g) ?? []).map(Number));
}

/**
 * @param {string} root
 * @param {{ goal: string, nextAction: string, blockers: string[], unverified: string[], repo: { repository?: string, commit?: string } }} proposal
 * @returns {number[]} in ascending order
 */
export function mergedPulls(root, proposal) {
  const saved = proposal.repo?.commit;
  if (!/^[0-9a-f]{7,64}$/i.test(saved ?? "")) return [];
  const named = pullsNamed([proposal.goal, proposal.nextAction, ...proposal.blockers, ...proposal.unverified], proposal.repo.repository);
  if (named.size === 0) return [];
  const log = (...tips) => git(root, ["log", "--format=%s", `--max-count=${MAX_COMMITS}`, ...tips, `^${saved}`, "--"]);
  // The remote's default branch may be fetched further than this checkout. Not every clone has the ref.
  const subjects = log("HEAD", "refs/remotes/origin/HEAD") ?? log("HEAD") ?? "";
  const merged = new Set();
  for (const subject of subjects.split("\n")) {
    const match = MERGED.exec(subject);
    const number = Number(match?.[1] ?? match?.[2]);
    if (named.has(number)) merged.add(number);
  }
  return [...merged].sort((a, b) => a - b);
}
