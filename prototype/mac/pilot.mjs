import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../pr-review/store.mjs';
import { briefFor, start, freshness } from '../pr-review/review.mjs';
import { review } from '../pr-review/codex.mjs';
import { select, lookupRecord, run, ci, followFix } from '../pr-review/local.mjs';
import { listPulls } from './picker.mjs';
import { receipt } from './receipt.mjs';

function previewOf({ pin, source, options }, brief) {
  const paths = source.files.map((f) => f.path);
  const text = [
    pin.repo + ' #' + pin.number,
    'Base · ' + pin.baseBranch,
    pin.base,
    'Head · ' + pin.headBranch,
    pin.head,
    'Files since ' + source.ancestor,
    ...paths,
    '',
    'Request · ' + brief.request,
    'Constraints · ' + brief.constraints,
    'Manual handoff · ' + brief.implementer + ' (label only)',
    '',
    'Fresh read-only Codex reviewer via ChatGPT.',
    options
      ? options.model +
        ' · Two turns maximum in 15 minutes. Codex retains the session including source. Hypher may poll GitHub, fetch one new commit and check the same files again.'
      : 'One ephemeral turn within 3 minutes.',
    'OpenAI processes the brief and full before and after text of these files. Uses your plan allowance. Only use non-sensitive work.',
    'Excludes dirty work and discussion. No tests, edits, messages or GitHub writes. Local evidence stays in ~/.hypher/pilot-reviews.',
  ].join('\n');
  // Recompute from Git, GitHub and the approved inputs before creating a record.
  const token = createHash('sha256')
    .update(JSON.stringify([pin, source.ancestor, paths, options, brief]))
    .digest('hex');
  return { text, token };
}

export async function pilot(
  input,
  {
    home = homedir(),
    emit,
    select: choose = select,
    review: reviewer = review,
    ci: checks = ci,
    parentAlive = () => true,
  } = {},
) {
  const { action, id } = input;
  if (action === 'list') return { pulls: listPulls(run) };
  const root = join(home, '.hypher', 'pilot-reviews');
  const store = openStore(root);
  if (action === 'history') {
    const records = readdirSync(root)
      .filter((name) => /^[a-f0-9]{32}\.json$/.test(name))
      .map((name) => receipt(store.get(name.slice(0, 32)), 'unknown'))
      .sort((a, b) => b.activity.localeCompare(a.activity));
    return { records };
  }
  if (action === 'stop') return { record: receipt(store.cancel(id), 'unknown') };
  if (action === 'remove') {
    store.remove(id);
    return { removed: id };
  }
  if (action === 'refresh') {
    const row = store.get(id);
    return {
      record: receipt(row, freshness({ pin: row.candidate ?? row.pin }, lookupRecord(row))),
    };
  }
  assert.ok(['preview', 'start'].includes(action));
  assert.equal(typeof input.watching, 'boolean');
  const brief = briefFor(input.request, input.constraints, input.implementer);
  const selection = await choose(input.url, input.watching);
  assert.equal(!!selection.options, input.watching);
  const preview = previewOf(selection, brief);
  if (action === 'preview') return { preview };
  assert.equal(input.token, preview.token);
  assert.ok(parentAlive());
  // Surface only durable transitions. Never advertise the intermediate saved
  // assessment as final before start() has checked the head and watch grant.
  const observed = {
    ...store,
    get(key) {
      const row = store.get(key);
      if (!parentAlive() && receipt(row, 'unknown').pending) return store.cancel(key);
      return row;
    },
    update(...args) {
      const row = store.update(...args);
      if (['reviewing', 'waiting', 'claimed', 'rechecking'].includes(row.status)) {
        emit({ record: receipt(row, row.status === 'waiting' ? row.revision : 'unknown') });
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
  const result = row.status === 'waiting' ? await followFix(observed, row) : row;
  return { record: receipt(result, result.revision) };
}
