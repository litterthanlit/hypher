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
  for (const { id, label, ref: raw, version, edited = false } of findings) {
    const ref = reference(raw);
    if (typeof id !== 'string' || !/^F[1-9]\d*$/.test(id) || ids.has(id)) return null;
    if (!identifier(ref) || refs.has(ref) || typeof edited !== 'boolean') return null;
    if ((edited || version !== undefined) && !identifier(version)) return null;
    ids.add(id);
    refs.add(ref);
    originals.push({ id, label: plain(label, 120), ref, ...(version && { version }) });
  }
  return originals;
}

// A numeric reference and its text form name the same record. Any other number has
// already lost the real ID, so leave it unreadable.
const reference = (value) => (Number.isSafeInteger(value) ? String(value) : value);

function normalize(event) {
  if (!event || typeof event !== 'object') return event;
  return {
    ...event,
    ref: reference(event.ref),
    requestRef: reference(event.requestRef),
    runRef: reference(event.runRef),
  };
}

// Index the entire batch before selecting a revision. Filtering first would hide
// a reused ID on an earlier commit or on a competing fix.
function indexRecords(events, review, originals, fixes) {
  const { reviewer, pin, id } = review;
  const byRef = new Map();
  const ciRefs = new Map();
  const originalRefs = new Set(originals.map((finding) => finding.ref));
  let unreadable = false;
  for (const event of events) {
    if (!event) continue;
    const { kind, ref, actor, runRef } = event;
    const required = kind === 'ci' || kind === 'claim' || kind === 'verdict';
    if (kind === 'ci') {
      // Even if only a job was supplied, its parent belongs to that same revision.
      for (const key of runRef === undefined ? [ref] : [ref, runRef]) {
        if (!identifier(key)) unreadable = true;
        const previous = ciRefs.get(key);
        if (previous === undefined) ciRefs.set(key, event);
        else if (previous && !sameScope(previous, event)) ciRefs.set(key, null);
      }
    }
    if (!identifier(ref)) {
      if (required || (ref != null && actor !== reviewer)) unreadable = true;
      continue;
    }
    if (!byRef.has(ref)) byRef.set(ref, []);
    byRef.get(ref).push(event);
  }
  const records = { byRef, ciRefs, originalRefs, fixes, unreadable, disputed: new Set() };
  for (const finding of originals) {
    const source = { ...finding, actor: reviewer, review: id, pin };
    if (!matchesRecord(records, source, 'original')) records.disputed.add(finding.id);
  }
  return records;
}

const sameScope = (a, b) => a.review === b.review && same(pinOf(a.pin), pinOf(b.pin));

// An edited comment needs a matching snapshot, even when the actor and PR
// haven't changed. A combined claim/request is the only allowed role overlap.
function matchesRecord(records, citation, role) {
  const { ref, actor, version } = citation;
  if (!identifier(ref) || records.ciRefs.has(ref)) return false;
  const sources = records.byRef.get(ref) ?? [];
  if ([citation, ...sources].some((s) => s.edited !== undefined && typeof s.edited !== 'boolean'))
    return false;
  if (citation.edited || version !== undefined || sources.some((s) => s.edited)) {
    if (!identifier(version) || !sources.some((s) => s.kind === 'comment')) return false;
  }
  return sources.every(
    (s) =>
      (s.kind === 'comment' ||
        s.kind === role ||
        (role === 'recheck-requested' && s.kind === 'claim')) &&
      s.actor === actor &&
      sameScope(s, citation) &&
      s.version === version,
  );
}

// Compare source sequences within a run. Arrival order cannot break a tie.
function latestObservations(runs) {
  let latest = -1;
  for (const { sequence = 0 } of runs) {
    if (!Number.isSafeInteger(sequence) || sequence < 0) return [];
    latest = Math.max(latest, sequence);
  }
  return runs.filter(({ sequence = 0 }) => sequence === latest);
}

function passedRun(records, ref, citation, parent = false) {
  if (!records.ciRefs.get(ref) || records.originalRefs.has(ref)) return false;
  const sources = records.byRef.get(ref) ?? [];
  const runs = sources.filter((s) => s.kind === 'ci');
  const latest = latestObservations(runs);
  if (!latest.length) return false;
  const { runRef } = latest[0];
  if (parent && runRef !== undefined) return false;
  for (const record of sources) {
    if (record.kind === 'ci') {
      if (!sameScope(record, citation) || record.runRef !== runRef) return false;
    } else if (
      // Competing fixes may cite the same run. Only the checked revision can keep it.
      record.kind !== 'verdict' ||
      record.actor !== citation.actor ||
      record.review !== citation.review ||
      record.finding !== citation.finding ||
      !records.fixes.some((fix) => same(pinOf(record.pin), fix))
    )
      return false;
  }
  for (const run of latest) {
    if (run.state !== 'passed') return false;
    if (!parent && (run.executed !== true || run.finding !== citation.finding)) return false;
  }
  return runRef === undefined || (identifier(runRef) && passedRun(records, runRef, citation, true));
}

function supportsVerdict(records, verdict) {
  if (records.ciRefs.has(verdict.ref)) {
    return (
      (verdict.edited === undefined || verdict.edited === false) &&
      verdict.version === undefined &&
      passedRun(records, verdict.ref, verdict)
    );
  }
  return matchesRecord(records, verdict, 'verdict');
}

// One independent check per original finding. Never pick a winner by arrival order.
function decisions(findings, facts, reviewer, records) {
  const refs = new Map(findings.map(({ ref }) => [ref, null]));
  const verdicts = facts.filter((e) => e.kind === 'verdict' && e.actor === reviewer);
  const checks = new Map();
  const disputed = new Set(records.disputed);
  for (const verdict of verdicts) {
    const { finding, state, check, ref, version } = verdict;
    if (!findings.some(({ id }) => id === finding) || !supportsVerdict(records, verdict)) {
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
      const result = { state, check: plain(check, 160), ref, ...(version && { version }) };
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

// A newer pass on one check cannot clear another check's failure.
function latestCI(facts, records) {
  const states = new Set();
  const current = new Set(facts.filter((e) => e.kind === 'ci').map((e) => e.ref));
  for (const ref of current) {
    const runs = records.byRef.get(ref).filter((e) => e.kind === 'ci');
    const latest = latestObservations(runs);
    const state = latest[0]?.state;
    if (
      records.ciRefs.get(ref) &&
      ['passed', 'failed', 'pending'].includes(state) &&
      latest.every((r) => r.state === state)
    )
      states.add(state);
    else states.add('unknown');
  }
  return ['failed', 'unknown', 'pending', 'passed'].find((s) => states.has(s)) ?? 'unknown';
}

// One comment can both report a fix and request a recheck. All observations
// of that comment must agree. The reference stays off limits as reviewer proof.
function matchesRequest(records, request, review, findings) {
  const { requester, implementer, claimActor } = review;
  if (!matchesRecord(records, request, 'recheck-requested')) return false;
  for (const event of records.byRef.get(request.ref)) {
    if (event.kind === 'claim') {
      if (requester !== implementer && requester !== claimActor) return false;
      if (!findings.some(({ id }) => id === event.finding)) return false;
    }
  }
  return true;
}

// A trusted request consumes the one recheck. Its reply may contain no verdicts.
// Match by reference, never by arrival order, comment text or display name.
function recheckReceipt(events, review, next, findings, records) {
  const { requester, reviewer, id } = review;
  if (!next) return null;
  let request;
  let answer;
  for (const event of events) {
    if (!recheckKinds.has(event?.kind)) continue;
    const { actor, ref } = event;
    if (event.review !== id || !same(pinOf(event.pin), next)) return null;
    if (!identifier(ref) || records.originalRefs.has(ref)) return null;
    if (event.kind === 'recheck-requested') {
      if (actor !== requester || (request && request.ref !== ref)) return null;
      request = event;
    } else {
      const { requestRef, requestVersion, version } = event;
      const reply = { ref, requestRef, requestVersion, version };
      if (
        actor !== reviewer ||
        !matchesRecord(records, event, 'recheck-answered') ||
        (answer && !same(answer, reply))
      )
        return null;
      answer = reply;
    }
  }
  if (!request) return null;
  if (answer && (answer.requestRef !== request.ref || answer.requestVersion !== request.version))
    return null;
  if (!matchesRequest(records, request, review, findings)) return null;
  return {
    requester,
    requestRef: request.ref,
    ...(request.version && { requestVersion: request.version }),
    ...(answer && { answerRef: answer.ref }),
    ...(answer?.version && { answerVersion: answer.version }),
  };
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
export function replayCloudReview(review, observationsIn, current) {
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
  if (!Array.isArray(observationsIn))
    return stop('Check the review observations before continuing.');
  const events = observationsIn.map(normalize);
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
  const records = indexRecords(events, review, originals, fixes);
  if (!originals.length) {
    const report = normalize(review.report);
    if (
      report?.completed !== true ||
      report.review !== id ||
      report.actor !== reviewer ||
      !same(pinOf(report.pin), pin) ||
      !matchesRecord(records, report, 'report')
    )
      return stop('Confirm the completed review on the original commit.');
    history.original.report = report.ref;
    if (report.version) history.original.reportVersion = report.version;
  }

  const target = next ?? pin;
  // Late evidence on A, resolved threads and general praise cannot answer for B.
  // Another review's evidence always counts as a mismatch, whichever commit it names.
  const observations = events.filter(
    (e) =>
      ['verdict', 'claim', 'ci'].includes(e?.kind) &&
      !(fixes.length && e.review === id && same(pinOf(e.pin), pin)),
  );
  const matches = (e, fix) => e.review === id && same(pinOf(e.pin), fix);
  const facts = observations.filter((e) => matches(e, target));
  const verdicts = facts.filter((e) => e.kind === 'verdict');
  const { issues, invalid } = next
    ? decisions(originals, facts, reviewer, records)
    : { issues: originals.map((f) => ({ ...f, state: 'open' })) };
  if (next) history.update = { ...next, issues };
  if (fixes.length > 1)
    history.competing = fixes.map((fix) => {
      const scoped = observations.filter((e) => matches(e, fix));
      return { ...fix, issues: decisions(originals, scoped, reviewer, records).issues };
    });

  const { requester } = review;
  const validRequester =
    identifier(requester) && requester.toLowerCase() !== reviewer.toLowerCase();
  const hasRecheck = events.some((event) => recheckKinds.has(event?.kind));
  const receipt =
    hasRecheck && validRequester ? recheckReceipt(events, review, next, originals, records) : null;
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
  if (invalid || records.unreadable || records.disputed.size)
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
    ci: latestCI(facts, records),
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
