#!/usr/bin/env node
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { unlinkSync } from 'node:fs';
import { locate, outcome, queueFix, repairText, repairMinutes } from './original-neon.mjs';
import { checkCheckout } from './neon-host.mjs';
import { openStore } from './store.mjs';
import {
  briefFor,
  start,
  freshness,
  recheckNote,
  resample,
  unreadNote,
  isAstra,
} from './review.mjs';
import { review, inspectWatch } from './codex.mjs';
import { select, lookupRecord, ci, followFix, listPaths, run } from './local.mjs';
import { loadCheck, repairOnce, targetFile } from './auto.mjs';
import { preflightPublish } from './publish.mjs';
import { ReviewScopeError, scopeLabel } from './pages.mjs';

const root = join(homedir(), '.hypher', 'reviews');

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
        ' unresolved' +
        (ci.state === 'pending' ? ' · still running' : ''),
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
  if (record.watch?.repair) {
    const r = record.repair;
    console.log(
      'Approved file ·',
      record.watch.repair.path,
      '· check',
      record.watch.repair.checkSha256,
    );
    console.log('Neon ·', r?.state ?? 'no proposal recorded', r?.session ?? '', r?.head ?? '');
    if (r?.issues) console.log('Sent findings ·', r.issues.join(', '));
    if (r?.approvedDiff) console.log('Approved diff ·', r.approvedDiff);
    if (r?.diff) console.log('Exact change in ' + r.head + ' (JSON-escaped lines)\n' + r.diff);
    if (r?.state === 'unconfirmed')
      console.log('Inspect the remote before any further action. Do not retry.');
  } else if (record.watch?.original) {
    console.log(
      'Original Neon ·',
      record.watch.original.conversation.slice(-8),
      record.sentAt
        ? 'Antigravity accepted the request. The push is checked separately.'
        : record.status === 'neon-sending'
          ? 'Send uncertain. Inspect the chat before acting.'
          : 'No confirmed delivery.',
    );
  } else
    console.log(
      'Assisted · no message sent or receipt returned. Intended recipient (label only) ' +
        record.brief.implementer,
    );
  if (record.reason) console.log(record.reason);
  if (record.scope) console.log(record.scope);
  if (record.recheckScope) console.log('Recheck scope · ' + record.recheckScope);
  if (
    record.watch &&
    ['requested', 'reviewing', 'repair-ready', 'repairing', 'claimed', 'rechecking'].includes(
      status,
    )
  )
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
    if (status === 'awaiting-ci')
      console.log(
        (Date.now() >= record.expires
          ? 'Watch expired before GitHub checks finished.'
          : 'Waiting for GitHub checks until ' + new Date(record.expires).toISOString() + '.') +
          ' The result below is final. Cancel keeps it.',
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
  if (evidence.unread) console.log(unreadNote(evidence));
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
    console.log(recheckNote);
    console.log('Limitation — ' + record.recheck.limitation);
    if (record.watch?.original && status === 'checked') console.log(outcome(record, revision, run));
  }
  if (revision === 'current' && owner === 'builder' && !record.watch?.original)
    console.log('Next — inspect the result and decide whether to share a summary manually.');
}

async function follow(store, row) {
  if (row.status !== 'awaiting-ci' && row.watch?.repair && row.repair?.state !== 'pushed') {
    console.error('Cannot resume a repair. Check the branch and cancel any interrupted request.');
    process.exitCode = 1;
    return;
  }
  if (!['waiting', 'awaiting-ci'].includes(row.status)) return show(row, 'unknown');
  // A clean first review was shown before this call.
  const progress = (now) => {
    if (now.status === 'awaiting-ci') show(now);
    else
      console.log(
        now.reason
          ? now.reason + ' Hypher keeps trying until the Watch ends.'
          : 'GitHub answered. Still waiting for one eligible push.',
      );
  };
  const result = await followFix(store, row, row.status === 'waiting' ? progress : undefined);
  const finished = ['reviewed', 'checked'].includes(result.status);
  show(result, finished ? result.revision : 'unknown');
  if (!finished || result.revision !== 'current') process.exitCode = 1;
}

async function handoff(store, row, ask, inspect) {
  const { id } = row;
  let message;
  try {
    message = repairText(row);
  } catch {
    store.update(id, 'neon-ready', {
      status: 'paused',
      reason: 'Findings require a manual handoff.',
      owner: 'builder',
    });
    throw new ReviewScopeError(
      'Nothing sent. Only complete reports with up to 10 source findings fit this handoff. Inspect the review manually.',
    );
  }
  console.log('Exact message for original Neon ·', row.watch.original.conversation.slice(-8));
  console.log(message);
  console.log(
    'Neon uses its existing tools, permissions and plan. These instructions do not enforce write limits. A push can trigger CI or deployments. Cancel cannot recall a delivered message.',
  );
  if (
    (await ask(
      'Type send ' + row.pin.head + ' to authorize this one fix request and normal push.',
    )) !==
    'send ' + row.pin.head
  ) {
    store.cancel(id);
    return;
  }
  const queued = queueFix(
    { root, store, id, inspect, expectedAssignment: row.assignment },
    message,
  );
  console.log(
    'Queued for Antigravity. Keep the helper running. Recheck deadline',
    new Date(queued.expires).toISOString(),
  );
  while (true) {
    const now = store.get(id);
    if (!['neon-queued', 'neon-sending'].includes(now.status)) return now;
    if (Date.now() > queued.sendUntil + 15000) {
      try {
        return store.update(id, now.status, {
          status: 'paused',
          owner: 'builder',
          reason:
            'Delivery unconfirmed. Inspect the chat and the Antigravity helper. Never auto-resend.',
        });
      } catch {
        return store.get(id);
      } finally {
        try {
          unlinkSync(join(root, id + '.neon'));
        } catch {}
      }
    }
    await delay(500);
  }
}

async function begin(store, url, { watching, paths, fix, checkPath, original }) {
  let check;
  const { inspect, pin, source, options, packet, estimate } = await select(
    url,
    watching,
    paths,
    (pin, source) => {
      if (original) {
        try {
          checkCheckout(pin, run);
        } catch {
          throw new ReviewScopeError(
            'Check the local branch, head, tracked changes, origin and default branch before requesting a fix.',
          );
        }
      }
      if (!fix) return;
      targetFile(source, fix);
      check = loadCheck(checkPath, run('git', ['rev-parse', '--show-toplevel']).trimEnd());
      try {
        preflightPublish(pin);
      } catch {
        throw new ReviewScopeError(
          'Repair refused. Verify the open PR, GitHub origin and that the head is not the default branch.',
        );
      }
    },
    original,
  );
  if (fix) options.repair = { path: fix, checkSha256: check.digest };
  if (original) {
    options.original = locate(pin);
    options.minutes = 30;
  }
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
      original
        ? 'Original Neon · ' + options.original.conversation.slice(-8)
        : fix
          ? 'Antigravity · fresh Gemini Neon (High)'
          : await ask('Which implementer session would you hand this to? (local label only)'),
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
      if (original && !isAstra(options.model))
        console.log(
          'Astra unavailable. Review and recheck will use your Codex default only if you approve.',
        );
      console.log(
        'Watch — read-only Codex ' +
          options.model +
          (original
            ? ' via ChatGPT. One review. Approve sending within '
            : ' via ChatGPT. Up to two turns from your plan for ') +
          (options.minutes ?? 15) +
          (original
            ? ' minutes of starting. Send approval starts one recheck window of ' + repairMinutes
            : '') +
          ' minutes. Keep this process and Mac awake.',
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
    if (fix) {
      console.log('One automatic repair on', fix, 'only. Important current-line findings only.');
      console.log(
        'Antigravity receives this file and those findings in one new Gemini Neon (High) session. Uses plan allowance.',
      );
      console.log(
        'Trusted local Node check runs with your account permissions. Never use code from the PR.',
        check.file,
        check.digest,
      );
      console.log(
        'If the check fails before and passes after, Hypher may push one direct child to',
        pin.headBranch,
        'and trigger repo automation. No merge or retry.',
      );
      console.log(
        'Automatic push covers one replacement on a cited line, up to 256 bytes combined. Wider changes require approval of the exact diff in this terminal or pause.',
      );
      console.log(
        'The terminal shows the exact change before any push. The private record keeps those lines until you delete it.',
      );
    } else if (original) {
      console.log(
        brief.implementer,
        'opened this PR. Review first. A separate confirmation is required to send findings and request one fix and push.',
      );
    } else
      console.log(
        'Assisted handoff to ' +
          brief.implementer +
          ' only. No sending, edits, GitHub writes or approvals.',
      );
    const confirmation = fix ? 'repair ' + pin.head : 'review';
    if (
      (await ask('Type ' + confirmation + ' to confirm the assignment and access.')) !==
      confirmation
    )
      return;
    if (!original) io.close();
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
    if (original && result.status === 'neon-ready') {
      const next = await handoff(store, result, ask, inspect);
      io.close();
      if (!next) return;
      show(next);
      if (next.status === 'waiting') return follow(store, next);
      process.exitCode = 1;
      return;
    }
    if (check && result.status === 'repair-ready') {
      const next = await repairOnce({
        store,
        row: result,
        source,
        inspect,
        check,
        progress: console.log,
      });
      if (next.status !== 'waiting') {
        show(next, 'unknown');
        process.exitCode = 1;
        return;
      }
      console.log(
        'Neon repair pushed ·',
        next.repair.head,
        '· waiting for GitHub and automatic recheck',
      );
      return follow(store, next);
    }
    if (['waiting', 'awaiting-ci'].includes(result.status)) return follow(store, result);
    if (result.status !== 'reviewed' || result.revision !== 'current') process.exitCode = 1;
  } finally {
    io.close();
  }
}

async function main([action, key, url, ...rest]) {
  if (action === 'repair' || [action, key, url, ...rest].includes('--repair')) {
    console.error(
      'Unscoped repair is unsupported. Use start --watch with explicit files, --neon-fix and --check.',
    );
    process.exitCode = 1;
    return;
  }
  const store = openStore(root);
  if (action === 'list' && key === '--pr' && url && !rest.length) {
    const { pin, paths } = listPaths(url);
    console.log(pin.repo, '#' + pin.number, pin.head, paths.length + ' changed paths');
    for (const path of paths) console.log(path);
    return;
  }
  if (action === 'start' && key === '--pr' && url) {
    const paths = [];
    let watching = false,
      original = false,
      fix,
      checkPath;
    while (rest.length) {
      const flag = rest.shift();
      if (flag === '--original-neon') {
        if (original) throw new ReviewScopeError('Unknown or repeated review option.');
        original = true;
        continue;
      }
      if (flag === '--watch' && !watching) {
        watching = true;
        continue;
      }
      const value = rest.shift();
      if (!value || value.startsWith('--')) throw new ReviewScopeError('Missing argument.');
      if (flag === '--file') paths.push(value);
      else if (flag === '--neon-fix' && !fix) fix = value;
      else if (flag === '--check' && !checkPath) checkPath = value;
      else throw new ReviewScopeError('Unknown or repeated review option.');
    }
    if ((fix || checkPath) && !(watching && checkPath && paths.includes(fix)))
      throw new ReviewScopeError(
        'A repair needs --watch, --file, --neon-fix for one selected file and --check.',
      );
    if (original && (!watching || !paths.length || fix || checkPath))
      throw new ReviewScopeError(
        'Original Neon needs --watch and explicit --file paths. Do not mix with automatic repair.',
      );
    return begin(store, url, {
      watching,
      paths: paths.length ? paths : undefined,
      fix,
      checkPath,
      original,
    });
  }
  if (key && url === undefined) {
    if (action === 'status') {
      const r = resample(store.get(key), ci);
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
    'Use list --pr URL, start --pr URL [--watch] [--file PATH ...] [--original-neon | --neon-fix PATH --check FILE], status <id>, continue <id>, cancel <id> or delete <id>.',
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
