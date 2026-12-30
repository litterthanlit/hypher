/**
 * A rule that belongs to one branch's job. It is stored as an ordinary constraint whose words say which
 * branch it is for, so every reader ever installed shows it labeled, and one that knows the label can
 * leave it out for the other branches. A branch name holds no space or colon, so the label is unambiguous.
 */
const LABEL = /^Only on branch ([^\s:]+): /;

/** What git reports for a checkout that is on no branch. */
const DETACHED = "HEAD";

export function branchRule(branch: string, text: string): string {
  return `Only on branch ${branch}: ${text}`;
}

/** The branch rules of a save as constraints, or why they cannot be saved. */
export function labelBranchRules(rules: string[], branch: string | undefined): { ok: true; constraints: string[] } | { ok: false; error: string } {
  if (!rules.length) return { ok: true, constraints: [] };
  if (!branch || branch === DETACHED) {
    return { ok: false, error: "A branch rule needs a branch, and this checkout is on none. Switch to a branch, or give the rule as a constraint for every agent." };
  }
  return { ok: true, constraints: rules.map((text) => branchRule(branch, text)) };
}

/**
 * The rules a reader on `reader` needs: every rule with no branch, its own branch's, and those of `job`,
 * the branch whose goal the note shows. A reader on no known branch gets them all.
 */
export function rulesForBranch<T>(
  rules: T[],
  textOf: (rule: T) => string,
  reader: string | null | undefined,
  job: string | null | undefined
): { shown: T[]; hidden: number } {
  if (!reader || reader === DETACHED) return { shown: rules, hidden: 0 };
  const shown = rules.filter((rule) => {
    const branch = LABEL.exec(textOf(rule))?.[1];
    return !branch || branch === reader || branch === job;
  });
  return { shown, hidden: rules.length - shown.length };
}

/** Said after the rules a note shows, so a reader knows some were left out. */
export function hiddenRulesNote(hidden: number): string {
  return hidden === 0 ? "" : ` (${hidden === 1 ? "1 rule for another branch is" : `${hidden} rules for other branches are`} not shown.)`;
}
