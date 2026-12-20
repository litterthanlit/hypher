#!/usr/bin/env node
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { openStore } from './store.mjs';
import { briefFor, start, freshness } from './review.mjs';
import { review, inspectWatch } from './codex.mjs';
import { select, lookupRecord, ci, followFix } from './local.mjs';
import { ReviewScopeError, scopeLabel } from './pages.mjs';

function checks(ci) {
  if (ci)
    console.log(
      'GitHub checks when sampled · ' +
        ci.head +
        ' · ' +
        ci.state +
        ' · ' +
        ci.passed +
        ' passed, ' +
        ci.failed +
        ' failed, ' +
        ci.unresolved +
        ' unresolved',
    );
}

function show(record, revision = record.revision) {
  const { pin, id, status, owner, evidence, reviewer } = record;
  console.log(pin.repo + ' #' + pin.number + ' · ' + pin.head + ' · ' + id);
  console.log(status + ' · next owner ' + owner + ' · ' + new Date(record.lastEvent).toISOString());
  console.log(
    'Requested · ' +
      (record.received
        ? 'received by Codex ' + reviewer.thread
        : 'receipt of assignment unconfirmed'),
  );
  console.log(
    'Assisted · no message sent or receipt returned. Intended recipient (label only) ' +
      record.brief.implementer,
  );
  if (record.reason) console.log(record.reason);
  if (record.scope) console.log(record.scope);
  if (record.recheckScope) console.log('Recheck scope · ' + record.recheckScope);
  if (record.watch && ['requested', 'reviewing', 'claimed', 'rechecking'].includes(status))
    console.log(
      'If interrupted, inspect the assigned session. This request cannot be retried automatically.',
    );
  if (!evidence) return;
  if (record.watch) {
    checks(record.ci);
    if (record.candidate)
      console.log('Original assessment below is historical. New head ' + record.candidate.head);
    if (status === 'waiting')
      console.log(
        Date.now() >= record.expires
          ? 'Watch expired. No further turn allowed.'
          : 'Waiting for one eligible push until ' + new Date(record.expires).toISOString(),
      );
  }
  if (!record.candidate)
    console.log(
      revision === 'current'
        ? 'Current at last check'
        : 'HISTORICAL ONLY · PR revision ' + revision,
    );
  console.log('Static source review only · test execution, merge and release unknown');
  console.log('1. ' + record.brief.request + '\n2. ' + record.brief.constraints);
  if (!evidence.findings.length) console.log('No findings in scope.');
  for (const f of evidence.findings) {
    console.log(
      f.id +
        ' · ' +
        f.severity +
        ' · requirement ' +
        f.requirement +
        ' · ' +
        f.side +
        ' ' +
        f.path +
        ':' +
        f.line,
    );
    console.log(f.behavior + '\nHow to check — ' + f.reproduce);
  }
  console.log('Limitation — ' + evidence.limitation);
  if (record.candidate) {
    checks(record.candidateCI);
    if (!record.recheck) {
      console.log(
        'Pending verification — ' +
          evidence.findings.map((f) => f.id).join(', ') +
          '. No issue closed.',
      );
      return;
    }
    console.log(
      revision === 'current'
        ? 'Recheck current at last check'
        : 'HISTORICAL RECHECK ONLY · ' + revision,
    );
    for (const f of record.recheck.issues) {
      console.log(
        f.id + ' · ' + f.state + ' · ' + f.path + (f.line ? ':' + f.line : '') + ' · ' + f.reason,
      );
    }
    console.log('Limitation — ' + record.recheck.limitation);
  }
  if (revision === 'current' && owner === 'builder')
    console.log('Next — inspect the result and decide whether to share a summary manually.');
}

async function follow(store, row) {
  if (row.status !== 'waiting') return show(row, 'unknown');
  const result = await followFix(store, row);
  show(result, result.status === 'checked' ? result.revision : 'unknown');
  if (result.status !== 'checked') process.exitCode = 1;
}

async function begin(store, url, watching) {
  const { inspect, pin, source, options, packet, estimate } = await select(url, watching);
  const io = createInterface({ input: process.stdin, terminal: false });
  const lines = io[Symbol.asyncIterator]();
  async function ask(prompt) {
    process.stdout.write(prompt + ' ');
    const { value, done } = await lines.next();
    if (done) throw Error();
    return value.trim();
  }
  try {
    const brief = briefFor(
      await ask('Original request?'),
      await ask('Constraints? Enter none if empty.'),
      await ask('Which implementer session would you hand this to? (local label only)'),
    );
    console.log(
      '\n' +
        url +
        '\nBase ' +
        pin.baseBranch +
        ' ' +
        pin.base +
        '\nHead ' +
        pin.headBranch +
        ' ' +
        pin.head,
    );
    console.log('Changes since ' + source.ancestor, ...source.files.map((f) => '\n  ' + f.path));
    console.log('Request — ' + brief.request + '\nConstraints — ' + brief.constraints);
    if (watching) {
      console.log(
        'Watch — read-only Codex ' +
          options.model +
          ' via ChatGPT. Up to two turns from your plan for 15 minutes. Keep this process and Mac awake.',
      );
      console.log(
        'Codex retains this session including source. One automatic recheck of the full current text of these files. GitHub polling and fetching the new commit allowed.',
      );
    } else
      console.log(
        'Reviewer — one fresh read-only Codex session with your ChatGPT sign-in. Uses plan allowance. Expires in 3 minutes.',
      );
    console.log(scopeLabel(packet));
    if (estimate) console.log(estimate);
    console.log(
      'OpenAI processes the request, constraints and this source. Only use non-sensitive work.',
    );
    console.log(
      'Excludes other files, dirty work, author discussion, handoffs and test execution. Private record in ~/.hypher/reviews.',
    );
    console.log(
      'Assisted handoff to ' +
        brief.implementer +
        ' only. No sending, edits, GitHub writes or approvals.',
    );
    if ((await ask('Type review to confirm the assignment and access.')) !== 'review') return;
    io.close();
    const result = await start({
      pin,
      source,
      brief,
      store,
      inspect,
      review,
      watch: options,
      ci,
      announce: (id) => console.log('\nRequested ' + id),
    });
    show(result);
    if (result.status === 'waiting') return follow(store, result);
    if (result.status !== 'reviewed' || result.revision !== 'current') process.exitCode = 1;
  } finally {
    io.close();
  }
}

async function main([action, key, url, ...rest]) {
  if (action === 'repair' || [action, key, url, ...rest].includes('--repair')) {
    console.error(
      'Automatic repair is unsupported on live PRs. Use the existing read-only review and have the implementer push the fix.',
    );
    process.exitCode = 1;
    return;
  }
  const store = openStore(join(homedir(), '.hypher', 'reviews'));
  if (
    action === 'start' &&
    key === '--pr' &&
    url &&
    (!rest.length || (rest.length === 1 && rest[0] === '--watch'))
  )
    return begin(store, url, rest.length === 1);
  if (key && url === undefined) {
    if (action === 'status') {
      const r = store.get(key);
      if (r.watch) console.log('Codex turn history · ' + (await inspectWatch(r)));
      return show(
        r,
        r.evidence ? freshness({ pin: r.candidate ?? r.pin }, lookupRecord(r)) : r.revision,
      );
    }
    if (action === 'continue') return follow(store, store.get(key));
    if (action === 'cancel') return show(store.cancel(key), 'unknown');
    if (action === 'delete') {
      store.remove(key);
      console.log('Local record deleted.');
      return;
    }
  }
  console.error(
    'Use start --pr <GitHub URL> [--watch], status <id>, continue <id>, cancel <id> or delete <id>.',
  );
  process.exitCode = 1;
}
main(process.argv.slice(2)).catch((error) => {
  console.error(
    error instanceof ReviewScopeError
      ? error.message
      : 'Stopped. Check the brief, sign-ins and record state. Check status before trying again.',
  );
  process.exitCode = 1;
});
