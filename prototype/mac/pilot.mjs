import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { openStore } from '../pr-review/store.mjs';
import { briefFor, start, freshness, resample, isAstra } from '../pr-review/review.mjs';
import { review } from '../pr-review/codex.mjs';
import { select, lookupRecord, run, ci, followFix, listPaths } from '../pr-review/local.mjs';
import {
  locate,
  outcome,
  queueFix,
  repairText,
  repairMinutes,
} from '../pr-review/original-neon.mjs';
import { checkCheckout } from '../pr-review/neon-host.mjs';
import { configure, connection } from './neon-link.mjs';
import {
  checkedBrief,
  found,
  invite,
  neonInvite,
  optionalLimits,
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
export async function agentScope(choose, url, neon = false) {
  const selection = await choose(url, true, undefined, undefined, neon);
  return { ...selection, options: { ...selection.options, minutes: agentMinutes } };
}

export function previewOf(
  { pin, source, options, packet = checkScope(pin, source), estimate },
  brief,
  agent = false,
) {
  const paths = source.files.map((f) => f.path);
  const minutes = options?.minutes ?? 15;
  const original = options?.original;
  // The short version for the approval screen. Details holds the rest.
  const summary = `Codex reads ${paths.length} file${paths.length === 1 ? '' : 's'}${options ? ` and checks one fix within ${original ? repairMinutes : minutes} minutes${original ? ' of send approval' : ''}` : ''}. The code goes to OpenAI on your ChatGPT plan. Only approve non-sensitive work.`;
  const disclosure = [
    ...(original
      ? [
          isAstra(options.model)
            ? 'Astra · ' + options.model
            : 'Astra unavailable. Approve ' +
              options.model +
              ' (your Codex default) only if you want it to review and recheck.',
        ]
      : []),
    'OpenAI processes the brief and source using your ChatGPT plan. Only use non-sensitive work.',
    scopeLabel(packet),
    ...(options
      ? [
          original
            ? `One review. Approve sending within ${minutes} minutes of starting. One recheck within ${repairMinutes} minutes from send approval. Codex retains the session including source.`
            : `Watch allows two turns in ${minutes} minutes. Codex retains the session including source.`,
          estimate ?? watchEstimate(pin, source),
        ]
      : ['One ephemeral turn within 3 minutes.']),
  ].join('\n');
  const text = [
    pin.repo + ' #' + pin.number,
    'Fresh read-only Codex reviewer' +
      (options ? ' · ' + options.model + ' · May poll GitHub and fetch one new commit.' : ''),
    original
      ? 'Review only. No findings leave for Neon until you approve the exact request.'
      : `No dirty work, discussion, tests, edits${agent ? '' : ', messages'} or GitHub writes. Local evidence stays in ~/.hypher/pilot-reviews.`,
    ...(agent
      ? ['Findings go back to the command that asked.']
      : [
          'Request · ' + brief.request,
          'Constraints · ' + brief.constraints,
          original
            ? brief.implementer + ' · local Antigravity'
            : 'Manual handoff · ' + brief.implementer + ' (label only)',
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
    .update(JSON.stringify([disclosure, text, packet, ...(original ? [original] : [])]))
    .digest('hex');
  return {
    summary,
    disclosure,
    text,
    token,
    ...(original && {
      recipient:
        brief.implementer + ' · ' + pin.repo + ' #' + pin.number + ' · ' + pin.head.slice(0, 8),
    }),
  };
}

function offer(row) {
  const message = repairText(row);
  const token = createHash('sha256')
    .update(JSON.stringify([row.assignment, message]))
    .digest('hex');
  return {
    message,
    token,
    until: row.expires,
    recipient: row.watch.original.conversation.slice(-8),
  };
}

// Only an explicit second click on a live, displayed offer enters this path.
// The host owns delivery. The menu process owns the Watch and never retries.
async function sendApproved({
  input,
  store,
  root,
  find,
  lookup,
  checkout,
  ready,
  parentAlive,
  tick,
  progress,
}) {
  const { id, token } = input;
  const approvedAt = Date.now();
  const row = store.get(id);
  if (
    !parentAlive() ||
    row.status !== 'neon-ready' ||
    !row.watch?.pilot ||
    row.expires <= Date.now() ||
    row.watch.original.folder !== process.cwd() ||
    token !== offer(row).token
  )
    rejectScope('This approval is no longer current. Stop and start a fresh review.');
  ready();
  let queued;
  try {
    checkout(row.pin, run);
    queued = queueFix(
      {
        root,
        store,
        id,
        inspect: lookup(row),
        locate: find,
        sender: { app: process.ppid, bridge: process.pid },
        approvedAt,
        expectedAssignment: row.assignment,
      },
      offer(row).message,
    );
  } catch {
    rejectScope(
      'Could not confirm the PR, checkout or original conversation. Check the saved review before starting again.',
    );
  }
  progress(queued);
  let last = queued.status;
  for (;;) {
    const current = store.get(id);
    if (!['neon-queued', 'neon-sending'].includes(current.status)) return current;
    if (last !== current.status) {
      progress(current);
      last = current.status;
    }
    if (Date.now() > queued.sendUntil + 15000) {
      try {
        return store.update(id, current.status, {
          status: 'paused',
          owner: 'builder',
          reason: 'Delivery unconfirmed. Inspect the original Neon chat before acting.',
        });
      } catch (error) {
        // A concurrent completion or Stop wins. Never spin on a write failure.
        if (store.get(id).status === current.status) throw error;
      } finally {
        try {
          unlinkSync(join(root, id + '.neon'));
        } catch {}
      }
    }
    await tick(id);
  }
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
  neon: ask.neon === true,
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
    connection: link = connection,
    locate: find = locate,
    checkout = checkCheckout,
    lookup = lookupRecord,
    tick = () => delay(350),
    summary = outcome,
    parentAlive = () => true,
  } = {},
) {
  const { action, id } = input;
  if (action === 'list') return { pulls: listPulls(run) };
  if (action === 'paths') return { paths: listPaths(input.url).paths, link: link(home) };
  if (action === 'link') return { link: link(home) };
  if (['install', 'repair', 'uninstall'].includes(action)) return { link: configure(home, action) };
  const ready = () => {
    if (link(home) !== 'ready')
      rejectScope(
        'Open Antigravity and enable Hypher Pilot in Automations. Check the connection again.',
      );
  };
  const root = reviewRoot(home);
  const store = openStore(root);
  const asks = openAsks(home);
  // Say what the chat that asked knows. Only its request records that.
  const show = (row, revision) => {
    const from = row.ask && found(() => asks.get(row.ask));
    if (!from) {
      const record = receipt(row, revision);
      if (row.watch?.pilot && row.status === 'checked' && revision === 'current')
        record.action = summary(row, revision, run);
      return record;
    }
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
      neonInvite: neonInvite(),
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
  assert.ok(['preview', 'start', 'approve', 'send'].includes(action));
  // The menu has an optional limits field. Both preview and approval
  // must use exactly the same explicit value when the field is empty.
  input = { ...input, constraints: optionalLimits(input.constraints) };
  let ask, brief, selection, draft;
  if (action === 'approve') {
    ask = asks.open().find((row) => row.id === id);
    if (!ask || ask.neon || input.token !== seal(ask))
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
  } else if (action !== 'send') {
    if (input.neonId !== undefined) {
      draft = asks.open().find((row) => row.id === input.neonId && row.neon === true);
      if (
        !draft ||
        input.neonToken !== seal(draft) ||
        input.original !== true ||
        input.watching !== true
      )
        rejectScope('This request changed or was withdrawn. Nothing was sent.');
      enter(draft.folder);
      input = { ...input, url: draft.url, paths: draft.preview.paths };
    }
    assert.equal(typeof input.watching, 'boolean');
    if (input.original === true) {
      ready();
      const { paths } = input;
      if (
        !input.watching ||
        !Array.isArray(paths) ||
        !paths.length ||
        paths.length > 32 ||
        new Set(paths).size !== paths.length
      )
        rejectScope('Select 1–32 changed files for Codex and Neon.');
      selection = await choose(input.url, true, paths, undefined, true);
      const { pin, options } = selection;
      if (draft && !isDeepStrictEqual(pin, draft.preview.pin))
        rejectScope('The PR changed. Dismiss this draft and have Neon request a fresh review.');
      assert.ok(typeof options.model === 'string' && options.model.length > 0);
      try {
        checkout(pin, run);
      } catch {
        rejectScope(
          'Choose the clean checkout of this PR branch, at its published commit. Check the GitHub origin and default branch.',
        );
      }
      const original = find(pin, process.cwd(), home);
      selection.options = { ...options, minutes: 30, pilot: true, original };
      brief = checkedBrief({
        ...input,
        agent: 'Original Neon · ' + original.conversation.slice(-8),
      });
    } else {
      brief = briefFor(
        input.request,
        input.constraints,
        input.implementer?.trim() || 'Unspecified',
      );
      selection = await choose(input.url, input.watching);
    }
    assert.equal(!!selection.options, input.watching);
    const preview = previewOf(selection, brief);
    // Two drafts can have identical words and revisions. Replacing the
    // request must still invalidate the screen the builder approved.
    if (draft)
      preview.token = createHash('sha256')
        .update(seal(draft) + preview.token)
        .digest('hex');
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
  const row =
    action === 'send'
      ? await sendApproved({
          input,
          store: observed,
          root,
          find,
          checkout,
          lookup,
          ready,
          parentAlive,
          tick,
          progress: (r) => emit({ record: show(r, r.revision) }),
        })
      : await start({
          ...selection,
          watch: selection.options,
          brief,
          ask: ask?.id,
          store: observed,
          announce(key) {
            try {
              // One request starts one review, whoever else is looking at it.
              if (ask) asks.update(ask.id, 'requested', { status: 'approved', review: key });
              // Consume the draft before dispatch. It never grants access
              // to findings through the ordinary agent pickup command.
              if (draft) {
                if (Date.now() >= draft.expires) throw Error('Expired draft');
                asks.update(draft.id, 'requested', { status: 'consumed' });
                asks.remove(draft.id);
              }
            } catch {
              store.cancel(key);
              rejectScope('This request changed or was withdrawn. Nothing was sent.');
            }
            emit({ record: show(observed.get(key), 'unknown') });
          },
          review: reviewer,
          ci: checks,
        });
  if (row.status === 'neon-ready') {
    try {
      const proposal = offer(row);
      return { record: { ...show(row, row.revision), offer: proposal } };
    } catch {
      const paused = store.update(row.id, row.status, {
        status: 'paused',
        owner: 'builder',
        reason: 'The report needs manual review. Nothing sent to Neon.',
      });
      return { record: show(paused, paused.revision) };
    }
  }
  if (action === 'send' && row.status === 'waiting') emit({ record: show(row, row.revision) });
  const result = ['waiting', 'awaiting-ci'].includes(row.status)
    ? await follow(observed, row)
    : row;
  // The stale flag on an unassessed candidate describes its predecessor.
  const revision = result.candidate && !result.recheck ? 'unknown' : result.revision;
  return { record: show(result, revision) };
}
