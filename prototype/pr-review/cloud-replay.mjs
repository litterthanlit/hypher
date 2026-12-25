import { isDeepStrictEqual as same } from 'node:util';
import { findSecret, findSecretInValue } from '../../packages/hypher-cli/vendor/secretScan.mjs';
import { plain } from './prose.mjs';
import { briefFor, maxFindings, recheckNote } from './review.mjs';
import { eligibleHead } from './revision.mjs';
import { validPin } from './source.mjs';

const recheckKinds = new Set(['recheck-requested', 'recheck-answered']);
const knownKinds = new Set([
  'revision',
  'verdict',
  'claim',
  'ci',
  'comment',
  'resolved',
  'revoked',
  ...recheckKinds,
]);
const identifier = (value) =>
  typeof value === 'string' && /^[\w.-]{1,80}$/.test(value) && !findSecret(value);

function pinOf(value) {
  if (!validPin(value)) return null;
  const { repo, number, baseBranch, headBranch, base, head } = value;
  const pin = { repo, number, baseBranch, headBranch, base, head };
  return findSecretInValue(pin) ? null : pin;
}

function originalFindings(findings) {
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
  return originals;
}

// A numeric reference and its text form name the same record. Any other number has
// already lost the real ID, so leave it unreadable.
const refOf = (event) => (Number.isSafeInteger(event.ref) ? String(event.ref) : event.ref);

// Keep claims and other people's words out of reviewer evidence on every commit.
// Check the revision of each CI run separately.
function authoredRefs(events, reviewer) {
  return new Set(
    events
      .filter((e) => e?.kind === 'claim' || (e?.kind !== 'ci' && e?.actor !== reviewer))
      .map((e) => e && refOf(e)),
  );
}

// One independent check per original finding. Never pick a winner by arrival order.
function decisions(findings, facts, reviewer, excluded) {
  const refs = new Map([...findings.map(({ ref }) => ref), ...excluded].map((ref) => [ref, null]));
  const verdicts = facts.filter((e) => e.kind === 'verdict' && e.actor === reviewer);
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
  const issues = findings.map(({ id, label }) => ({
    id,
    label,
    state: 'unclear',
    ...checks.get(id),
  }));
  return { issues, invalid: disputed.size > 0 };
}

// Sequence is the observation order at the source, not local arrival order.
function latestCI(facts, staleRuns) {
  let latest = -1;
  let state = 'unknown';
  for (const event of facts) {
    if (event.kind !== 'ci') continue;
    const sequence = event.sequence ?? 0;
    if (!Number.isSafeInteger(sequence) || sequence < 0) return 'unknown';
    if (sequence < latest) continue;
    const observed = staleRuns.has(refOf(event)) ? 'unknown' : event.state;
    state = sequence === latest && state !== observed ? 'unknown' : observed;
    latest = sequence;
  }
  return ['passed', 'failed', 'pending'].includes(state) ? state : 'unknown';
}

// One comment can both report a fix and request a recheck. All observations
// of that comment must agree. The reference stays off limits as reviewer proof.
function matchesRequest(events, ref, review, next, findings) {
  const { requester, implementer, claimActor } = review;
  for (const event of events) {
    if (event?.kind !== 'claim' && event?.kind !== 'comment') continue;
    if (refOf(event) !== ref) continue;
    if (event.actor !== requester || event.review !== review.id || !same(pinOf(event.pin), next))
      return false;
    if (event.kind === 'claim') {
      if (requester !== implementer && requester !== claimActor) return false;
      if (!findings.some(({ id }) => id === event.finding)) return false;
    }
  }
  return true;
}

// A trusted request consumes the one recheck. Its reply may contain no verdicts.
// Match by reference, never by arrival order, comment text or display name.
function recheckReceipt(events, review, next, findings, authored) {
  const { requester, reviewer, id } = review;
  if (!next) return null;
  const reserved = new Set([
    ...findings.map(({ ref }) => ref),
    ...events.filter((e) => e?.kind === 'verdict' || e?.kind === 'ci').map(refOf),
  ]);
  let requestRef;
  let answer;
  for (const event of events) {
    if (!recheckKinds.has(event?.kind)) continue;
    const { actor, ref } = event;
    if (event.review !== id || !same(pinOf(event.pin), next)) return null;
    if (!identifier(ref) || reserved.has(ref)) return null;
    if (event.kind === 'recheck-requested') {
      if (actor !== requester || (requestRef && requestRef !== ref)) return null;
      requestRef = ref;
    } else {
      const reply = { ref, requestRef: event.requestRef };
      if (actor !== reviewer || authored.has(ref) || (answer && !same(answer, reply))) return null;
      answer = reply;
    }
  }
  if (!requestRef || (answer && answer.requestRef !== requestRef)) return null;
  if (!matchesRequest(events, requestRef, review, next, findings)) return null;
  return { requester, requestRef, ...(answer && { answerRef: answer.ref }) };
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
    update.recheck && (update.recheck.answerRef ? 'Recheck answered.' : 'Recheck requested.'),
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
  if (!Array.isArray(events)) return stop('Check the review observations before continuing.');
  const revisions = events.filter((e) => e?.kind === 'revision');
  const children = revisions.filter((e) => e.parent === pin.head);
  // Only an approved fix by the original implementer may enter history.
  const authorized = children.filter(
    (e) =>
      identifier(implementer) &&
      e.review === id &&
      e.actor === implementer &&
      e.inScope === true &&
      eligibleHead(pin, pinOf(e.pin)),
  );
  // Sort by commit so arrival order never picks between competing fixes.
  const heads = [...new Set(authorized.map((e) => e.pin.head))].sort();
  const fixes = heads.map((head) => ({ ...pin, head }));
  const next = fixes.length === 1 ? fixes[0] : null;
  history.update = next;
  if (review.approved !== true) return stop('Confirm the request and limits before reviewing.');

  // Keep only the approved fields. Neither a PR body nor a comment supplies a brief.
  let originals;
  try {
    originals = originalFindings(review.findings);
    if (!originals) return stop('Confirm the original finding IDs and evidence.');
    history.original = { ...pin, findings: originals };
    if (!identifier(implementer)) return stop('Confirm the original implementer.');
    history.brief = briefFor(review.request, review.constraints, implementer);
  } catch {
    return stop('Check the approved brief and finding labels.');
  }
  if (!identifier(reviewer) || reviewer.toLowerCase() === implementer.toLowerCase())
    return stop('Confirm a distinct reviewer and implementer.');
  history.reviewer = reviewer;
  const authored = authoredRefs(events, reviewer);
  if (!originals.length) {
    const { report } = review;
    if (
      report?.completed !== true ||
      report.review !== id ||
      report.actor !== reviewer ||
      !same(pinOf(report.pin), pin) ||
      !identifier(report.ref) ||
      authored.has(report.ref)
    )
      return stop('Confirm the completed review on the original commit.');
    history.original.report = report.ref;
  }

  const target = next ?? pin;
  // Late evidence on A, resolved threads and general praise cannot answer for B.
  // Another review's evidence always counts as a mismatch, whichever commit it names.
  const observations = events.filter(
    (e) =>
      ['verdict', 'claim', 'ci'].includes(e?.kind) &&
      !(fixes.length && e.review === id && same(pinOf(e.pin), pin)),
  );
  // A run belongs to one revision. Look across the entire batch, even when
  // the same run ID is also reported on the fix or two candidate fixes compete.
  const runs = events.filter((e) => e?.kind === 'ci' && e.ref != null);
  function evidenceOn(fix) {
    const matches = (e) => e.review === id && same(pinOf(e.pin), fix);
    const facts = observations.filter(matches);
    const staleRuns = new Set(runs.filter((e) => !matches(e)).map(refOf));
    const excluded = [...authored, ...staleRuns];
    return { facts, staleRuns, excluded };
  }
  const { facts, staleRuns, excluded } = evidenceOn(target);
  const verdicts = facts.filter((e) => e.kind === 'verdict');
  const { issues, invalid } = next
    ? decisions(originals, facts, reviewer, excluded)
    : { issues: originals.map((f) => ({ ...f, state: 'open' })) };
  if (next) history.update = { ...next, issues };
  if (fixes.length > 1)
    history.competing = fixes.map((fix) => {
      const { facts, excluded } = evidenceOn(fix);
      return { ...fix, issues: decisions(originals, facts, reviewer, excluded).issues };
    });

  const { requester } = review;
  const validRequester =
    identifier(requester) && requester.toLowerCase() !== reviewer.toLowerCase();
  const hasRecheck = events.some((event) => recheckKinds.has(event?.kind));
  const receipt =
    hasRecheck && validRequester ? recheckReceipt(events, review, next, originals, authored) : null;
  // Record a trustworthy receipt before any stop below. It never lifts one.
  if (receipt) history.update.recheck = receipt;

  if (
    revisions.length &&
    (!fixes.length || !originals.length || authorized.length !== children.length)
  )
    return stop('The update is not an approved, in-scope change by the original implementer.');
  if (fixes.length > 1) return stop('More than one proposed fix. Start a new review.');
  if (verdicts.some((e) => !next || e.actor !== reviewer))
    return stop('Confirm the assigned reviewer and the new revision.');
  // A reference that cannot be compared might be the one the reviewer cites.
  const unreadable = excluded.some((ref) => ref != null && !identifier(ref));
  if (invalid || unreadable)
    return stop('The finding IDs or evidence are missing, reused or conflicting.');

  if (requester !== undefined && !validRequester) return stop('Confirm who requested the recheck.');
  if (hasRecheck && !receipt)
    return stop('Confirm the recheck request and reply before continuing.');
  const recheckState = receipt && (receipt.answerRef ? 'answered' : 'pending');

  // A past verdict is still history, even when it cannot clear the current PR.
  // A batch belongs to one assignment. Even a misrouted stop makes permission uncertain.
  if (current?.revoked !== false || events.some((e) => e?.kind === 'revoked'))
    return stop('Permission is revoked or unknown.');
  if (events.some((e) => !knownKinds.has(e?.kind)))
    return stop('Check the review observations before continuing.');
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
  // Only the approved assignment can link a separate account for claims.
  // It gains no authority to submit a revision or verify a fix.
  const { claimActor } = review;
  const claimActors = new Set([implementer]);
  if (claimActor !== undefined) {
    if (!identifier(claimActor) || claimActor.toLowerCase() === reviewer.toLowerCase())
      return stop('Confirm a separate account for implementer claims.');
    claimActors.add(claimActor);
  }
  const claims = facts.filter((e) => e.kind === 'claim');
  const claimIds = (linked) =>
    originals
      .filter(({ id }) =>
        claims.some((e) => e.finding === id && claimActors.has(e.actor) === linked),
      )
      .map(({ id }) => id);
  return {
    blocked: null,
    history,
    issues,
    verified,
    claimed: claimIds(true),
    unattributedClaims: claimIds(false),
    ci: latestCI(facts, staleRuns),
    recheckState,
    recheck:
      next && !verdicts.length && !recheckState
        ? {
            id: `${id}/${next.head}`,
            head: next.head,
            reviewer,
            findings: originals.map((f) => f.id),
          }
        : null,
    summary: describe(history, issues, verified),
  };
}
