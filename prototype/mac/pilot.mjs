import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { openStore } from '../pr-review/store.mjs';
import { briefFor, start, freshness, resample } from '../pr-review/review.mjs';
import { review } from '../pr-review/codex.mjs';
import { select, lookupRecord, run, ci, followFix } from '../pr-review/local.mjs';
import {
  checkedBrief,
  found,
  invite,
  news,
  openAsks,
  readAll,
  reviewRoot,
  seal,
} from './asks.mjs';
import { listPulls } from './picker.mjs';
import { pickupOn, setPickup } from './pickup.mjs';
import { receipt } from './receipt.mjs';
import { checkScope, scopeLabel, watchEstimate, rejectScope } from '../pr-review/pages.mjs';

// An agent needs longer than a person holding a finished fix.
const agentMinutes = 60;
export async function agentScope(choose, url) {
  const selection = await choose(url, true);
  return { ...selection, options: { ...selection.options, minutes: agentMinutes } };
}

export function previewOf(
  { pin, source, options, packet = checkScope(pin, source), estimate },
  brief,
  agent = false,
) {
  const paths = source.files.map((f) => f.path);
  const minutes = options?.minutes ?? 15;
  // The short version for the approval screen. Details holds the rest.
  const summary = `Codex reads ${paths.length} file${paths.length === 1 ? '' : 's'}${options ? ` and checks one fix within ${minutes} minutes` : ''}. The code goes to OpenAI on your ChatGPT plan. Only approve non-sensitive work.`;
  const disclosure = [
    'OpenAI processes the brief and source using your ChatGPT plan. Only use non-sensitive work.',
    scopeLabel(packet),
    ...(options
      ? [
          `Watch allows two turns in ${minutes} minutes. Codex retains the session including source.`,
          estimate ?? watchEstimate(pin, source),
        ]
      : ['One ephemeral turn within 3 minutes.']),
  ].join('\n');
  const text = [
    pin.repo + ' #' + pin.number,
    'Fresh read-only Codex reviewer' +
      (options ? ' · ' + options.model + ' · May poll GitHub and fetch one new commit.' : ''),
    `No dirty work, discussion, tests, edits${agent ? '' : ', messages'} or GitHub writes. Local evidence stays in ~/.hypher/pilot-reviews.`,
    ...(agent
      ? ['Findings go back to the command that asked.']
      : [
          'Request · ' + brief.request,
          'Constraints · ' + brief.constraints,
          'Manual handoff · ' + brief.implementer + ' (label only)',
        ]),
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
  return { summary, disclosure, text, token };
}

function enter(folder) {
  try {
    process.chdir(folder);
  } catch {
    rejectScope('The folder of this request is no longer there. Nothing was sent.');
  }
}

const card = (ask) => ({
  id: ask.id,
  agent: ask.brief.implementer,
  folder: ask.folder,
  pr: ask.url.replace('https://github.com/', '').replace('/pull/', ' #'),
  request: ask.brief.request,
  constraints: ask.brief.constraints,
  // A request saved by an older version has no summary.
  summary: ask.preview.summary ?? ask.preview.disclosure,
  disclosure: ask.preview.disclosure,
  text: ask.preview.text,
  token: seal(ask),
});

export async function pilot(
  input,
  {
    home = homedir(),
    pickupWait = 90000,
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
  const root = reviewRoot(home);
  const store = openStore(root);
  const asks = openAsks(home);
  // Say what the chat that asked knows. Only its request records that.
  const show = (row, revision) => {
    const from = row.ask && found(() => asks.get(row.ask));
    if (!from) return receipt(row, revision);
    return receipt(row, revision, Date.now(), {
      wakes: !!from.chat && news(from, row) !== null && pickupOn(home),
      woken: !!from.nudged,
      heard: from.told === row.status,
    });
  };
  if (action === 'asks') {
    // The agent often hears the result after the review on screen has ended.
    const row = id && found(() => store.get(id));
    const last = row && show(row, 'unknown');
    return {
      asks: asks.open().map(card),
      invite: invite(),
      pickup: pickupOn(home),
      ...(last && !last.pending && { delivery: last.delivery }),
    };
  }
  if (action === 'pickup') return { pickup: setPickup(home, input.on === true) };
  if (action === 'decline') {
    asks.update(id, 'requested', { status: 'declined' });
    return { removed: id };
  }
  if (action === 'history') {
    const { rows, unreadable } = readAll(root, (key) => {
      const record = show(store.get(key), 'unknown');
      // A malformed row must not break decoding the other rows in Swift.
      assert.ok(typeof record.owner === 'string' && typeof record.head === 'string');
      return record;
    });
    return {
      records: rows.sort((a, b) => b.activity.localeCompare(a.activity)),
      unreadable,
    };
  }
  if (action === 'stop') {
    try {
      return { record: show(store.cancel(id), 'unknown') };
    } catch (error) {
      // The final event and Stop travel over independent pipes. Only accept
      // a known terminal state from the same record as a resolved race.
      const saved = store.get(id);
      if (!['reviewed', 'checked', 'cancelled', 'paused'].includes(saved.status)) throw error;
      return { record: show(saved, 'unknown') };
    }
  }
  if (action === 'remove') {
    const { ask } = store.get(id);
    store.remove(id);
    if (ask) asks.remove(ask);
    return { removed: id };
  }
  if (action === 'refresh') {
    const row = store.get(id);
    // The user never chose a folder for a review that an agent asked for.
    if (row.ask) enter(asks.get(row.ask).folder);
    return {
      record: show(
        resample(row, checks),
        freshness({ pin: row.candidate ?? row.pin }, lookupRecord(row)),
      ),
    };
  }
  assert.ok(['preview', 'start', 'approve'].includes(action));
  let ask, brief, selection;
  if (action === 'approve') {
    ask = asks.open().find((row) => row.id === id);
    if (!ask || input.token !== seal(ask))
      rejectScope('This request changed or was withdrawn. Nothing was sent.');
    // The user may have corrected the agent's version of what they asked for.
    const { request, constraints } = input;
    brief = checkedBrief({ request, constraints, agent: ask.brief.implementer });
    enter(ask.folder);
    selection = await agentScope(choose, ask.url);
    if (!isDeepStrictEqual(previewOf(selection, ask.brief, true), ask.preview)) {
      const reason = 'The PR or review settings changed after the request. Nothing was sent.';
      asks.update(id, 'requested', { status: 'cancelled', reason: reason + ' Ask again.' });
      rejectScope(reason + ' The agent has to ask again.');
    }
  } else {
    assert.equal(typeof input.watching, 'boolean');
    brief = briefFor(input.request, input.constraints, input.implementer);
    selection = await choose(input.url, input.watching);
    assert.equal(!!selection.options, input.watching);
    const preview = previewOf(selection, brief);
    if (action === 'preview') return { preview };
    if (input.token !== preview.token)
      rejectScope('The PR or review settings changed. Preview the new scope before starting.');
  }
  assert.ok(parentAlive());
  // Surface only durable transitions. Never advertise the intermediate saved
  // assessment as final before start() has checked the head and watch grant.
  let asked = false;
  let pickup;
  const observed = {
    ...store,
    get(key) {
      const row = store.get(key);
      if (!parentAlive() && receipt(row, 'unknown').pending) return store.cancel(key);
      if (ask && row.status === 'waiting') {
        // The agent's own command records this. Say so once, or say once that
        // nobody came, so a review never stalls without the user knowing.
        const next = row.returned
          ? 'returned'
          : Date.now() - row.lastEvent > pickupWait
            ? 'overdue'
            : pickup;
        if (next !== pickup) {
          pickup = next;
          const record = show(row, row.reason ? 'retrying' : row.revision);
          emit({ record: { ...record, notice: next === 'overdue' ? 'pickup' : null } });
        }
      }
      return row;
    },
    update(...args) {
      const row = store.update(...args);
      if (
        (row.status === 'reviewing' && !row.evidence) ||
        ['waiting', 'claimed', 'rechecking', 'awaiting-ci'].includes(row.status)
      ) {
        const waiting = row.reason ? 'retrying' : row.revision;
        const record = show(row, row.status === 'waiting' ? waiting : 'unknown');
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
    ask: ask?.id,
    store: observed,
    announce(key) {
      try {
        // One request starts one review, whoever else is looking at it.
        if (ask) asks.update(ask.id, 'requested', { status: 'approved', review: key });
      } catch {
        store.cancel(key);
        rejectScope('This request changed or was withdrawn. Nothing was sent.');
      }
      emit({ record: show(observed.get(key), 'unknown') });
    },
    review: reviewer,
    ci: checks,
  });
  const result = ['waiting', 'awaiting-ci'].includes(row.status)
    ? await follow(observed, row)
    : row;
  // The stale flag on an unassessed candidate describes its predecessor.
  const revision = result.candidate && !result.recheck ? 'unknown' : result.revision;
  return { record: show(result, revision) };
}
