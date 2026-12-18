#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { openStore } from './store.mjs';
import { inspect, snapshot } from './source.mjs';
import { briefFor, checkScope, start, freshness } from './review.mjs';
import { review } from './codex.mjs';

const run = (program, args) =>
  execFileSync(program, args, {
    encoding: 'utf8',
    timeout: 20000,
    maxBuffer: 512 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
    env: {
      ...process.env,
      GH_PROMPT_DISABLED: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_NO_LAZY_FETCH: '1',
    },
  });
const lookup = (url) => () => inspect(url, run);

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
  if (!evidence) return;
  console.log(
    revision === 'current' ? 'Current at last check' : 'HISTORICAL ONLY · PR revision ' + revision,
  );
  console.log('Static source review only · tests, CI and release unknown');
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
  if (revision === 'current')
    console.log('Next — inspect the result and decide whether to share a summary manually.');
}

async function begin(store, url) {
  const inspect = lookup(url);
  const pin = inspect();
  const source = snapshot(pin, run);
  checkScope(pin, source);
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
    console.log(
      'Reviewer — one fresh read-only Codex session with your ChatGPT sign-in. Uses plan allowance. Expires in 3 minutes.',
    );
    console.log(
      'OpenAI processes the request, constraints and full before/after text of these files. Only use non-sensitive work.',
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
      announce: (id) => console.log('\nRequested ' + id),
    });
    show(result);
    if (result.status !== 'reviewed' || result.revision !== 'current') process.exitCode = 1;
  } finally {
    io.close();
  }
}

async function main([action, key, url, ...rest]) {
  const store = openStore(join(homedir(), '.hypher', 'reviews'));
  if (action === 'start' && key === '--pr' && url && !rest.length) return begin(store, url);
  if (key && url === undefined) {
    if (action === 'status') {
      const r = store.get(key);
      const probe = lookup('https://github.com/' + r.pin.repo + '/pull/' + r.pin.number);
      return show(r, r.evidence ? freshness(r, probe) : r.revision);
    }
    if (action === 'cancel') return show(store.cancel(key));
    if (action === 'delete') {
      store.remove(key);
      console.log('Local record deleted.');
      return;
    }
  }
  console.error('Use start --pr <GitHub URL>, status <id>, cancel <id> or delete <id>.');
  process.exitCode = 1;
}
main(process.argv.slice(2)).catch(() => {
  console.error(
    'Stopped. Check the trusted origin, open PR, Git objects, small text-only scope, brief, access and record state. Check status before trying again.',
  );
  process.exitCode = 1;
});
