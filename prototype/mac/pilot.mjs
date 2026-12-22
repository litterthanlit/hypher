import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../pr-review/store.mjs';
import { briefFor, start, freshness, resample } from '../pr-review/review.mjs';
import { review } from '../pr-review/codex.mjs';
import { select, lookupRecord, run, ci, followFix } from '../pr-review/local.mjs';
import { listPulls } from './picker.mjs';
import { receipt } from './receipt.mjs';
import { checkScope, scopeLabel, watchEstimate, rejectScope } from '../pr-review/pages.mjs';

function previewOf({ pin, source, options, packet = checkScope(pin, source), estimate }, brief) {
  const paths = source.files.map((f) => f.path);
  const disclosure = [
    'OpenAI processes the brief and source using your ChatGPT plan. Only use non-sensitive work.',
    scopeLabel(packet),
    ...(options
      ? [
          'Watch allows two turns in 15 minutes. Codex retains the session including source.',
          estimate ?? watchEstimate(pin, source),
        ]
      : ['One ephemeral turn within 3 minutes.']),
  ].join('\n');
  const text = [
    pin.repo + ' #' + pin.number,
    'Fresh read-only Codex reviewer' +
      (options ? ' · ' + options.model + ' · May poll GitHub and fetch one new commit.' : ''),
    'No dirty work, discussion, tests, edits, messages or GitHub writes. Local evidence stays in ~/.hypher/pilot-reviews.',
    'Request · ' + brief.request,
    'Constraints · ' + brief.constraints,
    'Manual handoff · ' + brief.implementer + ' (label only)',
    'Base · ' + pin.baseBranch,
    pin.base,
    'Head · ' + pin.headBranch,
    pin.head,
    'Files since ' + source.ancestor,
    ...paths,
  ].join('\n');
  // Recompute the approval from Git at start. Even equal-length edits invalidate consent.
  const token = createHash('sha256')
    .update(JSON.stringify([disclosure, text, packet]))
    .digest('hex');
  return { disclosure, text, token };
}

export async function pilot(
  input,
  {
    home = homedir(),
    emit,
    select: choose = select,
    review: reviewer = review,
    ci: checks = ci,
    follow = followFix,
    parentAlive = () => true,
  } = {},
) {
  const { action, id } = input;
  if (action === 'list') return { pulls: listPulls(run) };
  const root = join(home, '.hypher', 'pilot-reviews');
  const store = openStore(root);
  if (action === 'history') {
    const records = [];
    let unreadable = 0;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!/^[a-f0-9]{32}\.json$/.test(entry.name)) continue;
      try {
        assert.ok(entry.isFile());
        const record = receipt(store.get(entry.name.slice(0, 32)), 'unknown');
        // A malformed row must not break decoding the other rows in Swift.
        assert.ok(typeof record.owner === 'string' && typeof record.head === 'string');
        records.push(record);
      } catch {
        unreadable++;
      }
    }
    records.sort((a, b) => b.activity.localeCompare(a.activity));
    return { records, unreadable };
  }
  if (action === 'stop') {
    try {
      return { record: receipt(store.cancel(id), 'unknown') };
    } catch (error) {
      // The final event and Stop travel over independent pipes. Only accept
      // a known terminal state from the same record as a resolved race.
      const saved = store.get(id);
      if (!['reviewed', 'checked', 'cancelled', 'paused'].includes(saved.status)) throw error;
      return { record: receipt(saved, 'unknown') };
    }
  }
  if (action === 'remove') {
    store.remove(id);
    return { removed: id };
  }
  if (action === 'refresh') {
    const row = store.get(id);
    return {
      record: receipt(
        resample(row, checks),
        freshness({ pin: row.candidate ?? row.pin }, lookupRecord(row)),
      ),
    };
  }
  assert.ok(['preview', 'start'].includes(action));
  assert.equal(typeof input.watching, 'boolean');
  const brief = briefFor(input.request, input.constraints, input.implementer);
  const selection = await choose(input.url, input.watching);
  assert.equal(!!selection.options, input.watching);
  const preview = previewOf(selection, brief);
  if (action === 'preview') return { preview };
  if (input.token !== preview.token)
    rejectScope('The PR or review settings changed. Preview the new scope before starting.');
  assert.ok(parentAlive());
  // Surface only durable transitions. Never advertise the intermediate saved
  // assessment as final before start() has checked the head and watch grant.
  let asked = false;
  const observed = {
    ...store,
    get(key) {
      const row = store.get(key);
      if (!parentAlive() && receipt(row, 'unknown').pending) return store.cancel(key);
      return row;
    },
    update(...args) {
      const row = store.update(...args);
      if (
        (row.status === 'reviewing' && !row.evidence) ||
        ['waiting', 'claimed', 'rechecking', 'awaiting-ci'].includes(row.status)
      ) {
        const waiting = row.reason ? 'retrying' : row.revision;
        const record = receipt(row, row.status === 'waiting' ? waiting : 'unknown');
        // GitHub coming back repeats this state. It is not a new request.
        if (record.notice === 'decision') {
          if (asked) record.notice = null;
          asked = true;
        }
        emit({ record });
      }
      return row;
    },
  };
  const row = await start({
    ...selection,
    watch: selection.options,
    brief,
    store: observed,
    announce: (key) => emit({ record: receipt(observed.get(key), 'unknown') }),
    review: reviewer,
    ci: checks,
  });
  const result = ['waiting', 'awaiting-ci'].includes(row.status)
    ? await follow(observed, row)
    : row;
  // The stale flag on an unassessed candidate describes its predecessor.
  const revision = result.candidate && !result.recheck ? 'unknown' : result.revision;
  return { record: receipt(result, revision) };
}
