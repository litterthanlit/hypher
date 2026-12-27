import { createHash } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';
import { findSecretInValue } from '../../packages/hypher-cli/vendor/secretScan.mjs';
import { previewCloudReview } from './cloud-review-preview.mjs';

export const TARGET_REPO = 'litterthanlit/hypher';
// Protect #221 (baseline), #236/#237 (manual test controls) and #240 (parallel work).
export const RESERVED_PRS = new Set([221, 236, 237, 240]);
export const EXPECTED_SENDER = 'github-actions[bot]';
export const EXPECTED_REVIEWER = 'chatgpt-codex-connector[bot]';
export const EXPECTED_GITHUB_API_VERSION = '2026-03-10';
export const DEFAULT_TIMEOUT_MS = 10 * 60_000;

const FORBIDDEN_CREDENTIAL_KEYS = [
  'personalToken',
  'pat',
  'oauthToken',
  'userToken',
  'asUser',
  'impersonate',
  'fallbackToPersonal',
  'founderToken',
  'apiKey',
  'openaiApiKey',
];

const REFUSAL_PATTERN =
  /create a codex account|connect to github|usage limits for code reviews|cannot review requests from bots|bot comments are not supported|not authorized/i;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const positiveInt = (v) => Number.isSafeInteger(v) && v > 0;
const validId = (v) => typeof v === 'string' && /^[a-zA-Z0-9][\w.-]{0,79}$/.test(v);
const alias = (v) => (typeof v === 'string' ? v.toLowerCase().replace(/\[bot\]$/, '') : '');

export function sha256Hex(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex');
}

export function probeIdempotencyKey({ grantId, setupId, action, pin, messageSha256, attempt }) {
  const payload = JSON.stringify([
    'probe-v1',
    grantId,
    setupId,
    action,
    pin?.repo,
    pin?.number,
    pin?.base,
    pin?.head,
    messageSha256,
    attempt,
  ]);
  return `probe-v1:${sha256Hex(payload)}`;
}

function hasForbiddenCredentialField(obj) {
  if (!isPlainObject(obj)) return false;
  for (const key of FORBIDDEN_CREDENTIAL_KEYS) {
    if (Object.hasOwn(obj, key) && obj[key] !== undefined && obj[key] !== false && obj[key] !== null) {
      return true;
    }
  }
  return false;
}

function validateWorkflowPermissions(permissions) {
  if (!isPlainObject(permissions)) return false;
  const keys = Object.keys(permissions);
  if (keys.length === 0 || keys.some((k) => k !== 'contents' && k !== 'pull-requests')) return false;
  if (permissions['pull-requests'] !== 'write') return false;
  if (Object.hasOwn(permissions, 'contents') && permissions.contents !== 'read') return false;
  return true;
}

function validateIdentityEvidence(evidence, scope) {
  if (!isPlainObject(evidence)) {
    return { ok: false, code: 'missing-identity-evidence', blocked: 'Explicit identity evidence is required.' };
  }
  if (hasForbiddenCredentialField(evidence) || hasForbiddenCredentialField(evidence.sender)) {
    return {
      ok: false,
      code: 'impersonation-forbidden',
      blocked: 'Personal credentials, extra API keys and founder impersonation are forbidden.',
    };
  }
  if (evidence.founderLogin !== undefined && alias(evidence.founderLogin) === alias(EXPECTED_SENDER)) {
    return {
      ok: false,
      code: 'impersonation-forbidden',
      blocked: 'Sender identity must never match or impersonate the founder.',
    };
  }
  const { sender, reviewer, implementer, workflow } = evidence;
  if (!isPlainObject(sender) || !isPlainObject(reviewer) || !isPlainObject(implementer)) {
    return { ok: false, code: 'missing-identity-evidence', blocked: 'Sender, reviewer and implementer evidence are required.' };
  }
  if (
    sender.login !== EXPECTED_SENDER ||
    sender.type !== 'Bot' ||
    sender.appSlug !== 'github-actions' ||
    sender.authMode !== 'github_token' ||
    sender.tokenSource !== 'GITHUB_TOKEN' ||
    sender.isPersonalCredential !== false
  ) {
    return {
      ok: false,
      code: 'impersonation-forbidden',
      blocked: 'Sender must authenticate strictly as github-actions[bot] via job GITHUB_TOKEN.',
    };
  }
  if (
    !positiveInt(sender.actorId) ||
    !positiveInt(sender.installationId) ||
    reviewer.login !== EXPECTED_REVIEWER ||
    reviewer.type !== 'Bot' ||
    reviewer.appSlug !== 'chatgpt-codex-connector' ||
    !positiveInt(reviewer.actorId) ||
    !positiveInt(reviewer.installationId) ||
    implementer.login !== scope.implementer ||
    implementer.sessionId !== scope.session ||
    implementer.verified !== true ||
    !positiveInt(implementer.actorId) ||
    new Set([sender.actorId, reviewer.actorId, implementer.actorId]).size !== 3
  ) {
    return {
      ok: false,
      code: 'missing-identity-evidence',
      blocked: 'Confirm distinct authenticated actor, installation and session IDs.',
    };
  }
  if (
    !isPlainObject(workflow) ||
    workflow.repo !== TARGET_REPO ||
    workflow.ref !== 'refs/heads/main' ||
    workflow.sha !== scope.pin.base ||
    workflow.event !== 'workflow_dispatch' ||
    workflow.runAttempt !== 1 ||
    workflow.executesPrCode !== false ||
    !validateWorkflowPermissions(workflow.permissions)
  ) {
    return {
      ok: false,
      code: 'invalid-workflow-context',
      blocked: 'Workflow must run attempt 1 from trusted main via workflow_dispatch with minimal permissions and no PR code execution.',
    };
  }
  return { ok: true };
}

function validatePrSnapshot(prSnapshot, scope) {
  if (!isPlainObject(prSnapshot)) {
    return { ok: false, code: 'pr-changed', blocked: 'Fresh pre-send PR snapshot is required.' };
  }
  // Explicitly ignore prSnapshot.title and prSnapshot.body: PR prose is untrusted input.
  const { pin, files } = scope;
  const ok =
    prSnapshot.repo === TARGET_REPO &&
    prSnapshot.repo === pin.repo &&
    prSnapshot.number === pin.number &&
    prSnapshot.open === true &&
    prSnapshot.draft === true &&
    prSnapshot.baseBranch === pin.baseBranch &&
    prSnapshot.headBranch === pin.headBranch &&
    prSnapshot.base === pin.base &&
    prSnapshot.head === pin.head &&
    prSnapshot.headRepo === pin.repo &&
    prSnapshot.main === pin.base &&
    same(prSnapshot.parents, [pin.base]) &&
    same(prSnapshot.files, files);
  if (!ok) {
    return {
      ok: false,
      code: 'pr-changed',
      blocked: 'PR state changed or no longer matches the approved disposable draft revision.',
    };
  }
  return { ok: true };
}

/**
 * Offline mock of Opus's durable safety boundary (reservations, usage caps and Stop/Revoke).
 * Not a durable permission store: use only in tests and offline rehearsals.
 */
export function createMockSafetyBoundary(initial = {}) {
  let stopped = initial.stopped === true;
  let revoked = initial.revoked === true;
  const connected = initial.connected !== false;
  const capsRemaining = { reviews: initial.capsRemaining?.reviews ?? 1 };
  const reservedKeys = new Set();
  const reservedGrants = new Set();
  const outcomes = new Map();
  let seq = 0;

  return {
    mockOnly: true,
    checkStatus() {
      return { stopped, revoked, connected, capsRemaining: { ...capsRemaining } };
    },
    reserve(req) {
      if (stopped || revoked || !connected) {
        return { ok: false, reserved: false, reason: 'stopped-or-revoked' };
      }
      if (!Number.isSafeInteger(req.now) || !Number.isSafeInteger(req.expires) || req.now >= req.expires) {
        return { ok: false, reserved: false, reason: 'expired' };
      }
      if (req.attempt !== 1 || reservedKeys.has(req.idempotencyKey) || reservedGrants.has(req.grantId)) {
        return { ok: false, reserved: false, reason: 'already-reserved' };
      }
      if (capsRemaining.reviews < 1) {
        return { ok: false, reserved: false, reason: 'cap-exceeded' };
      }
      capsRemaining.reviews -= 1;
      reservedKeys.add(req.idempotencyKey);
      reservedGrants.add(req.grantId);
      seq += 1;
      return {
        ok: true,
        reserved: true,
        reservationId: `mock-res-${seq}`,
        idempotencyKey: req.idempotencyKey,
        grantId: req.grantId,
        messageSha256: req.messageSha256,
        attempt: 1,
        expires: req.expires,
        stopped: false,
        revoked: false,
        capsRemaining: { ...capsRemaining },
      };
    },
    recordOutcome(entry) {
      outcomes.set(entry.reservationId, { ...entry });
      return { ok: true };
    },
    stop() {
      stopped = true;
    },
    revoke() {
      revoked = true;
    },
    getOutcome(reservationId) {
      return outcomes.get(reservationId) ?? null;
    },
  };
}

function fail(code, blocked, reservation = null) {
  return { ok: false, blocked, code, request: null, reservation };
}

/**
 * Offline sender prototype. Consumes an approved previewCloudReview() result,
 * enforces strict repository, revision, identity and reservation guards, and
 * emits the exact proposed GitHub REST request without performing network I/O.
 */
export function prepareCloudReviewSend({
  grant,
  current,
  approvedPreview,
  identityEvidence,
  prSnapshot,
  safety,
  priorAttempts = [],
} = {}) {
  if (
    findSecretInValue(grant) ||
    findSecretInValue(current) ||
    findSecretInValue(approvedPreview) ||
    findSecretInValue(identityEvidence)
  ) {
    return fail('secret-detected', 'Potential secret detected in request metadata.');
  }
  if (!isPlainObject(approvedPreview) || approvedPreview.blocked !== null || !isPlainObject(approvedPreview.preview)) {
    return fail('preview-not-approved', 'An approved previewCloudReview() result is required.');
  }
  if (RESERVED_PRS.has(grant?.scope?.pin?.number)) {
    return fail('reserved-pr', 'Target PR number is reserved and cannot be used for this probe.');
  }

  const fresh = previewCloudReview(grant, current);
  if (fresh.blocked !== null || !fresh.preview) {
    return fail('preview-blocked', fresh.blocked);
  }
  if (approvedPreview.preview.message !== fresh.preview.message) {
    return fail('message-changed', 'Approved message no longer matches the bound preview.');
  }
  if (!same(approvedPreview, fresh)) {
    return fail('preview-mismatch', 'Approved preview no longer matches the current grant and scope.');
  }
  if (!Array.isArray(priorAttempts) || priorAttempts.length > 0) {
    return fail('previously-attempted', 'A prior attempt already exists. Do not retry.');
  }

  const idCheck = validateIdentityEvidence(identityEvidence, grant.scope);
  if (!idCheck.ok) return fail(idCheck.code, idCheck.blocked);

  const prCheck = validatePrSnapshot(prSnapshot, grant.scope);
  if (!prCheck.ok) return fail(prCheck.code, prCheck.blocked);

  if (!isPlainObject(safety) || typeof safety.reserve !== 'function') {
    return fail('missing-safety-boundary', 'An explicit safety reservation boundary is required.');
  }
  if (typeof safety.checkStatus === 'function') {
    const status = safety.checkStatus({ grantId: grant.id, now: current.now });
    if (!status || status.stopped !== false || status.revoked !== false || status.connected !== true) {
      return fail('stopped-or-revoked', 'Grant is stopped, revoked or disconnected in safety controls.');
    }
  }

  const { pin, files } = grant.scope;
  const message = fresh.preview.message;
  const messageSha256 = sha256Hex(message);
  const idempotencyKey = probeIdempotencyKey({
    grantId: grant.id,
    setupId: grant.setupId,
    action: grant.action,
    pin,
    messageSha256,
    attempt: 1,
  });

  const reservation = safety.reserve({
    idempotencyKey,
    grantId: grant.id,
    setupId: grant.setupId,
    action: grant.action,
    repo: pin.repo,
    prNumber: pin.number,
    base: pin.base,
    head: pin.head,
    sender: fresh.preview.sender,
    reviewer: fresh.preview.reviewer,
    messageSha256,
    attempt: 1,
    now: current.now,
    expires: grant.expires,
    estimatedUsage: { githubMinutes: 1, codexReviews: 1, includedOnly: true },
  });

  if (!isPlainObject(reservation) || reservation.ok !== true || reservation.reserved !== true) {
    return fail(
      'reservation-denied',
      reservation?.reason ?? 'Safety boundary refused to reserve this send.',
      reservation ?? null,
    );
  }
  if (
    !validId(reservation.reservationId) ||
    reservation.idempotencyKey !== idempotencyKey ||
    reservation.grantId !== grant.id ||
    reservation.messageSha256 !== messageSha256 ||
    reservation.attempt !== 1 ||
    reservation.stopped !== false ||
    reservation.revoked !== false ||
    !Number.isSafeInteger(reservation.expires) ||
    reservation.expires <= current.now ||
    reservation.expires > grant.expires
  ) {
    return fail('invalid-reservation', 'Safety reservation did not match the exact approved send.');
  }

  const request = {
    method: 'POST',
    url: `https://api.github.com/repos/${pin.repo}/issues/${pin.number}/comments`,
    headers: {
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': EXPECTED_GITHUB_API_VERSION,
      Authorization: 'Bearer <GITHUB_TOKEN>',
    },
    body: {
      body: message,
    },
    binding: {
      grantId: grant.id,
      setupId: grant.setupId,
      action: grant.action,
      reservationId: reservation.reservationId,
      idempotencyKey,
      messageSha256,
      repo: pin.repo,
      number: pin.number,
      baseBranch: pin.baseBranch,
      headBranch: pin.headBranch,
      base: pin.base,
      head: pin.head,
      files: [...files],
      sender: fresh.preview.sender,
      reviewer: fresh.preview.reviewer,
      expires: grant.expires,
      attempt: 1,
    },
  };

  return { ok: true, blocked: null, code: 'ready-dry-run', request, reservation };
}

/**
 * Rehearses one offline dispatch through an explicitly fake transport only.
 * Never treats comment delivery as reviewer activation and never retries.
 */
export function rehearseProbeDispatch({
  grant,
  current,
  approvedPreview,
  identityEvidence,
  prSnapshot,
  safety,
  priorAttempts = [],
  transport,
  preSendCheck = null,
} = {}) {
  if (!isPlainObject(transport) || transport.offlineFake !== true || typeof transport.postComment !== 'function') {
    return {
      ok: false,
      sent: false,
      delivery: 'not-sent',
      reviewerActivated: false,
      attemptSpent: false,
      retryAllowed: false,
      code: 'fake-transport-required',
      blocked: 'Offline rehearsal requires an explicit fake transport (offlineFake: true).',
      request: null,
      reservation: null,
      receipt: null,
    };
  }

  const prepared = prepareCloudReviewSend({
    grant,
    current,
    approvedPreview,
    identityEvidence,
    prSnapshot,
    safety,
    priorAttempts,
  });
  if (!prepared.ok) {
    return {
      ...prepared,
      sent: false,
      delivery: 'not-sent',
      reviewerActivated: false,
      attemptSpent: false,
      retryAllowed: false,
      receipt: null,
    };
  }

  const { request, reservation } = prepared;
  if (typeof preSendCheck === 'function') {
    const check = preSendCheck({ request, reservation });
    if (check?.stopped === true || check?.revoked === true) {
      safety.recordOutcome?.({
        reservationId: reservation.reservationId,
        status: 'aborted-before-send',
        retryAllowed: false,
        reason: check.reason ?? 'stopped-or-revoked',
      });
      return {
        ok: false,
        sent: false,
        delivery: 'aborted-before-send',
        reviewerActivated: false,
        attemptSpent: true,
        retryAllowed: false,
        code: 'stopped-or-revoked',
        blocked: check.reason ?? 'Permission stopped or revoked before sending.',
        request: null,
        reservation,
        receipt: null,
      };
    }
    if (check?.prSnapshot) {
      const recheck = validatePrSnapshot(check.prSnapshot, grant.scope);
      if (!recheck.ok) {
        safety.recordOutcome?.({
          reservationId: reservation.reservationId,
          status: 'aborted-before-send',
          retryAllowed: false,
          reason: recheck.code,
        });
        return {
          ok: false,
          sent: false,
          delivery: 'aborted-before-send',
          reviewerActivated: false,
          attemptSpent: true,
          retryAllowed: false,
          code: recheck.code,
          blocked: recheck.blocked,
          request: null,
          reservation,
          receipt: null,
        };
      }
    }
  }

  let response;
  try {
    response = transport.postComment(request);
  } catch (error) {
    safety.recordOutcome?.({
      reservationId: reservation.reservationId,
      status: 'uncertain',
      retryAllowed: false,
      reason: error?.message ?? 'transport-error',
    });
    return {
      ok: false,
      sent: false,
      delivery: 'uncertain',
      reviewerActivated: false,
      attemptSpent: true,
      retryAllowed: false,
      code: 'delivery-uncertain',
      blocked: 'Transport failed; comment delivery is uncertain. Reconcile manually and do not retry.',
      request,
      reservation,
      receipt: {
        delivery: 'uncertain',
        commentId: null,
        reservationId: reservation.reservationId,
        idempotencyKey: request.binding.idempotencyKey,
        binding: request.binding,
      },
    };
  }

  if (
    !isPlainObject(response) ||
    response.uncertain === true ||
    response.status !== 201 ||
    !positiveInt(response.commentId) ||
    !Number.isSafeInteger(response.createdAt)
  ) {
    safety.recordOutcome?.({
      reservationId: reservation.reservationId,
      status: 'uncertain',
      retryAllowed: false,
      reason: `ambiguous-status-${response?.status ?? 'none'}`,
    });
    return {
      ok: false,
      sent: false,
      delivery: 'uncertain',
      reviewerActivated: false,
      attemptSpent: true,
      retryAllowed: false,
      code: 'delivery-uncertain',
      blocked: 'GitHub response was ambiguous; treat attempt as spent and reconcile manually.',
      request,
      reservation,
      receipt: {
        delivery: 'uncertain',
        commentId: null,
        reservationId: reservation.reservationId,
        idempotencyKey: request.binding.idempotencyKey,
        binding: request.binding,
      },
    };
  }

  if (response.author !== EXPECTED_SENDER || response.authorType !== 'Bot' || response.body !== request.body.body) {
    safety.recordOutcome?.({
      reservationId: reservation.reservationId,
      status: 'sender-identity-mismatch',
      commentId: response.commentId,
      retryAllowed: false,
    });
    return {
      ok: false,
      sent: true,
      delivery: 'comment-delivered',
      reviewerActivated: false,
      attemptSpent: true,
      retryAllowed: false,
      code: 'sender-identity-mismatch',
      blocked: 'Posted comment author or body did not match github-actions[bot] and the approved message.',
      request,
      reservation,
      receipt: {
        delivery: 'comment-delivered',
        commentId: response.commentId,
        url: response.url ?? null,
        author: response.author ?? null,
        createdAt: response.createdAt,
        reservationId: reservation.reservationId,
        idempotencyKey: request.binding.idempotencyKey,
        binding: request.binding,
      },
    };
  }

  safety.recordOutcome?.({
    reservationId: reservation.reservationId,
    status: 'delivered',
    commentId: response.commentId,
    retryAllowed: false,
  });

  // Delivering a GitHub comment proves only comment receipt, never reviewer activation.
  return {
    ok: true,
    sent: true,
    delivery: 'comment-delivered',
    reviewerActivated: false,
    attemptSpent: true,
    retryAllowed: false,
    code: 'comment-delivered',
    blocked: null,
    request,
    reservation,
    receipt: {
      delivery: 'comment-delivered',
      commentId: response.commentId,
      url: response.url ?? null,
      author: response.author,
      createdAt: response.createdAt,
      reservationId: reservation.reservationId,
      idempotencyKey: request.binding.idempotencyKey,
      binding: request.binding,
    },
  };
}

function validFinding(finding, allowedFiles) {
  return (
    isPlainObject(finding) &&
    typeof finding.id === 'string' &&
    finding.id.length > 0 &&
    typeof finding.path === 'string' &&
    allowedFiles.includes(finding.path) &&
    typeof finding.summary === 'string' &&
    finding.summary.trim().length > 0 &&
    typeof finding.evidenceRef === 'string' &&
    finding.evidenceRef.trim().length > 0
  );
}

/**
 * Deterministically classifies simulated post-send GitHub events against the
 * bound comment receipt. Order-independent and duplicate-safe.
 */
export function evaluateProbeOutcome({
  receipt,
  events = [],
  now,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  safetyStatus = null,
} = {}) {
  const base = {
    commentDelivered: receipt?.delivery === 'comment-delivered' && positiveInt(receipt?.commentId),
    acknowledged: false,
    reviewerActivated: false,
    issueSpecificProof: false,
    verifiedCount: 0,
    findingsCount: 0,
    findings: [],
    refusalReason: null,
    otherActorResponses: [],
    ignoredCount: 0,
    retryAllowed: false,
  };

  if (safetyStatus?.stopped === true || safetyStatus?.revoked === true) {
    return {
      ...base,
      status: 'revoked-or-stopped',
      nextAction: 'halt-and-preserve-audit-trail',
    };
  }
  if (!base.commentDelivered || !isPlainObject(receipt?.binding)) {
    return {
      ...base,
      commentDelivered: false,
      status: 'delivery-uncertain',
      nextAction: 'reconcile-github-manually-do-not-retry',
    };
  }

  const { binding } = receipt;
  const sorted = [...(Array.isArray(events) ? events : [])]
    .filter((e) => isPlainObject(e))
    .sort((a, b) => {
      const ta = Number.isSafeInteger(a.createdAt) ? a.createdAt : -1;
      const tb = Number.isSafeInteger(b.createdAt) ? b.createdAt : -1;
      if (ta !== tb) return ta - tb;
      return String(a.id ?? '').localeCompare(String(b.id ?? ''));
    });

  const seenIds = new Set();
  let acknowledged = false;
  let prHeadChanged = false;
  let refusalReason = null;
  let genericReply = false;
  const findings = [];
  const seenFindingRefs = new Set();
  const otherActorResponses = [];
  let ignoredCount = 0;

  for (const event of sorted) {
    const eventKey = event.id !== undefined ? String(event.id) : null;
    if (eventKey !== null) {
      if (seenIds.has(eventKey)) {
        ignoredCount += 1;
        continue;
      }
      seenIds.add(eventKey);
    }

    if (
      event.repo !== binding.repo ||
      event.prNumber !== binding.number ||
      !Number.isSafeInteger(event.createdAt) ||
      event.createdAt < receipt.createdAt
    ) {
      ignoredCount += 1;
      continue;
    }

    if (event.kind === 'check_run' || event.kind === 'check_suite' || event.kind === 'status') {
      ignoredCount += 1;
      continue;
    }

    if (event.actor === binding.sender && event.commentId === receipt.commentId) {
      ignoredCount += 1;
      continue;
    }

    if (event.kind === 'pr_head_changed' || event.kind === 'synchronize') {
      if (event.commitId && event.commitId !== binding.head) prHeadChanged = true;
      else ignoredCount += 1;
      continue;
    }

    if (event.actor !== binding.reviewer || event.actorType !== 'Bot') {
      if (event.kind === 'comment' || event.kind === 'review') {
        otherActorResponses.push({ id: eventKey, actor: event.actor ?? 'unknown', kind: event.kind });
      }
      ignoredCount += 1;
      continue;
    }

    // Event is from the assigned Codex reviewer bot on the exact repo and PR.
    if (event.kind === 'reaction') {
      if (event.content === 'eyes' && event.commentId === receipt.commentId) acknowledged = true;
      else ignoredCount += 1;
      continue;
    }

    if (event.kind === 'comment' && event.statusOnly === true) {
      acknowledged = true;
      continue;
    }

    if (event.kind !== 'comment' && event.kind !== 'review') {
      ignoredCount += 1;
      continue;
    }

    if (event.commitId !== undefined && event.commitId !== binding.head) {
      ignoredCount += 1;
      continue;
    }

    const body = typeof event.body === 'string' ? event.body : '';
    if (event.classification === 'refusal' || REFUSAL_PATTERN.test(body)) {
      refusalReason = refusalReason ?? (body.trim() || 'Codex refused the bot request.');
      continue;
    }

    const validEventFindings =
      event.commitId === binding.head && Array.isArray(event.findings)
        ? event.findings.filter((f) => validFinding(f, binding.files))
        : [];

    if (validEventFindings.length > 0) {
      for (const f of validEventFindings) {
        if (!seenFindingRefs.has(f.evidenceRef)) {
          seenFindingRefs.add(f.evidenceRef);
          findings.push({ id: f.id, path: f.path, line: f.line ?? null, summary: f.summary, evidenceRef: f.evidenceRef });
        }
      }
    } else if (body.trim().length > 0) {
      genericReply = true;
    } else {
      ignoredCount += 1;
    }
  }

  const common = {
    ...base,
    acknowledged,
    otherActorResponses,
    ignoredCount,
  };

  if (prHeadChanged) {
    return {
      ...common,
      status: 'superseded-by-pr-change',
      reviewerActivated: findings.length > 0 || genericReply,
      issueSpecificProof: false,
      nextAction: 'stop-and-request-fresh-approval-for-new-head',
    };
  }
  if (refusalReason !== null) {
    return {
      ...common,
      status: 'explicitly-refused',
      reviewerActivated: false,
      issueSpecificProof: false,
      refusalReason,
      nextAction: 'switch-to-supported-fallback',
    };
  }
  if (findings.length > 0) {
    return {
      ...common,
      status: 'accepted-with-findings',
      reviewerActivated: true,
      issueSpecificProof: true,
      findingsCount: findings.length,
      findings,
      nextAction: 'review-findings-before-repair-approval',
    };
  }
  if (genericReply) {
    return {
      ...common,
      status: 'accepted-generic-praise',
      reviewerActivated: true,
      issueSpecificProof: false,
      verifiedCount: 0,
      nextAction: 'assisted-fallback-or-fresh-independent-check',
    };
  }

  const timedOut = Number.isSafeInteger(now) && now >= receipt.createdAt + timeoutMs;
  if (!timedOut) {
    return {
      ...common,
      status: 'waiting',
      nextAction: 'continue-waiting-until-timeout',
    };
  }
  if (acknowledged) {
    return {
      ...common,
      status: 'stalled-timeout',
      reviewerActivated: false,
      issueSpecificProof: false,
      nextAction: 'switch-to-supported-fallback',
    };
  }
  if (otherActorResponses.length > 0) {
    return {
      ...common,
      status: 'other-actor-only',
      reviewerActivated: false,
      issueSpecificProof: false,
      nextAction: 'switch-to-supported-fallback',
    };
  }
  return {
    ...common,
    status: 'ignored-timeout',
    reviewerActivated: false,
    issueSpecificProof: false,
    nextAction: 'switch-to-supported-fallback',
  };
}
