import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { assignment, checkScope, freshness, proseFor } from './review.mjs';
import { resolveIssues } from './resolution.mjs';
import { eligibleHead } from './revision.mjs';
import { ReviewScopeError, scopeLabel } from './pages.mjs';
import { finalStatus } from './store.mjs';

export function checkHistory(record, cwd, { thread, turns }) {
  assert.equal(thread.id, record.reviewer.thread);
  assert.equal(thread.model, record.watch.model);
  assert.equal(thread.modelProvider, 'openai');
  assert.equal(thread.cwd, cwd);
  assert.equal(thread.ephemeral, false);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].id, record.turn);
  assert.equal(turns[0].status, 'completed');
}

export function sessionState(record, cwd, { thread, turns }) {
  try {
    checkHistory(record, cwd, { thread, turns: turns.slice(0, 1) });
    if (turns.length === 1) return record.secondTurn ? 'unknown' : 'original confirmed';
    if (turns.length === 2 && turns[1].id === record.secondTurn && turns[1].status === 'completed')
      return 'both confirmed';
    return 'unconfirmed extra activity';
  } catch {
    return 'unknown';
  }
}

// The verdict is saved. Read GitHub for that commit until it has an answer.
// Read-only, so a restart or a second process can safely look again.
function settle({ store, id, inspect, ci }, row) {
  const pin = row.candidate ?? row.pin;
  const key = row.candidate ? 'candidateCI' : 'ci';
  const last = row[key];
  const sample = { ...ci(pin), since: last.since };
  const revision = freshness({ pin }, inspect);
  // Nothing running can also mean that GitHub has not listed the jobs yet. On 59
  // commits of this repo that took up to 117 seconds. A later job can also start
  // just after an earlier one ends, so two looks must agree.
  const quiet =
    sample.finished &&
    Date.now() - sample.since >= 120000 &&
    ['finished', 'state', 'passed', 'failed', 'unresolved'].every((k) => sample[k] === last[k]);
  const done =
    quiet ||
    sample.state === 'failed' ||
    revision === 'stale' ||
    Date.now() >= row.expires ||
    // An issue that is still open needs work now, whatever GitHub says.
    row.recheck?.issues.some((issue) => issue.state !== 'fixed');
  try {
    return store.update(id, 'awaiting-ci', {
      [key]: sample,
      revision,
      ...(done && { status: finalStatus(row), owner: 'builder' }),
    });
  } catch {
    const latest = store.get(id);
    if (latest.status === 'awaiting-ci') throw Error('GitHub checks could not be saved');
    return latest;
  }
}

// Only the process winning waiting -> claimed can dispatch. An ambiguous claim
// survives a crash. Neither polling nor a restart can send it a second time.
export async function poll({ store, id, inspect, prepare, ci, recheck }) {
  const first = store.get(id);
  if (first.status === 'awaiting-ci') return settle({ store, id, inspect, ci }, first);
  if (first.status !== 'waiting') return first;
  if (first.watch?.repair && first.repair?.state !== 'pushed') return first;
  let owned = false;
  let reason = 'Review expired or original session is unavailable';
  let revision = 'unknown';
  let saved;
  try {
    assert.ok(
      first.assignment === assignment(first) &&
        first.owner === 'Hypher' &&
        Date.now() < first.expires &&
        first.watch &&
        first.turnBudget === 2 &&
        first.reviewer.thread &&
        first.turn &&
        !first.receipt &&
        first.evidence.findings.length,
    );
    reason = 'PR closed, inaccessible or changed outside this assignment';
    const candidate = inspect();
    if (freshness(first, () => candidate) === 'current') return first;
    revision = 'stale';
    assert.ok(eligibleHead(first.pin, candidate));
    if (first.watch.repair) {
      reason = 'A different commit arrived. The one authorized repair was not rechecked.';
      assert.equal(candidate.head, first.repair.head);
    }
    const record = store.update(id, 'waiting', {
      candidate,
      revision,
      status: 'claimed',
      owner: 'Hypher',
      claim: { operation: 'recheck', head: candidate.head },
    });
    owned = true;
    const source = prepare(first.pin, candidate, first.files);
    const packet = checkScope(candidate, source, true);
    const candidateCI = { ...ci(candidate), since: Date.now() };
    assert.equal(candidateCI.head, candidate.head);
    const current = () => freshness({ pin: candidate }, inspect) === 'current';
    const active = () => {
      const saved = store.get(id);
      return (
        Date.now() < first.expires &&
        ['claimed', 'rechecking'].includes(saved.status) &&
        saved.candidate.head === candidate.head &&
        first.assignment === assignment(saved)
      );
    };
    reason = 'Revision changed, access lost or grant expired before recheck';
    assert.ok(current() && active());
    reason =
      'Unconfirmed reviewer or incomplete result. Inspect the session before a new assignment.';
    const { report, turn } = await recheck({
      packet,
      id,
      record,
      watch: first.watch,
      brief: first.brief,
      source,
      active,
      current,
      bind(thread) {
        assert.ok(active() && thread === first.reviewer.thread);
        store.update(id, 'claimed', {
          status: 'rechecking',
          owner: 'Codex',
          candidateCI,
          recheckScope: scopeLabel(packet),
        });
      },
    });
    assert.ok(typeof turn === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(turn) && turn !== first.turn);
    const evidence = resolveIssues(report, first.evidence.findings, source, proseFor(source));
    reason = 'New change, inaccessible PR or expired grant. Recheck discarded.';
    assert.ok(current() && active());
    saved = store.update(id, 'rechecking', {
      recheck: evidence,
      secondTurn: turn,
      status: 'awaiting-ci',
      owner: 'Hypher',
      revision: 'current',
    });
  } catch (error) {
    if (error instanceof ReviewScopeError) reason = error.message;
    const row = store.get(id);
    if (owned ? !['claimed', 'rechecking'].includes(row.status) : row.status !== 'waiting')
      return row;
    try {
      return store.update(id, row.status, { status: 'paused', reason, revision, owner: 'builder' });
    } catch {
      const latest = store.get(id);
      if (latest.status === row.status) throw Error('Pause could not be saved');
      return latest;
    }
  }
  return settle({ store, id, inspect, ci }, saved);
}

export async function watch({ progress, ...deps }) {
  for (;;) {
    const row = await poll(deps);
    if (!['waiting', 'awaiting-ci'].includes(row.status)) return row;
    // GitHub can take minutes. Hand over the finished verdict before the wait.
    if (row.status === 'awaiting-ci') {
      progress?.(row);
      progress = undefined;
    }
    // Wake early for a local stop without polling GitHub on every tick.
    const until = Math.min(row.expires, Date.now() + 15000);
    while (Date.now() < until) {
      await delay(500);
      if (deps.store.get(row.id).status !== row.status) return deps.store.get(row.id);
    }
  }
}
