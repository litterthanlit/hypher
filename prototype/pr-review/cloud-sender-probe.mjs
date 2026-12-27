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

// Fields owned by PR #242's safety store (cloud-action-safety.mjs) that callers
// must not pass inside a safety snapshot.
const OWNED_SNAPSHOT_KEYS = ['now', 'stopped', 'revoked', 'attempt', 'dispatch', 'usage'];
const NATIVE_KINDS = ['setups', 'reviews', 'repairWakes', 'reports'];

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

// GitHub REST API comment timestamps have 1-second resolution (ISO-8601 whole seconds).
export const TIMESTAMP_PRECISION_MS = 1000;

const BOT_REFUSAL_PATTERN =
  /cannot review requests from bots|bot comments are not supported|automated (?:bot )?comments? (?:are )?not supported|bots? cannot trigger|requests from bots are not supported/i;
const ACCOUNT_SETUP_PATTERN =
  /create a codex account|connect (?:your account )?to github|link (?:your )?github account|codex account (?:is )?not connected/i;
const ACCESS_ERROR_PATTERN =
  /not authorized to (?:read|access)|does not have access to this repository|missing repository permissions|cannot access this repository|environment for this repo/i;
const QUOTA_PATTERN = /usage limits? for code reviews|reached your codex usage limits/i;
const STATUS_NEGATED_RUNNING_PATTERN = /\bnot\b[^.\n]{0,30}\bcompleted?\s+yet\b|\bin\s+progress\b|\brunning\b/i;
const STATUS_FAILED_PATTERN =
  /\b(?:could not|cannot|can't|unable to|failed to)\b[^.\n]{0,40}\bcompleted?\b|\b(?:failed|error|cancel(?:led|ed)?|aborted|timed?\s*out)\b/i;
const STATUS_COMPLETED_PATTERN =
  /"status"\s*:\s*"completed"|^\s*(?:codex review summary\s*[:\-]\s*)?(?:status\s*[:=]\s*)?completed\b/i;
const THUMBS_UP_CONTENTS = new Set(['+1', 'thumbs_up', '👍']);
const HEX40 = /^[0-9a-f]{40}$/;

function classifyStatusComment(event, body) {
  if (typeof event.reviewStatus === 'string') {
    const rs = event.reviewStatus.trim().toLowerCase();
    if (rs === 'completed') return 'completed';
    if (['failed', 'error', 'cancelled', 'canceled', 'aborted', 'timed_out'].includes(rs)) return 'failed';
    if (['running', 'queued', 'in_progress', 'pending'].includes(rs)) return 'running';
    return 'unknown';
  }
  if (STATUS_NEGATED_RUNNING_PATTERN.test(body)) return 'running';
  if (STATUS_FAILED_PATTERN.test(body)) return 'failed';
  if (STATUS_COMPLETED_PATTERN.test(body)) return 'completed';
  return 'running';
}

function parseCommentUrl(url) {
  if (typeof url !== 'string') return null;
  const m = /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/([1-9][0-9]*)#issuecomment-([1-9][0-9]*)$/.exec(url);
  if (!m) return null;
  const prNumber = Number(m[2]);
  const commentId = Number(m[3]);
  if (!Number.isSafeInteger(prNumber) || !Number.isSafeInteger(commentId)) return null;
  return { repo: m[1], prNumber, commentId };
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const positiveInt = (v) => Number.isSafeInteger(v) && v > 0;
const validId = (v) => typeof v === 'string' && /^[a-zA-Z0-9][\w.-]{0,79}$/.test(v);
const validSha = (v) => typeof v === 'string' && HEX40.test(v) && !/^0+$/.test(v);
const alias = (v) => (typeof v === 'string' ? v.toLowerCase().replace(/\[bot\]$/, '') : '');
const floorSecond = (ms) => Math.floor(ms / TIMESTAMP_PRECISION_MS) * TIMESTAMP_PRECISION_MS;
const minReceiptTimestamp = (ts, ...floors) => {
  const wholeSecond = ts % TIMESTAMP_PRECISION_MS === 0;
  return Math.max(...floors.map((f) => (wholeSecond ? floorSecond(f) : f)));
};
function compareVersions(a, b) {
  if (a === b) return 0;
  const na = Number(a);
  const nb = Number(b);
  if (a !== '' && b !== '' && Number.isSafeInteger(na) && Number.isSafeInteger(nb)) {
    return na - nb;
  }
  return a < b ? -1 : 1;
}

export function sha256Hex(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex');
}

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const sortedReplacer = (_, value) =>
  isPlainObject(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value;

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

/**
 * Builds a #242-compatible safety snapshot without store-owned fields
 * (now, stopped, revoked, attempt, dispatch, usage).
 */
export function toSafetySnapshot(current, prSnapshot) {
  const copy = structuredClone(current ?? {});
  for (const key of OWNED_SNAPSHOT_KEYS) delete copy[key];
  if (isPlainObject(prSnapshot)) {
    copy.open = prSnapshot.open;
    copy.draft = prSnapshot.draft;
    copy.main = prSnapshot.main;
    copy.headRepo = prSnapshot.headRepo;
    copy.parents = structuredClone(prSnapshot.parents);
    if (isPlainObject(copy.scope)) {
      copy.scope = {
        ...copy.scope,
        files: structuredClone(prSnapshot.files),
        pin: {
          ...copy.scope.pin,
          repo: prSnapshot.repo,
          number: prSnapshot.number,
          baseBranch: prSnapshot.baseBranch,
          headBranch: prSnapshot.headBranch,
          base: prSnapshot.base,
          head: prSnapshot.head,
        },
      };
    }
  }
  return copy;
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
 * Small local in-memory fake matching PR #242's cloud-action-safety.mjs contract:
 * approve -> reserve (returns ticket) -> start (returns authoritative send) -> finish,
 * plus stop, revoke, recordNative and status. Not a durable store.
 */
export function createMockSafetyBoundary({
  setupId = 'setup-probe-1',
  setupAt = 1000,
  now = () => 3000,
  reservationExpires = undefined,
  failFinish = false,
  throwOnFinish = false,
} = {}) {
  let lastAt = setupAt;
  let stopped = false;
  const approvals = new Map();
  const revoked = new Set();
  const events = new Set();
  let attempt = null;
  let seq = 0;

  const usageOf = (ownAttempt = false) => {
    const usage = { setups: 1, reviews: attempt && !ownAttempt ? 1 : 0, repairWakes: 0, reports: 0 };
    for (const ev of events) {
      const kind = ev.split(':')[0];
      usage[kind] = (usage[kind] ?? 0) + 1;
    }
    return usage;
  };

  const account = (att) => {
    const st = att?.status ?? 'none';
    if (st === 'none' || st === 'reserved') {
      return { delivery: 'none', say: 'The request was not sent and can no longer start.' };
    }
    if (st === 'posted') {
      return { delivery: 'posted', say: `GitHub accepted comment ${att.commentId}.` };
    }
    return { delivery: 'unknown', say: 'Delivery is uncertain. Do not retry.' };
  };

  const check = (req, ownAttempt = false) => {
    if (!isPlainObject(req) || !isPlainObject(req.grant) || !isPlainObject(req.snapshot) || typeof req.message !== 'string') {
      return { blocked: 'Provide the approval, the current PR snapshot and the exact message.' };
    }
    if (OWNED_SNAPSHOT_KEYS.some((k) => Object.hasOwn(req.snapshot, k))) {
      return { blocked: 'The caller cannot supply time, stop, attempt or usage state.' };
    }
    const t = now();
    if (!Number.isSafeInteger(t) || t < lastAt) {
      return { blocked: 'The clock went backwards, so expiry cannot be checked.' };
    }
    if (req.grant.setupId !== setupId || req.grant.setupAt !== setupAt) {
      return { blocked: 'This approval belongs to a different setup.' };
    }
    const taken = Boolean(attempt) && !ownAttempt;
    const { blocked, preview } = previewCloudReview(req.grant, {
      ...req.snapshot,
      now: t,
      stopped,
      revoked: revoked.has(String(req.grant.id).toLowerCase()),
      attempt: taken ? 2 : 1,
      dispatch: taken ? attempt.status : 'unused',
      usage: usageOf(ownAttempt),
    });
    if (blocked) return { blocked };
    if (preview.message !== req.message) return { blocked: 'The message is not the exact one that would be sent.' };
    lastAt = t;
    const digest = sha256Hex(JSON.stringify({ grant: req.grant, preview }, sortedReplacer));
    return { blocked: null, grantId: req.grant.id, digest, request: structuredClone(preview), now: t };
  };

  return {
    mockOnly: true,
    approve(req) {
      const c = check(structuredClone(req));
      if (c.blocked) return { blocked: c.blocked };
      const key = c.grantId.toLowerCase();
      if (approvals.has(key)) return { blocked: 'This approval is already recorded.' };
      if (stopped || revoked.has(key)) return { blocked: 'This approval can no longer be used.' };
      approvals.set(key, { grantId: c.grantId, digest: c.digest, request: c.request });
      return { blocked: null };
    },
    reserve(req) {
      const c = check(structuredClone(req));
      if (c.blocked) return { blocked: c.blocked };
      if (attempt) return { blocked: 'This request was already attempted. Do not retry.' };
      const key = c.grantId.toLowerCase();
      if (approvals.get(key)?.digest !== c.digest) {
        return { blocked: 'This is not exactly what was approved. Ask for a new approval.' };
      }
      if (stopped || revoked.has(key)) return { blocked: 'This approval can no longer be used.' };
      seq += 1;
      const ticket = `mock-ticket-${seq}`;
      const expires = Number.isSafeInteger(reservationExpires) ? Math.min(reservationExpires, c.request.expires) : c.request.expires;
      attempt = { grantId: c.grantId, digest: c.digest, ticketHash: sha256Hex(ticket), status: 'reserved', expires };
      return { blocked: null, ticket, ...(Number.isSafeInteger(reservationExpires) ? { expires } : {}) };
    },
    start(ticket, req) {
      const c = check(structuredClone(req), true);
      if (c.blocked) return { blocked: c.blocked };
      const key = c.grantId.toLowerCase();
      if (!attempt || attempt.ticketHash !== sha256Hex(String(ticket)) || attempt.status !== 'reserved') {
        return { blocked: 'This send was not reserved here, or has already started. Do not retry.' };
      }
      if (attempt.digest !== c.digest) return { blocked: 'This send was reserved for a different approval.' };
      if (approvals.get(key)?.digest !== c.digest) return { blocked: 'This is not exactly what was approved.' };
      if (stopped || revoked.has(key)) return { blocked: 'This approval can no longer be used.' };
      if (Number.isSafeInteger(attempt.expires) && c.now >= attempt.expires) {
        return { blocked: 'Reservation expired before start.' };
      }
      attempt.status = 'started';
      return { blocked: null, send: structuredClone(approvals.get(key).request) };
    },
    finish(ticket, receipt) {
      if (throwOnFinish) throw new Error('disk write failed ghp_' + 'f'.repeat(24));
      if (failFinish) return { blocked: 'The safety record could not be saved.' };
      if (!attempt || attempt.ticketHash !== sha256Hex(String(ticket)) || attempt.status !== 'started') {
        return { blocked: 'This send was not started here, or already has a result.' };
      }
      const commentId = positiveInt(receipt?.commentId) ? receipt.commentId : null;
      if (commentId === null) attempt.status = 'uncertain';
      else Object.assign(attempt, { status: 'posted', commentId });
      return { blocked: null, ...account(attempt) };
    },
    stop() {
      stopped = true;
      return { blocked: null, ...account(attempt) };
    },
    revoke(grantId) {
      if (!validId(grantId)) return { blocked: 'Provide the approval ID, or use Stop.' };
      const key = grantId.toLowerCase();
      if (key === setupId.toLowerCase()) stopped = true;
      else revoked.add(key);
      const known = key === setupId.toLowerCase() || approvals.has(key);
      const affected = key === setupId.toLowerCase() || attempt?.grantId.toLowerCase() === key;
      return { blocked: null, ...account(affected ? attempt : null), known };
    },
    recordNative(kind, eventId) {
      const event = NATIVE_KINDS.includes(kind) && validId(eventId) ? `${kind}:${eventId}` : 'unidentified';
      events.add(event);
      return { blocked: null, usage: usageOf(false) };
    },
    status() {
      return {
        blocked: null,
        stopped,
        approvals: [...approvals].map(([key, { grantId, request }]) => ({
          grantId,
          revoked: revoked.has(key),
          expires: request.expires,
        })),
        attempt: attempt ? { grantId: attempt.grantId, status: attempt.status, ...(attempt.commentId ? { commentId: attempt.commentId } : {}) } : null,
        usage: usageOf(false),
      };
    },
  };
}

function fail(code, blocked, ticket = null, reservation = null) {
  return { ok: false, blocked, code, request: null, ticket, reservation };
}

function hasSafetyInterface(safety) {
  return (
    isPlainObject(safety) &&
    typeof safety.reserve === 'function' &&
    typeof safety.start === 'function' &&
    typeof safety.finish === 'function' &&
    typeof safety.status === 'function'
  );
}

/**
 * Offline sender prototype. Consumes an approved previewCloudReview() result,
 * enforces repo/PR/commit/message/identity/workflow guards, reserves once via
 * the #242-compatible safety store, and emits an immutable proposed REST request.
 */
export function prepareCloudReviewSend({
  grant: rawGrant,
  current: rawCurrent,
  approvedPreview: rawPreview,
  identityEvidence: rawEvidence,
  prSnapshot: rawPrSnapshot,
  safety,
  priorAttempts = [],
} = {}) {
  const grant = isPlainObject(rawGrant) ? structuredClone(rawGrant) : rawGrant;
  const current = isPlainObject(rawCurrent) ? structuredClone(rawCurrent) : rawCurrent;
  const approvedPreview = isPlainObject(rawPreview) ? structuredClone(rawPreview) : rawPreview;
  const identityEvidence = isPlainObject(rawEvidence) ? structuredClone(rawEvidence) : rawEvidence;
  const prSnapshot = isPlainObject(rawPrSnapshot) ? structuredClone(rawPrSnapshot) : rawPrSnapshot;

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

  if (!hasSafetyInterface(safety)) {
    return fail('missing-safety-boundary', 'An explicit #242-compatible safety store (reserve/start/finish/status) is required.');
  }

  const st = safety.status();
  if (!isPlainObject(st) || !Object.hasOwn(st, 'blocked') || st.blocked !== null) {
    return fail('reservation-denied', st?.blocked ?? 'Safety store status could not be verified.');
  }
  if (st.stopped === true) {
    return fail('stopped-or-revoked', 'Grant is stopped or revoked in safety controls.');
  }
  if (st.stopped !== false || !Array.isArray(st.approvals)) {
    return fail('reservation-denied', 'Safety store status is incomplete or invalid.');
  }
  if (st.approvals.some((a) => !isPlainObject(a) || typeof a.grantId !== 'string')) {
    return fail('reservation-denied', 'Safety store approval records are malformed.');
  }
  const grantRecords = st.approvals.filter((a) => a.grantId.toLowerCase() === grant.id.toLowerCase());
  if (grantRecords.length > 1) {
    return fail('reservation-denied', 'Safety store contains duplicate records for this grant.');
  }
  if (grantRecords.length === 1) {
    if (grantRecords[0].revoked === true) {
      return fail('stopped-or-revoked', 'Grant is stopped or revoked in safety controls.');
    }
    if (grantRecords[0].revoked !== false) {
      return fail('reservation-denied', 'Safety store revocation state is incomplete or invalid.');
    }
  }

  const message = fresh.preview.message;
  const snapshot = toSafetySnapshot(current, prSnapshot);
  const reserved = safety.reserve({ grant, snapshot, message });
  if (!isPlainObject(reserved) || reserved.blocked !== null || typeof reserved.ticket !== 'string' || !reserved.ticket) {
    return fail('reservation-denied', reserved?.blocked ?? 'Safety store refused to reserve this send.');
  }

  // Honor the earliest deadline, including an earlier reservation expiry.
  if (reserved.expires !== undefined && !positiveInt(reserved.expires)) {
    return fail('reservation-invalid', 'Safety reservation returned an invalid expiry timestamp.');
  }
  const deadlines = [grant.expires, fresh.preview.expires];
  if (reserved.expires !== undefined) deadlines.push(reserved.expires);
  const effectiveExpires = Math.min(...deadlines);
  if (current.now >= effectiveExpires) {
    return fail('approval-expired', 'Approval or reservation expired before preparation completed.');
  }

  const { pin, files } = grant.scope;
  const messageSha256 = sha256Hex(message);
  const idempotencyKey = probeIdempotencyKey({
    grantId: grant.id,
    setupId: grant.setupId,
    action: grant.action,
    pin,
    messageSha256,
    attempt: 1,
  });

  const binding = {
    grantId: grant.id,
    setupId: grant.setupId,
    setupAt: grant.setupAt,
    approvedAt: grant.approvedAt,
    action: grant.action,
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
    senderActorId: identityEvidence.sender.actorId,
    senderInstallationId: identityEvidence.sender.installationId,
    reviewer: fresh.preview.reviewer,
    reviewerActorId: identityEvidence.reviewer.actorId,
    reviewerInstallationId: identityEvidence.reviewer.installationId,
    implementerActorId: identityEvidence.implementer.actorId,
    expires: effectiveExpires,
    attempt: 1,
  };

  const request = deepFreeze({
    method: 'POST',
    url: `https://api.github.com/repos/${pin.repo}/issues/${pin.number}/comments`,
    headers: {
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': EXPECTED_GITHUB_API_VERSION,
      Authorization: 'Bearer <GITHUB_TOKEN>',
    },
    body: { body: message },
    binding,
  });

  const reservation = deepFreeze({
    ticket: reserved.ticket,
    grantId: grant.id,
    idempotencyKey,
    messageSha256,
    expires: effectiveExpires,
    attempt: 1,
  });

  return { ok: true, blocked: null, code: 'ready-dry-run', request, ticket: reserved.ticket, reservation };
}

function safeFinish(safety, ticket, receipt) {
  try {
    const res = safety.finish(ticket, receipt);
    if (!isPlainObject(res) || res.blocked !== null) return { ok: false };
    return { ok: true, result: res };
  } catch {
    return { ok: false };
  }
}

/**
 * Rehearses the full #242 flow (reserve -> mandatory final check -> start -> fresh clock check -> one fake send -> validate receipt -> finish).
 * Never passes mutable request objects into callbacks, uses start()'s returned message as final
 * authority, validates receipts before recording a commentId in finish(), never copies raw
 * exception text into stored reasons, and never retries.
 */
export function rehearseProbeDispatch({
  grant: rawGrant,
  current: rawCurrent,
  approvedPreview,
  identityEvidence,
  prSnapshot,
  safety,
  priorAttempts = [],
  transport,
  preSendCheck,
  now = Date.now,
} = {}) {
  const grant = isPlainObject(rawGrant) ? structuredClone(rawGrant) : rawGrant;
  const current = isPlainObject(rawCurrent) ? structuredClone(rawCurrent) : rawCurrent;

  if (!isPlainObject(transport) || transport.offlineFake !== true || typeof transport.postComment !== 'function') {
    return {
      ok: false,
      sent: false,
      delivery: 'not-sent',
      reviewerActivated: false,
      attemptSpent: false,
      retryAllowed: false,
      outcomeWriteFailed: false,
      code: 'fake-transport-required',
      blocked: 'Offline rehearsal requires an explicit fake transport (offlineFake: true).',
      abortReason: 'fake-transport-required',
      request: null,
      ticket: null,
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
      outcomeWriteFailed: false,
      abortReason: prepared.code,
      receipt: null,
    };
  }

  const { request: preparedRequest, ticket, reservation } = prepared;
  const binding = preparedRequest.binding;

  const abortBeforeSend = (code, blocked, abortReason, outcomeWriteFailed = false) => ({
    ok: false,
    sent: false,
    delivery: 'aborted-before-send',
    reviewerActivated: false,
    attemptSpent: true,
    retryAllowed: false,
    outcomeWriteFailed,
    code,
    blocked,
    abortReason,
    request: null,
    ticket,
    reservation,
    receipt: null,
  });

  if (typeof preSendCheck !== 'function') {
    return abortBeforeSend(
      'pre-send-check-failed',
      'Final pre-send permission check callback is mandatory.',
      'pre-send-check-missing',
    );
  }

  // Pass only deep-frozen cloned context — never trust any mutation made by the callback.
  const callbackContext = deepFreeze({
    request: structuredClone(preparedRequest),
    reservation: structuredClone(reservation),
  });

  let check;
  try {
    check = preSendCheck(callbackContext);
  } catch {
    return abortBeforeSend(
      'pre-send-check-failed',
      'Final pre-send check threw an error; aborted with zero transport calls.',
      'pre-send-check-error',
    );
  }

  if (!isPlainObject(check)) {
    return abortBeforeSend(
      'pre-send-check-failed',
      'Final pre-send check returned an incomplete result.',
      'pre-send-check-incomplete',
    );
  }
  if (check.stopped === true || check.revoked === true) {
    return abortBeforeSend('stopped-or-revoked', 'Permission stopped or revoked before sending.', 'stopped-or-revoked');
  }

  // Re-check safety store status AFTER callback (catches stop()/revoke() after reserve).
  const liveStatus = safety.status();
  const liveApprovals =
    isPlainObject(liveStatus) &&
    Array.isArray(liveStatus.approvals) &&
    !liveStatus.approvals.some((a) => !isPlainObject(a) || typeof a.grantId !== 'string')
      ? liveStatus.approvals.filter((a) => a.grantId.toLowerCase() === binding.grantId.toLowerCase())
      : null;
  const liveApproval = liveApprovals?.length === 1 ? liveApprovals[0] : null;
  if (
    !isPlainObject(liveStatus) ||
    !Object.hasOwn(liveStatus, 'blocked') ||
    liveStatus.blocked !== null ||
    liveStatus.stopped !== false ||
    liveApproval === null ||
    liveApproval.revoked !== false ||
    liveStatus.attempt?.status !== 'reserved'
  ) {
    return abortBeforeSend(
      'stopped-or-revoked',
      'Grant was stopped, revoked, or reservation state changed after reserve.',
      'stopped-or-revoked',
    );
  }

  if (check.connected === false) {
    return abortBeforeSend('disconnected', 'Host connection was lost before sending.', 'disconnected');
  }
  if (
    check.connected !== true ||
    check.stopped !== false ||
    check.revoked !== false ||
    !Number.isSafeInteger(check.now) ||
    !isPlainObject(check.prSnapshot)
  ) {
    return abortBeforeSend(
      'pre-send-check-failed',
      'Final pre-send check must explicitly confirm now, connected, stopped, revoked and fresh prSnapshot.',
      'pre-send-check-incomplete',
    );
  }
  if (check.now < current.now) {
    return abortBeforeSend('clock-invalid', 'Clock moved backwards after reservation.', 'clock-went-backwards');
  }
  if (check.now >= reservation.expires) {
    return abortBeforeSend('approval-expired', 'Approval or reservation deadline passed before sending.', 'approval-expired');
  }

  const prRecheck = validatePrSnapshot(check.prSnapshot, grant.scope);
  if (!prRecheck.ok) {
    return abortBeforeSend(prRecheck.code, prRecheck.blocked, prRecheck.code);
  }
  if (check.message !== undefined && check.message !== preparedRequest.body.body) {
    return abortBeforeSend('message-changed', 'Pre-send message no longer matches the approved message.', 'message-changed');
  }

  const freshCurrent = {
    ...structuredClone(current),
    now: check.now,
    connected: check.connected,
    stopped: check.stopped,
    revoked: check.revoked,
  };
  const repreview = previewCloudReview(grant, freshCurrent);
  if (repreview.blocked !== null || repreview.preview?.message !== preparedRequest.body.body) {
    return abortBeforeSend('preview-blocked', repreview.blocked ?? 'Re-verified preview no longer matches.', 'preview-blocked');
  }

  // Final #242 gate: start(ticket, freshRequest) returns the authoritative approved message.
  const freshSnapshot = toSafetySnapshot(freshCurrent, check.prSnapshot);
  let started;
  try {
    started = safety.start(ticket, { grant: structuredClone(grant), snapshot: freshSnapshot, message: preparedRequest.body.body });
  } catch {
    return abortBeforeSend('start-failed', 'Safety store threw during start; aborted with zero transport calls.', 'start-error');
  }
  if (!isPlainObject(started) || started.blocked !== null || !isPlainObject(started.send)) {
    const postSt = safety.status();
    const isStopped = postSt?.stopped === true;
    return abortBeforeSend(
      isStopped ? 'stopped-or-revoked' : 'start-denied',
      started?.blocked ?? 'Safety store refused start.',
      isStopped ? 'stopped-or-revoked' : 'start-denied',
    );
  }

  // Final authority is the message returned at start(). All required deadlines must be valid.
  if (
    started.send.message !== preparedRequest.body.body ||
    started.send.sender !== EXPECTED_SENDER ||
    started.send.reviewer !== EXPECTED_REVIEWER ||
    !positiveInt(grant.expires) ||
    !positiveInt(reservation.expires) ||
    !positiveInt(started.send.expires)
  ) {
    const fin = safeFinish(safety, ticket, { commentId: null });
    return abortBeforeSend(
      'start-mismatch',
      'Message or required deadline returned by safety.start() failed verification.',
      'start-mismatch',
      !fin.ok,
    );
  }

  const earliestDeadline = Math.min(grant.expires, reservation.expires, started.send.expires);

  // Check the actual clock immediately before transport (after safety.start()).
  if (typeof now !== 'function') {
    const fin = safeFinish(safety, ticket, { commentId: null });
    return abortBeforeSend('clock-invalid', 'Clock provider must be a function.', 'clock-invalid', !fin.ok);
  }
  let sendNow;
  try {
    sendNow = now();
  } catch {
    const fin = safeFinish(safety, ticket, { commentId: null });
    return abortBeforeSend('clock-invalid', 'Clock provider threw before transport.', 'clock-invalid', !fin.ok);
  }
  if (!Number.isSafeInteger(sendNow) || sendNow < check.now || sendNow < current.now) {
    const fin = safeFinish(safety, ticket, { commentId: null });
    return abortBeforeSend(
      'clock-invalid',
      'Fresh clock reading before transport was invalid or moved backwards.',
      'clock-went-backwards',
      !fin.ok,
    );
  }
  if (sendNow >= earliestDeadline) {
    const fin = safeFinish(safety, ticket, { commentId: null });
    return abortBeforeSend(
      'approval-expired',
      'Earliest approval or reservation deadline elapsed before transport.',
      'approval-expired',
      !fin.ok,
    );
  }

  const finalRequest = deepFreeze({
    method: 'POST',
    url: `https://api.github.com/repos/${binding.repo}/issues/${binding.number}/comments`,
    headers: {
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': EXPECTED_GITHUB_API_VERSION,
      Authorization: 'Bearer <GITHUB_TOKEN>',
    },
    body: { body: started.send.message },
    binding: { ...binding, expires: earliestDeadline },
  });

  let response;
  try {
    response = transport.postComment(structuredClone(finalRequest));
  } catch {
    const fin = safeFinish(safety, ticket, { commentId: null });
    return {
      ok: false,
      sent: false,
      delivery: 'uncertain',
      reviewerActivated: false,
      attemptSpent: true,
      retryAllowed: false,
      outcomeWriteFailed: !fin.ok,
      code: !fin.ok ? 'outcome-write-failed' : 'delivery-uncertain',
      abortReason: !fin.ok ? 'outcome-write-failed' : 'transport-error',
      blocked: 'Transport failed; comment delivery is uncertain. Reconcile manually and do not retry.',
      request: finalRequest,
      ticket,
      reservation,
      receipt: {
        delivery: 'uncertain',
        senderVerified: false,
        messageVerified: false,
        destinationVerified: false,
        timeVerified: false,
        outcomeWriteFailed: !fin.ok,
        commentId: null,
        possibleCommentId: null,
        ticket,
        idempotencyKey: binding.idempotencyKey,
        binding: finalRequest.binding,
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
    const fin = safeFinish(safety, ticket, { commentId: null });
    return {
      ok: false,
      sent: false,
      delivery: 'uncertain',
      reviewerActivated: false,
      attemptSpent: true,
      retryAllowed: false,
      outcomeWriteFailed: !fin.ok,
      code: !fin.ok ? 'outcome-write-failed' : 'delivery-uncertain',
      abortReason: !fin.ok ? 'outcome-write-failed' : 'ambiguous-response',
      blocked: 'GitHub response was ambiguous; treat attempt as spent and reconcile manually.',
      request: finalRequest,
      ticket,
      reservation,
      receipt: {
        delivery: 'uncertain',
        senderVerified: false,
        messageVerified: false,
        destinationVerified: false,
        timeVerified: false,
        outcomeWriteFailed: !fin.ok,
        commentId: null,
        possibleCommentId: positiveInt(response?.commentId) ? response.commentId : null,
        ticket,
        idempotencyKey: binding.idempotencyKey,
        binding: finalRequest.binding,
      },
    };
  }

  // Validate the response completely BEFORE giving finish() a comment ID.
  // Never backfill missing destination or revision proof from expected binding values.
  const urlParsed = response.url !== undefined ? parseCommentUrl(response.url) : null;
  const urlValidIfPresent = response.url === undefined || urlParsed !== null;
  const hasExplicitDest =
    (typeof response.repo === 'string' && positiveInt(response.prNumber)) || urlParsed !== null;
  const evidencedRepo = typeof response.repo === 'string' ? response.repo : urlParsed?.repo ?? null;
  const evidencedPr = positiveInt(response.prNumber) ? response.prNumber : urlParsed?.prNumber ?? null;
  const destContradiction =
    (response.repo !== undefined && response.repo !== binding.repo) ||
    (response.prNumber !== undefined && response.prNumber !== binding.number) ||
    (urlParsed !== null &&
      (urlParsed.repo !== binding.repo ||
        urlParsed.prNumber !== binding.number ||
        urlParsed.commentId !== response.commentId)) ||
    (response.repo !== undefined && urlParsed !== null && response.repo !== urlParsed.repo) ||
    (response.prNumber !== undefined && urlParsed !== null && response.prNumber !== urlParsed.prNumber);
  const destOk =
    urlValidIfPresent &&
    hasExplicitDest &&
    !destContradiction &&
    evidencedRepo === binding.repo &&
    evidencedPr === binding.number;

  const senderOk =
    response.author === EXPECTED_SENDER &&
    response.authorType === 'Bot' &&
    positiveInt(response.authorId) &&
    response.authorId === binding.senderActorId;
  const messageOk = typeof response.body === 'string' && response.body === finalRequest.body.body;
  // A GitHub PR issue comment need not supply its own head, but an explicit contradicting head fails.
  const headOk = response.head === undefined || response.head === binding.head;
  // Account explicitly for GitHub's 1-second ISO timestamp truncation relative to millisecond timestamps.
  const minCreatedAt = minReceiptTimestamp(response.createdAt, binding.setupAt, binding.approvedAt, sendNow);
  const timeOk = response.createdAt >= minCreatedAt && response.createdAt < earliestDeadline;

  const allValid = senderOk && destOk && messageOk && headOk && timeOk;

  if (!allValid) {
    // Finish WITHOUT a commentId so the safety store records 'uncertain', never 'posted'.
    const fin = safeFinish(safety, ticket, { commentId: null });
    const code = !senderOk || !messageOk ? 'sender-identity-mismatch' : 'invalid-receipt';
    return {
      ok: false,
      sent: true,
      delivery: 'uncertain',
      reviewerActivated: false,
      attemptSpent: true,
      retryAllowed: false,
      outcomeWriteFailed: !fin.ok,
      code,
      abortReason: code,
      blocked: 'Posted comment response failed identity, destination, revision, message, or timestamp validation. Recorded as uncertain; do not retry.',
      request: finalRequest,
      ticket,
      reservation,
      receipt: {
        delivery: 'uncertain',
        senderVerified: senderOk,
        messageVerified: messageOk,
        destinationVerified: destOk,
        headVerified: headOk,
        timeVerified: timeOk,
        outcomeWriteFailed: !fin.ok,
        commentId: null,
        possibleCommentId: response.commentId,
        url: typeof response.url === 'string' ? response.url : null,
        repo: evidencedRepo,
        prNumber: evidencedPr,
        head: typeof response.head === 'string' ? response.head : null,
        author: typeof response.author === 'string' ? response.author : null,
        authorType: typeof response.authorType === 'string' ? response.authorType : null,
        authorId: positiveInt(response.authorId) ? response.authorId : null,
        messageSha256: typeof response.body === 'string' ? sha256Hex(response.body) : null,
        createdAt: response.createdAt,
        ticket,
        idempotencyKey: binding.idempotencyKey,
        binding: finalRequest.binding,
      },
    };
  }

  const fin = safeFinish(safety, ticket, { commentId: response.commentId });
  const receipt = {
    delivery: 'comment-delivered',
    senderVerified: true,
    messageVerified: true,
    destinationVerified: true,
    headVerified: true,
    timeVerified: true,
    outcomeWriteFailed: !fin.ok,
    commentId: response.commentId,
    url: typeof response.url === 'string' ? response.url : null,
    repo: evidencedRepo,
    prNumber: evidencedPr,
    head: typeof response.head === 'string' ? response.head : null,
    author: response.author,
    authorType: response.authorType,
    authorId: response.authorId,
    messageSha256: sha256Hex(response.body),
    createdAt: response.createdAt,
    ticket,
    idempotencyKey: binding.idempotencyKey,
    binding: finalRequest.binding,
  };

  if (!fin.ok) {
    return {
      ok: false,
      sent: true,
      delivery: 'comment-delivered',
      reviewerActivated: false,
      attemptSpent: true,
      retryAllowed: false,
      outcomeWriteFailed: true,
      code: 'outcome-write-failed',
      abortReason: 'outcome-write-failed',
      blocked: 'Comment was delivered, but writing the final outcome to safety storage failed. Reconcile manually.',
      request: finalRequest,
      ticket,
      reservation,
      receipt,
    };
  }

  // Delivering a GitHub comment proves only comment receipt, never reviewer activation.
  return {
    ok: true,
    sent: true,
    delivery: 'comment-delivered',
    reviewerActivated: false,
    attemptSpent: true,
    retryAllowed: false,
    outcomeWriteFailed: false,
    code: 'comment-delivered',
    abortReason: null,
    blocked: null,
    request: finalRequest,
    ticket,
    reservation,
    receipt,
  };
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function validEvidenceRef(ref, binding) {
  if (typeof ref !== 'string' || findSecretInValue(ref)) return false;
  const pattern = new RegExp(
    `^https://github\\.com/${escapeRegex(binding.repo)}/pull/${binding.number}#(?:discussion_r|pullrequestreview-|issuecomment-)[1-9][0-9]*$`,
  );
  return pattern.test(ref);
}

function validFinding(finding, binding) {
  return (
    isPlainObject(finding) &&
    typeof finding.id === 'string' &&
    finding.id.length > 0 &&
    !findSecretInValue(finding) &&
    typeof finding.path === 'string' &&
    binding.files.includes(finding.path) &&
    typeof finding.summary === 'string' &&
    finding.summary.trim().length > 0 &&
    validEvidenceRef(finding.evidenceRef, binding)
  );
}

function validBinding(b) {
  return (
    isPlainObject(b) &&
    validId(b.grantId) &&
    validId(b.setupId) &&
    Number.isSafeInteger(b.setupAt) &&
    b.setupAt >= 0 &&
    Number.isSafeInteger(b.approvedAt) &&
    b.approvedAt >= b.setupAt &&
    b.repo === TARGET_REPO &&
    positiveInt(b.number) &&
    !RESERVED_PRS.has(b.number) &&
    validSha(b.base) &&
    validSha(b.head) &&
    b.base !== b.head &&
    Array.isArray(b.files) &&
    b.files.length > 0 &&
    b.sender === EXPECTED_SENDER &&
    b.reviewer === EXPECTED_REVIEWER &&
    positiveInt(b.senderActorId) &&
    positiveInt(b.reviewerActorId) &&
    b.senderActorId !== b.reviewerActorId &&
    Number.isSafeInteger(b.expires) &&
    b.expires > b.approvedAt &&
    typeof b.messageSha256 === 'string' &&
    /^[0-9a-f]{64}$/.test(b.messageSha256)
  );
}

/**
 * Deterministically classifies simulated post-send GitHub events against the
 * bound receipt and fresh #242 store status(). Enforces per-grant revocation,
 * posted attempt/comment alignment, required numeric identity pins, non-conflicting
 * request links, bounded windows, and latest-edit status semantics without
 * claiming an earlier delivery can be recalled.
 */
export function evaluateProbeOutcome({
  receipt,
  events = [],
  now,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  safetyStatus = null,
} = {}) {
  const commentDelivered =
    receipt?.delivery === 'comment-delivered' &&
    positiveInt(receipt?.commentId) &&
    Number.isSafeInteger(receipt?.createdAt);

  const deliveryEvidence = {
    commentDelivered,
    commentId: positiveInt(receipt?.commentId) ? receipt.commentId : null,
    possibleCommentId: positiveInt(receipt?.possibleCommentId) ? receipt.possibleCommentId : null,
    url: typeof receipt?.url === 'string' ? receipt.url : null,
    author: typeof receipt?.author === 'string' ? receipt.author : null,
    authorId: positiveInt(receipt?.authorId) ? receipt.authorId : null,
    createdAt: Number.isSafeInteger(receipt?.createdAt) ? receipt.createdAt : null,
    senderVerified: receipt?.senderVerified === true,
    messageVerified: receipt?.messageVerified === true,
    destinationVerified: receipt?.destinationVerified === true,
    timeVerified: receipt?.timeVerified === true,
  };

  const base = {
    commentDelivered,
    deliveryEvidence,
    canRecallDelivery: false,
    identityProof: 'caller-supplied-unverified',
    acknowledged: false,
    reviewerActivated: false,
    issueSpecificProof: false,
    botUnsupportedProven: false,
    verifiedCount: 0,
    findingsCount: 0,
    findings: [],
    refusalReason: null,
    accountSetupReason: null,
    quotaReason: null,
    accessErrorReason: null,
    otherActorResponses: [],
    ignoredCount: 0,
    retryAllowed: false,
  };

  // Honor fresh #242 store status() first: missing/damaged/incomplete/stopped/revoked/unreconciled halt immediately.
  if (!isPlainObject(safetyStatus) || (Object.hasOwn(safetyStatus, 'blocked') && safetyStatus.blocked !== null)) {
    return {
      ...base,
      status: 'safety-status-unavailable',
      nextAction: 'reconcile-safety-store-status-do-not-trust-result',
    };
  }
  if (safetyStatus.stopped === true || safetyStatus.revoked === true) {
    return { ...base, status: 'revoked-or-stopped', nextAction: 'halt-and-preserve-audit-trail' };
  }
  if (
    !Object.hasOwn(safetyStatus, 'blocked') ||
    safetyStatus.blocked !== null ||
    safetyStatus.stopped !== false ||
    (Object.hasOwn(safetyStatus, 'revoked') && safetyStatus.revoked !== false)
  ) {
    return {
      ...base,
      status: 'safety-status-unavailable',
      nextAction: 'reconcile-safety-store-status-do-not-trust-result',
    };
  }

  if (!commentDelivered) {
    return {
      ...base,
      commentDelivered: false,
      deliveryEvidence: { ...deliveryEvidence, commentDelivered: false },
      status: 'delivery-uncertain',
      nextAction: 'reconcile-github-manually-do-not-retry',
    };
  }

  if (!validBinding(receipt?.binding)) {
    return {
      ...base,
      status: 'invalid-receipt',
      nextAction: 'reconcile-receipt-mismatch-do-not-trust-result',
    };
  }

  const { binding } = receipt;

  // Check matching per-grant approval and attempt alignment in #242 store status().
  // Require exactly one case-insensitive match so duplicate/contradictory rows halt identically in both orders.
  if (
    !Array.isArray(safetyStatus.approvals) ||
    safetyStatus.approvals.some((a) => !isPlainObject(a) || typeof a.grantId !== 'string')
  ) {
    return {
      ...base,
      status: 'safety-status-mismatch',
      nextAction: 'reconcile-safety-store-status-do-not-trust-result',
    };
  }
  const matchingApprovals = safetyStatus.approvals.filter(
    (a) => a.grantId.toLowerCase() === binding.grantId.toLowerCase(),
  );
  if (matchingApprovals.length !== 1) {
    return {
      ...base,
      status: 'safety-status-mismatch',
      nextAction: 'reconcile-safety-store-status-do-not-trust-result',
    };
  }
  const matchingApproval = matchingApprovals[0];
  if (matchingApproval.revoked === true) {
    return {
      ...base,
      status: 'revoked-or-stopped',
      nextAction: 'halt-and-preserve-audit-trail',
    };
  }
  if (matchingApproval.revoked !== false || !positiveInt(matchingApproval.expires)) {
    return {
      ...base,
      status: 'safety-status-mismatch',
      nextAction: 'reconcile-safety-store-status-do-not-trust-result',
    };
  }

  const storeAttempt = safetyStatus.attempt;
  if (
    receipt.outcomeWriteFailed === true ||
    storeAttempt?.status === 'started' ||
    storeAttempt?.status === 'uncertain'
  ) {
    return {
      ...base,
      status: 'reconciliation-required',
      nextAction: 'reconcile-safety-store-and-github-manually-do-not-retry',
    };
  }
  if (
    !isPlainObject(storeAttempt) ||
    typeof storeAttempt.grantId !== 'string' ||
    storeAttempt.grantId.toLowerCase() !== binding.grantId.toLowerCase() ||
    storeAttempt.status !== 'posted' ||
    !positiveInt(storeAttempt.commentId) ||
    storeAttempt.commentId !== receipt.commentId
  ) {
    return {
      ...base,
      status: 'safety-status-mismatch',
      nextAction: 'reconcile-safety-store-status-do-not-trust-result',
    };
  }

  const senderMismatch =
    receipt.senderVerified !== true ||
    receipt.messageVerified !== true ||
    receipt.author !== binding.sender ||
    receipt.authorType !== 'Bot' ||
    receipt.authorId !== binding.senderActorId;
  if (senderMismatch) {
    return {
      ...base,
      status: 'sender-identity-mismatch',
      nextAction: 'investigate-sender-mismatch-do-not-trust-result',
    };
  }

  const effectiveExpires = Math.min(binding.expires, matchingApproval.expires);
  const receiptUrlParsed = receipt.url !== null && receipt.url !== undefined ? parseCommentUrl(receipt.url) : null;
  const receiptUrlBad =
    receipt.url !== null &&
    receipt.url !== undefined &&
    (receiptUrlParsed === null ||
      receiptUrlParsed.repo !== binding.repo ||
      receiptUrlParsed.prNumber !== binding.number ||
      receiptUrlParsed.commentId !== receipt.commentId);

  const minEvaluatedCreatedAt = minReceiptTimestamp(receipt.createdAt, binding.setupAt, binding.approvedAt);
  const receiptConflict =
    receipt.destinationVerified === false ||
    receipt.timeVerified === false ||
    receipt.headVerified === false ||
    receipt.repo !== binding.repo ||
    receipt.prNumber !== binding.number ||
    receiptUrlBad ||
    (receipt.head !== null && receipt.head !== undefined && receipt.head !== binding.head) ||
    receipt.messageSha256 !== binding.messageSha256 ||
    receipt.createdAt < minEvaluatedCreatedAt ||
    receipt.createdAt >= effectiveExpires;
  if (receiptConflict) {
    return {
      ...base,
      status: 'invalid-receipt',
      nextAction: 'reconcile-receipt-mismatch-do-not-trust-result',
    };
  }

  if (!Number.isSafeInteger(now) || now < receipt.createdAt || !positiveInt(timeoutMs)) {
    return {
      ...base,
      status: 'inconclusive-unlinked',
      nextAction: 'check-clock-and-observation-window',
    };
  }

  const windowEnd = Math.min(receipt.createdAt + timeoutMs, effectiveExpires);
  const effectiveTime = (e) =>
    Number.isSafeInteger(e.updatedAt) ? e.updatedAt : Number.isSafeInteger(e.createdAt) ? e.createdAt : -1;

  // Step 1: Filter irrelevant events BEFORE deduplication so an unrelated event
  // sharing an ID can never shadow a relevant event regardless of input order.
  let ignoredCount = 0;
  const relevant = [];
  for (const event of Array.isArray(events) ? events : []) {
    if (!isPlainObject(event)) {
      ignoredCount += 1;
      continue;
    }
    const eff = effectiveTime(event);
    if (
      event.repo !== binding.repo ||
      event.prNumber !== binding.number ||
      !Number.isSafeInteger(event.createdAt) ||
      event.createdAt < receipt.createdAt ||
      (Number.isSafeInteger(event.updatedAt) && event.updatedAt < event.createdAt) ||
      eff > now ||
      event.kind === 'check_run' ||
      event.kind === 'check_suite' ||
      event.kind === 'status' ||
      (event.actor === binding.sender && event.commentId === receipt.commentId)
    ) {
      ignoredCount += 1;
      continue;
    }
    relevant.push(event);
  }

  // Step 2: Sort deterministically and deduplicate by (kind, id, versionKey),
  // rejecting conflicting payloads with the same key in both input orders.
  const versionOf = (e) =>
    e.version !== undefined ? String(e.version) : Number.isSafeInteger(e.updatedAt) ? String(e.updatedAt) : '';

  relevant.sort((a, b) => {
    const ka = String(a.kind ?? '');
    const kb = String(b.kind ?? '');
    if (ka !== kb) return ka.localeCompare(kb);
    const ea = effectiveTime(a);
    const eb = effectiveTime(b);
    if (ea !== eb) return ea - eb;
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    const ia = String(a.id ?? '');
    const ib = String(b.id ?? '');
    if (ia !== ib) return ia.localeCompare(ib);
    const verCmp = compareVersions(versionOf(a), versionOf(b));
    if (verCmp !== 0) return verCmp;
    return JSON.stringify(a, sortedReplacer).localeCompare(JSON.stringify(b, sortedReplacer));
  });

  const seenByKey = new Map();
  let conflictDetected = false;
  const deduped = [];
  for (const event of relevant) {
    const rawId = event.id !== undefined ? String(event.id) : null;
    if (rawId !== null) {
      const key = `${String(event.kind ?? '')}:${rawId}@${versionOf(event)}`;
      if (seenByKey.has(key)) {
        if (same(seenByKey.get(key), event)) {
          ignoredCount += 1;
        } else {
          conflictDetected = true;
        }
        continue;
      }
      seenByKey.set(key, event);
    }
    deduped.push(event);
  }

  let acknowledged = false;
  let sawPrThumbsUp = false;
  let unlinkedReviewerActivity = false;
  let prHeadChanged = false;
  let refusalReason = null;
  let accountSetupReason = null;
  let quotaReason = null;
  let accessErrorReason = null;
  let genericReply = false;
  const findings = [];
  const seenFindingRefs = new Set();
  const otherActorResponses = [];
  // Track latest valid edit per linked status comment ID (order-independent via effectiveTime).
  const latestStatusById = new Map();
  let anonStatusSeq = 0;

  const recordStatusComment = (event, eff, body) => {
    acknowledged = true;
    const statusKey = event.id !== undefined ? String(event.id) : `anon-${++anonStatusSeq}`;
    const state = classifyStatusComment(event, body);
    const ver = versionOf(event);
    const prev = latestStatusById.get(statusKey);
    if (!prev || eff > prev.eff || (eff === prev.eff && compareVersions(ver, prev.ver) > 0)) {
      latestStatusById.set(statusKey, { eff, ver, state, commitId: event.commitId });
    }
  };

  for (const event of deduped) {
    if (event.kind === 'pr_head_changed' || event.kind === 'synchronize') {
      if (event.commitId !== binding.head) prHeadChanged = true;
      else ignoredCount += 1;
      continue;
    }

    const eff = effectiveTime(event);
    if (eff >= windowEnd) {
      ignoredCount += 1;
      continue;
    }

    const isReviewerName = event.actor === binding.reviewer && event.actorType === 'Bot';
    if (!isReviewerName || (event.actorId !== undefined && event.actorId !== binding.reviewerActorId)) {
      if (event.kind === 'comment' || event.kind === 'review') {
        otherActorResponses.push({
          id: event.id !== undefined ? String(event.id) : null,
          actor: event.actor ?? 'unknown',
          kind: event.kind,
        });
      }
      ignoredCount += 1;
      continue;
    }

    // Numeric reviewer actorId is strictly required for these synthetic approvals.
    if (event.actorId !== binding.reviewerActorId) {
      unlinkedReviewerActivity = true;
      continue;
    }

    if (event.kind === 'reaction') {
      if (event.content === 'eyes' && event.commentId === receipt.commentId) {
        acknowledged = true;
      } else if (THUMBS_UP_CONTENTS.has(event.content)) {
        // A PR thumbs-up alone cannot establish cause; it only corroborates a linked completion.
        sawPrThumbsUp = true;
      } else {
        ignoredCount += 1;
      }
      continue;
    }

    if (event.kind !== 'comment' && event.kind !== 'review') {
      ignoredCount += 1;
      continue;
    }

    // Check ALL supplied request-link fields; reject conflicting references.
    const suppliedLinks = ['requestCommentId', 'inReplyToId', 'triggerCommentId']
      .filter((k) => event[k] !== undefined)
      .map((k) => event[k]);
    if (suppliedLinks.length === 0) {
      unlinkedReviewerActivity = true;
      continue;
    }
    if (suppliedLinks.some((v) => !positiveInt(v)) || new Set(suppliedLinks).size > 1) {
      conflictDetected = true;
      continue;
    }
    const linkedId = suppliedLinks[0];
    if (linkedId !== receipt.commentId) {
      ignoredCount += 1;
      continue;
    }

    const body = typeof event.body === 'string' ? event.body : '';
    if (event.kind === 'comment' && (event.statusOnly === true || typeof event.reviewStatus === 'string')) {
      recordStatusComment(event, eff, body);
      continue;
    }

    if (event.commitId !== undefined && event.commitId !== binding.head) {
      ignoredCount += 1;
      continue;
    }

    // Extract valid pinned-head findings FIRST so review prose never drops genuine findings.
    const validEventFindings =
      event.commitId === binding.head && Array.isArray(event.findings)
        ? event.findings.filter((f) => validFinding(f, binding))
        : [];

    if (validEventFindings.length > 0) {
      for (const f of validEventFindings) {
        if (!seenFindingRefs.has(f.evidenceRef)) {
          seenFindingRefs.add(f.evidenceRef);
          findings.push({ id: f.id, path: f.path, line: f.line ?? null, summary: f.summary, evidenceRef: f.evidenceRef });
        }
      }
      continue;
    }

    if (event.classification === 'quota-blocked' || QUOTA_PATTERN.test(body)) {
      quotaReason = quotaReason ?? (body.trim() || 'Codex code review usage limit reached.');
      continue;
    }
    if (event.classification === 'access-error' || ACCESS_ERROR_PATTERN.test(body)) {
      accessErrorReason = accessErrorReason ?? (body.trim() || 'Codex reported a repository access error.');
      continue;
    }
    if (event.classification === 'refusal' || BOT_REFUSAL_PATTERN.test(body)) {
      refusalReason = refusalReason ?? (body.trim() || 'Codex refused the bot request.');
      continue;
    }
    if (event.classification === 'account-setup-required' || ACCOUNT_SETUP_PATTERN.test(body)) {
      accountSetupReason = accountSetupReason ?? (body.trim() || 'Codex requested account setup or GitHub connection.');
      continue;
    }
    if (
      event.kind === 'comment' &&
      (/codex review summary/i.test(body) ||
        STATUS_NEGATED_RUNNING_PATTERN.test(body) ||
        STATUS_FAILED_PATTERN.test(body))
    ) {
      recordStatusComment(event, eff, body);
      continue;
    }
    if (body.trim().length > 0) {
      genericReply = true;
    } else {
      ignoredCount += 1;
    }
  }

  const latestStatuses = [...latestStatusById.values()];
  const statusFailedOrCancelled = latestStatuses.some((s) => s.state === 'failed');
  const linkedCleanCompletion =
    !statusFailedOrCancelled && latestStatuses.some((s) => s.state === 'completed' && s.commitId === binding.head);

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
      reviewerActivated: findings.length > 0 || genericReply || linkedCleanCompletion,
      issueSpecificProof: false,
      nextAction: 'stop-and-request-fresh-approval-for-new-head',
    };
  }
  if (conflictDetected || (findings.length > 0 && refusalReason !== null)) {
    return {
      ...common,
      status: 'conflicting-events',
      nextAction: 'reconcile-conflicting-events-do-not-trust-result',
    };
  }
  if (findings.length > 0) {
    return {
      ...common,
      status: 'accepted-with-findings',
      reviewerActivated: true,
      issueSpecificProof: true,
      verifiedCount: 0,
      findingsCount: findings.length,
      findings,
      nextAction: 'review-findings-before-repair-approval',
    };
  }
  if (refusalReason !== null) {
    return {
      ...common,
      status: 'explicitly-refused',
      botUnsupportedProven: true,
      refusalReason,
      nextAction: 'switch-to-supported-fallback',
    };
  }
  if (quotaReason !== null) {
    return {
      ...common,
      status: 'quota-blocked',
      quotaReason,
      nextAction: 'check-subscription-quota-do-not-conclude-bot-unsupported',
    };
  }
  if (accountSetupReason !== null) {
    return {
      ...common,
      status: 'account-setup-required',
      accountSetupReason,
      nextAction: 'check-account-link-and-setup-do-not-conclude-bot-unsupported',
    };
  }
  if (accessErrorReason !== null) {
    return {
      ...common,
      status: 'access-error',
      accessErrorReason,
      nextAction: 'check-connector-repo-permissions-do-not-conclude-bot-unsupported',
    };
  }
  if (statusFailedOrCancelled) {
    return {
      ...common,
      status: 'review-failed-or-cancelled',
      nextAction: 'inspect-codex-run-failure-do-not-retry',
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
  if (linkedCleanCompletion) {
    return {
      ...common,
      status: 'accepted-without-findings',
      reviewerActivated: true,
      issueSpecificProof: false,
      verifiedCount: 0,
      nextAction: 'assisted-fallback-or-fresh-independent-check',
    };
  }

  if (now < windowEnd) {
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
      nextAction: 'inconclusive-stalled-check-codex-run-do-not-retry',
    };
  }
  if (unlinkedReviewerActivity || sawPrThumbsUp) {
    return {
      ...common,
      status: 'inconclusive-unlinked',
      nextAction: 'reconcile-unlinked-reviewer-activity-manually',
    };
  }
  if (otherActorResponses.length > 0) {
    return {
      ...common,
      status: 'other-actor-only',
      nextAction: 'inconclusive-other-actor-only-do-not-retry',
    };
  }
  // Silence alone does not prove that the bot is unsupported (e.g. webhook drop, connector setup).
  return {
    ...common,
    status: 'no-response-timeout',
    botUnsupportedProven: false,
    nextAction: 'inconclusive-silence-check-webhooks-and-connector-do-not-retry',
  };
}
