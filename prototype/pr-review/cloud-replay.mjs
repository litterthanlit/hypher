import { isDeepStrictEqual as same } from 'node:util';
import { findSecret, findSecretInValue } from '../../packages/hypher-cli/vendor/secretScan.mjs';
import { plain } from './prose.mjs';
import { briefFor, maxFindings, recheckNote } from './review.mjs';
import { eligibleHead } from './revision.mjs';
import { validPin } from './source.mjs';

const knownKinds = new Set(['revision', 'verdict', 'claim', 'ci', 'comment', 'resolved', 'revoked']);
const identifier = (value) =>
  typeof value === 'string' && /^[\w.-]{1,80}$/.test(value) && !findSecret(value);

function pinOf(value) {
  if (!validPin(value)) return null;
  const { repo, number, baseBranch, headBranch, base, head } = value;
  const pin = { repo, number, baseBranch, headBranch, base, head };
  return findSecretInValue(pin) ? null : pin;
}

// Keep only the approved fields. Neither a PR body nor a comment supplies a brief.
function originalReview({ request, constraints, implementer, findings }) {
  const brief = briefFor(request, constraints, implementer);
  if (!Array.isArray(findings) || findings.length > maxFindings) return null;
  const ids = new Set();
  const refs = new Set();
  const originals = [];
  for (const { id, label, ref } of findings) {
    if (typeof id !== 'string' || !/^F[1-9]\d*$/.test(id) || ids.has(id)) return null;
    if (!identifier(ref) || refs.has(ref)) return null;
    ids.add(id);
    refs.add(ref);
    originals.push({ id, label: plain(label, 120), ref });
  }
  return { brief, originals };
}

// One independent check per original finding. Never pick a winner by arrival order.
function decisions(findings, verdicts) {
  const refs = new Map(findings.map(({ ref }) => [ref, null]));
  const checks = new Map();
  const disputed = new Set();
  for (const { finding, state, check, ref } of verdicts) {
    if (!findings.some(({ id }) => id === finding) || !identifier(ref)) {
      disputed.add(finding);
      continue;
    }
    // Original references are reserved. A shared check invalidates both claims.
    if (refs.has(ref) && refs.get(ref) !== finding) {
      disputed.add(finding);
      if (refs.get(ref)) disputed.add(refs.get(ref));
      continue;
    }
    refs.set(ref, finding);
    try {
      const result = { state, check: plain(check, 160), ref };
      if (!['fixed', 'open', 'unclear'].includes(state)) disputed.add(finding);
      if (checks.has(finding) && !same(checks.get(finding), result)) disputed.add(finding);
      checks.set(finding, result);
    } catch {
      disputed.add(finding);
    }
  }
  for (const id of disputed) checks.delete(id);
  const issues = findings.map(({ id, label }) => ({ id, label, state: 'unclear', ...checks.get(id) }));
  return { issues, invalid: disputed.size > 0 };
}

// Sequence is the observation order at the source, not local arrival order.
function latestCI(facts) {
  let latest = -1;
  let state = 'unknown';
  for (const event of facts) {
    if (event.kind !== 'ci') continue;
    const sequence = event.sequence ?? 0;
    if (!Number.isSafeInteger(sequence) || sequence < 0) return 'unknown';
    if (sequence < latest) continue;
    state = sequence === latest && state !== event.state ? 'unknown' : event.state;
    latest = sequence;
  }
  return ['passed', 'failed', 'pending'].includes(state) ? state : 'unknown';
}

function describe(history, issues, verified) {
  const { original, update, brief } = history;
  const revision = (update ?? original).head.slice(0, 12);
  if (!issues.length)
    return `No findings on ${revision}. The review covered only the request “${brief.request}”`;
  if (!update) return `${issues.length} open on ${revision}. Waiting for an in-scope fix.`;
  const list = new Intl.ListFormat('en');
  const labels = (state) =>
    list.format(issues.filter((item) => item.state === state).map((item) => item.label));
  const open = labels('open');
  const missing = labels('unclear');
  return [
    `${verified} of ${issues.length} fixes independently verified on ${revision}.`,
    open && `Still open — ${open}.`,
    missing && `Reviewer evidence is missing for ${missing}.`,
    issues.some((item) => item.check) ? recheckNote : 'Only the original findings are in scope.',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Replay a complete set of normalized observations for ONE review. The caller
 * supplies trusted identities, consent, scope and a fresh snapshot separately.
 * Only a structured verdict can cite a check. Never infer one from free text.
 * The output describes one report and at most one proposal, never a send queue.
 */
export function replayCloudReview(review, events, current) {
  const { id, implementer, reviewer } = review ?? {};
  const pin = pinOf(review?.pin);
  const history = { original: pin, update: null };
  const stop = (blocked) => ({
    blocked,
    history,
    verified: 0,
    issues: [],
    recheck: null,
    summary: blocked,
  });

  if (!pin || !identifier(id)) return stop('Confirm the original pull request and review.');
  if (!Array.isArray(events) || events.some((event) => typeof event?.kind !== 'string'))
    return stop('Check the review observations before continuing.');
  const revisions = events.filter((e) => e.kind === 'revision');
  const children = revisions.filter((e) => e.parent === pin.head);
  const next = pinOf(children[0]?.pin);
  const competing = children.some((e) => !same(pinOf(e.pin), next));
  if (!competing && next && eligibleHead(pin, next)) history.update = next;
  if (review.approved !== true) return stop('Confirm the request and limits before reviewing.');
  if (!identifier(implementer)) return stop('Confirm the original implementer.');

  let approved;
  try {
    approved = originalReview(review);
  } catch {
    return stop('Check the approved brief and finding labels.');
  }
  if (!approved) return stop('Confirm the original finding IDs and evidence.');
  const { brief, originals } = approved;
  history.brief = brief;
  history.original = { ...pin, findings: originals };
  if (!identifier(reviewer) || reviewer.toLowerCase() === implementer.toLowerCase())
    return stop('Confirm a distinct reviewer and implementer.');
  history.reviewer = reviewer;
  if (!originals.length) {
    const { report } = review;
    if (
      report?.completed !== true ||
      report.review !== id ||
      report.actor !== reviewer ||
      !same(pinOf(report.pin), pin) ||
      !identifier(report.ref)
    )
      return stop('Confirm the completed review on the original commit.');
    history.original.report = report.ref;
  }

  if (competing) return stop('More than one proposed fix. Start a new review.');
  if (
    revisions.length &&
    (!history.update ||
      !originals.length ||
      children.some((e) => e.review !== id || e.actor !== implementer || e.inScope !== true))
  )
    return stop('The update is not an approved, in-scope change by the original implementer.');

  const target = next ?? pin;
  // Delayed observations on A, resolved threads and general praise cannot answer for B.
  const observations = events.filter(
    (e) => ['verdict', 'claim', 'ci'].includes(e.kind) && !(next && same(pinOf(e.pin), pin)),
  );
  const facts = observations.filter((e) => e.review === id && same(pinOf(e.pin), target));
  const verdicts = facts.filter((e) => e.kind === 'verdict');
  const assigned = verdicts.filter((e) => e.actor === reviewer);
  const { issues, invalid } = next
    ? decisions(originals, assigned)
    : { issues: originals.map((f) => ({ ...f, state: 'open' })) };
  if (next) history.update = { ...next, issues };
  if ((!next && verdicts.length) || assigned.length !== verdicts.length)
    return stop('Confirm the assigned reviewer and the new revision.');
  if (invalid) return stop('The finding IDs or evidence are missing, reused or conflicting.');

  // A past verdict is still history, even when it cannot clear the current PR.
  // A batch belongs to one assignment. Even a misrouted stop makes permission uncertain.
  if (current?.revoked !== false || events.some((e) => e.kind === 'revoked' || !knownKinds.has(e.kind)))
    return stop('Permission is revoked or unknown.');
  if (
    !Number.isSafeInteger(current.now) ||
    current.now < 0 ||
    !Number.isSafeInteger(review.expires) ||
    current.now >= review.expires
  )
    return stop('Review permission expired or could not be confirmed.');
  if (revisions.length !== children.length || !same(pinOf(current.pin), target))
    return stop('The pull request or revision changed. Review the current commit.');
  if (facts.length !== observations.length)
    return stop('The evidence belongs to a different review or revision.');

  const verified = issues.filter((item) => item.state === 'fixed').length;
  const claimed = originals
    .filter((f) =>
      facts.some((e) => e.kind === 'claim' && e.actor === implementer && e.finding === f.id),
    )
    .map((f) => f.id);
  return {
    blocked: null,
    history,
    issues,
    verified,
    claimed,
    ci: latestCI(facts),
    recheck:
      next && !verdicts.length
        ? { id: `${id}/${next.head}`, head: next.head, reviewer, findings: originals.map((f) => f.id) }
        : null,
    summary: describe(history, issues, verified),
  };
}
