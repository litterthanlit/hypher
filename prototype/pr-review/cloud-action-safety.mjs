import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync,
  readdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import { previewCloudReview } from './cloud-review-preview.mjs';

// Offline prototype. One directory holds one setup approval and at most one
// outbound request. It never contacts GitHub, and it trusts its caller to
// report the PR, the identities and native triggers truthfully.
//
// Every fact is a numbered file that is written once and never edited. Making
// file N+1 is a single step that only one process can win, so each decision is
// made against the full history before it, and a crash leaves no lock behind.

const kinds = ['setups', 'reviews', 'repairWakes', 'reports'];
// The caller may not vouch for the facts this record exists to remember.
const owned = ['now', 'stopped', 'revoked', 'attempt', 'dispatch', 'usage'];
const damaged = 'The safety record is missing, damaged or unreadable. Send nothing and stop the run on GitHub.';
const unsaved = 'The safety record could not be saved. Send nothing and stop the run on GitHub.';

class Refusal extends Error {}
function refuse(reason) {
  throw new Refusal(reason);
}
function guarded(action) {
  try {
    return { blocked: null, ...action() };
  } catch (error) {
    return { blocked: error instanceof Refusal ? error.message : unsaved };
  }
}

const id = value => typeof value === 'string' && /^[a-zA-Z0-9][\w.-]{0,79}$/.test(value);
const sha = text => createHash('sha256').update(text).digest('hex');
const sorted = (_, value) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
  : value;

// The whole life of a trial. An entry that breaks a rule here is refused when
// written and marks the record as damaged when read back.
const rules = {
  setup(state, { setupId, at }) {
    if (state.setup || !id(setupId)) refuse('Start this record with one setup approval.');
    state.setup = { id: setupId, at };
  },
  approved(state, { grantId, digest, request }) {
    const key = grantId.toLowerCase();
    if (state.approvals.has(key)) refuse('This approval is already recorded.');
    if (state.stopped || state.revoked.has(key)) refuse('This approval can no longer be used.');
    state.approvals.set(key, { grantId, digest, request });
  },
  reserved(state, { grantId, digest, ticket }) {
    if (state.attempt) refuse('This request was already attempted. Do not retry.');
    usable(state, grantId, digest);
    state.attempt = { grantId, digest, ticket, status: 'reserved' };
  },
  started(state, { grantId, digest, ticket }) {
    if (state.attempt?.ticket !== ticket || state.attempt.status !== 'reserved') refuse('This send was not reserved here, or has already started. Do not retry.');
    if (state.attempt.digest !== digest) refuse('This send was reserved for a different approval.');
    usable(state, grantId, digest);
    state.attempt.status = 'started';
  },
  finished(state, { ticket, commentId }) {
    if (state.attempt?.ticket !== ticket || state.attempt.status !== 'started') refuse('This send was not started here, or already has a result.');
    if (commentId === null) state.attempt.status = 'uncertain';
    else Object.assign(state.attempt, { status: 'posted', commentId });
  },
  native: (state, { event }) => { state.events.add(event); },
  revoked: (state, { grantId }) => { state.revoked.add(grantId.toLowerCase()); },
  stopped: state => { state.stopped = true; },
};

function usable(state, grantId, digest) {
  const key = grantId.toLowerCase();
  if (state.approvals.get(key)?.digest !== digest) refuse('This is not exactly what was approved. Ask for a new approval.');
  if (state.stopped || state.revoked.has(key)) refuse('This approval can no longer be used.');
}

function apply(state, entry) {
  if (!Object.hasOwn(rules, entry.type) || !Number.isSafeInteger(entry.at) || entry.at < state.at ||
      (entry.type !== 'setup' && !state.setup)) refuse(damaged);
  rules[entry.type](state, entry);
  state.at = entry.at;
}

const fresh = () => ({
  count: 0, hash: '', at: 0, setup: null, approvals: new Map(), revoked: new Set(), events: new Set(),
  attempt: null, stopped: false,
});
const name = (number, kind) => `${String(number).padStart(6, '0')}.${kind}`;

function read(root, number) {
  let fd;
  try {
    fd = openSync(join(root, name(number, 'json')), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    if (!fstatSync(fd).isFile()) refuse(damaged);
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

function load(root) {
  try {
    const stat = lstatSync(root);
    if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0) refuse(damaged);
    const state = fresh();
    for (;;) {
      for (let text; (text = read(root, state.count + 1)) !== null; state.count++) {
        const [hash, body, ...rest] = text.split('\n');
        if (rest.length || hash !== sha(`${state.hash}\n${body}`)) refuse(damaged);
        apply(state, JSON.parse(body));
        state.hash = hash;
      }
      // Every entry but the newest must also have its seal, a second name for
      // the same file. Losing either name shows that history is missing.
      const names = readdirSync(root).filter(file => !file.startsWith('.'));
      const numbers = names.map(file => Number(/^(\d{6})\.(?:json|seal)$/.exec(file)?.[1] ?? Infinity));
      if (numbers.every(number => number <= state.count)) {
        for (let number = 1; number < state.count; number++)
          if (!names.includes(name(number, 'seal'))) refuse(damaged);
        if (!state.setup) refuse(damaged);
        return state;
      }
      // Another process may have added entries while this one was reading.
      if (read(root, state.count + 1) === null) refuse(damaged);
    }
  } catch {
    refuse(damaged);
  }
}

// Returns false if the name is taken.
function link(root, from, to) {
  try {
    linkSync(from, join(root, to));
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}

const seal = (root, number) => link(root, join(root, name(number, 'json')), name(number, 'seal'));

// Makes the newest entry permanent, even if the process that wrote it died.
function settle(root, number) {
  seal(root, number);
  const directory = openSync(root, constants.O_RDONLY);
  try {
    fsyncSync(directory);
  } finally {
    closeSync(directory);
  }
}

// Returns false if another process recorded entry N+1 first.
function append(root, { count, hash }, entry) {
  const body = JSON.stringify(entry);
  const draft = join(root, `.${randomBytes(16).toString('hex')}`);
  const fd = openSync(draft, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    writeFileSync(fd, `${sha(`${hash}\n${body}`)}\n${body}`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    if (count) seal(root, count);
    if (!link(root, draft, name(count + 1, 'json'))) return false;
    settle(root, count + 1);
    return true;
  } finally {
    unlinkSync(draft);
  }
}

// Decides again from the full history whenever another process got in first.
// `decide` returns the next entry, or null when the fact is already recorded.
function commit(root, decide) {
  for (;;) {
    const state = load(root);
    const now = Date.now();
    const entry = decide(state, now);
    if (!entry) {
      settle(root, state.count);
      return state;
    }
    // Stop, revoke and receipts must be recorded even if the clock went back.
    const dated = { ...entry, at: Math.max(now, state.at) };
    apply(state, dated);
    if (append(root, state, dated)) return state;
  }
}

function usageOf(state, ownAttempt) {
  const usage = { setups: 1, reviews: state.attempt && !ownAttempt ? 1 : 0, repairWakes: 0, reports: 0 };
  // An unknown kind becomes an extra count, which the preview refuses.
  for (const event of state.events) {
    const kind = event.split(':')[0];
    usage[kind] = (usage[kind] ?? 0) + 1;
  }
  return usage;
}

// Works on a copy, so nothing the caller holds can change between checks.
function exact(request) {
  let copy;
  try {
    copy = JSON.parse(JSON.stringify(request));
  } catch { /* Refused below. */ }
  if (!copy || !same(copy, request) || !same(Object.keys(copy).sort(), ['grant', 'message', 'snapshot']) ||
      !copy.grant || !copy.snapshot || typeof copy.message !== 'string')
    refuse('Provide the approval, the current PR snapshot and the exact message.');
  return copy;
}

function check(state, now, { grant, snapshot, message }, ownAttempt = false) {
  if (owned.some(key => Object.hasOwn(snapshot, key)))
    refuse('The caller cannot supply time, stop, attempt or usage state.');
  if (now < state.at) refuse('The clock went backwards, so expiry cannot be checked.');
  if (grant.setupId !== state.setup.id || grant.setupAt !== state.setup.at)
    refuse('This approval belongs to a different setup.');
  const taken = state.attempt && !ownAttempt;
  const { blocked, preview } = previewCloudReview(grant, {
    ...snapshot, now, stopped: state.stopped,
    revoked: state.revoked.has(String(grant.id).toLowerCase()),
    attempt: taken ? 2 : 1, dispatch: taken ? state.attempt.status : 'unused',
    usage: usageOf(state, ownAttempt),
  });
  if (blocked) refuse(blocked);
  if (preview.message !== message) refuse('The message is not the exact one that would be sent.');
  return { grantId: grant.id, digest: sha(JSON.stringify({ grant, preview }, sorted)), request: preview };
}

// What a person can rely on after Stop, revoke or a receipt.
function account(attempt) {
  const status = attempt?.status ?? 'none';
  if (status === 'none' || status === 'reserved')
    return { delivery: 'none', say: 'The request was not sent and can no longer start.' };
  if (status === 'posted')
    return { delivery: 'posted', say: `GitHub accepted the request as comment ${attempt.commentId}. Hypher cannot recall it or a review it started. This is not proof of a review or a test.` };
  return { delivery: 'unknown', say: 'The request may have been sent. Hypher cannot recall it and will not send it again. Check the PR and stop the reviewer there. This is not proof of a review or a test.' };
}

// Part of recording the setup approval. Never call this from a sender, and
// never to recover a missing record. A new record is a new permission.
export function createActionSafety(root, setupId) {
  return guarded(() => {
    if (typeof root !== 'string' || !root || !id(setupId)) refuse('Provide a new directory and the setup approval ID.');
    root = resolve(root);
    try {
      mkdirSync(root, { mode: 0o700 });
    } catch (error) {
      if (error.code === 'EEXIST') refuse('A safety record already exists here. Do not start over.');
      throw error;
    }
    const state = fresh();
    const entry = { type: 'setup', setupId, at: Date.now() };
    apply(state, entry);
    if (!append(root, state, entry)) refuse(damaged);
    return { setupAt: state.setup.at };
  });
}

// Every call rereads the directory. Nothing is remembered in this process.
export function openActionSafety(root) {
  root = resolve(root);
  return {
    // Record the founder's approval of exactly this request.
    approve: request => guarded(() => {
      const wanted = exact(request);
      commit(root, (state, now) => ({ type: 'approved', ...check(state, now, wanted) }));
      return {};
    }),
    // Spend the only attempt. The ticket lets this caller, and no other, start it.
    reserve: request => guarded(() => {
      const wanted = exact(request);
      const ticket = randomBytes(16).toString('hex');
      commit(root, (state, now) => {
        const { grantId, digest } = check(state, now, wanted);
        return { type: 'reserved', grantId, digest, ticket: sha(ticket) };
      });
      return { ticket };
    }),
    // The last check here. Call with a new snapshot. If `send` comes back, the
    // sender must compare the clock with `send.expires` again immediately
    // before transport, then send at most once. This record cannot see a pause
    // after it returns, and nothing can recall a request already dispatched.
    start: (ticket, request) => guarded(() => {
      const wanted = exact(request);
      const state = commit(root, (current, now) => {
        const { grantId, digest } = check(current, now, wanted, true);
        return { type: 'started', grantId, digest, ticket: sha(String(ticket)) };
      });
      const send = state.approvals.get(state.attempt.grantId.toLowerCase()).request;
      // Saving takes time. The start stays recorded, so the attempt is spent.
      const saved = Date.now();
      if (saved < state.at) refuse('The clock went backwards while the start was saved. Send nothing. The attempt is spent. Do not retry.');
      if (saved >= send.expires) refuse('The approval window closed while the start was saved. Send nothing. The attempt is spent. Do not retry.');
      return { send };
    }),
    // Pass a comment ID only after validating the receipt: GitHub confirmed the
    // comment, on this PR, from this sender, with this exact message. This
    // record cannot check any of that. For a timeout, an error or an ambiguous
    // answer pass no ID. The delivery stays unknown and the attempt stays spent.
    finish: (ticket, receipt) => guarded(() => {
      const comment = receipt?.commentId;
      const commentId = Number.isSafeInteger(comment) && comment > 0 ? comment : null;
      return account(commit(root, () => ({ type: 'finished', ticket: sha(String(ticket)), commentId })).attempt);
    }),
    stop: () => guarded(() =>
      account(commit(root, state => (state.stopped ? null : { type: 'stopped' })).attempt)),
    // Accepts an approval that has not arrived yet, so a late one is refused.
    // Everything depends on the setup approval, so revoking that is Stop.
    revoke: grantId => guarded(() => {
      if (!id(grantId)) refuse('Provide the approval ID, or use Stop.');
      const key = grantId.toLowerCase();
      const isSetup = state => state.setup.id.toLowerCase() === key;
      const state = commit(root, current => {
        if (isSetup(current)) return current.stopped ? null : { type: 'stopped' };
        return current.revoked.has(key) ? null : { type: 'revoked', grantId };
      });
      const known = isSetup(state) || state.approvals.has(key);
      const affected = isSetup(state) || state.attempt?.grantId.toLowerCase() === key;
      const result = account(affected ? state.attempt : null);
      return { ...result, known, say: known ? result.say : 'No approval with this ID is recorded. It will be refused if it arrives later.' };
    }),
    // Count work that started without Hypher, such as an automatic review.
    // Do not report the approved setup or the review that Hypher's own request
    // asked for. This record already counts both.
    recordNative: (kind, eventId) => guarded(() => {
      const event = kinds.includes(kind) && id(eventId) ? `${kind}:${eventId}` : 'unidentified';
      return { usage: usageOf(commit(root, state => (state.events.has(event) ? null : { type: 'native', event }))) };
    }),
    status: () => guarded(() => {
      const state = load(root);
      const { ticket, digest, ...attempt } = state.attempt ?? {};
      return {
        stopped: state.stopped,
        approvals: [...state.approvals].map(([key, { grantId, request }]) =>
          ({ grantId, revoked: state.revoked.has(key), expires: request.expires })),
        attempt: state.attempt && attempt,
        usage: usageOf(state),
      };
    }),
  };
}
