// Offline capability rehearsal only. No user checkout, GitHub client or model access.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { openStore } from './store.mjs';
import { start, assignment } from './review.mjs';
import { snapshot } from './source.mjs';
import { recheckSource } from './revision.mjs';
import { poll } from './watch.mjs';
import { offer, claim, valid } from './permit.mjs';
import { createSandbox } from './sandbox.mjs';

const path = 'content/checkout.json';
const reviewer = 'fixture-reviewer';
const implementer = 'fixture-editor';
const limitation = 'Offline settings check only. No runtime, delivery or release verification.';
const ci = (pin) => ({ origin: 'fixture', head: pin.head, state: 'unknown' });

// The fixture reviewer reads the committed values itself. It never uses the
// editor's response as evidence, and checks both original issues every time.
function check(source) {
  assert.equal(source.files.length, 1);
  const file = source.files[0];
  assert.equal(file.path, path);
  const values = JSON.parse(file.after);
  return [
    {
      line: 2,
      ok: values.guest === true,
      reason: values.guest === true ? 'Guest checkout is enabled.' : 'Guest checkout is disabled.',
    },
    {
      line: 3,
      ok: values.expiryDays === 30,
      reason:
        values.expiryDays === 30 ? 'Expiry is 30 days.' : 'Expiry still differs from 30 days.',
    },
  ];
}

async function firstReview({ source, bind }) {
  bind(reviewer);
  const findings = check(source).map(({ ok, line, reason }, i) => {
    assert.equal(ok, false);
    return {
      file: 1,
      side: 'after',
      line,
      requirement: i + 1,
      severity: 'important',
      behavior: reason,
      reproduce: 'Inspect the committed checkout settings.',
    };
  });
  return { turn: 'initial', report: { findings, limitation } };
}

async function secondReview({ record, source, bind }) {
  assert.equal(record.turn, 'initial');
  bind(reviewer);
  const issues = check(source).map(({ ok, line, reason }, i) => ({
    id: record.evidence.findings[i].id,
    state: ok ? 'fixed' : 'open',
    file: 1,
    line,
    reason,
  }));
  return { turn: 'recheck', report: { issues, limitation } };
}

function describe(s) {
  return [
    'Offline trial only. Simulated PR and agents. No GitHub writes.',
    s.repo + ' #' + s.number + ' · ' + s.headBranch + ' → ' + s.baseBranch,
    'Head ' + s.head,
    'Base ' + s.base,
    s.issue + ' · Enable guest checkout only in ' + s.path,
    'F2 · Expiry is 365 days instead of 30. Leave it untouched.',
    'Editor ' + s.implementer + ' · read-only reviewer ' + s.reviewer,
    'Permitted check · ' + s.check,
    '1 edit · 1 update · 1 recheck · expires ' + new Date(s.expires).toISOString(),
  ].join('\n');
}

// Tests can supply an untrusted proposal. Only the fixture host owns Git.
export async function prepareDemo({ edit = () => ({ path, guest: true }) } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hypher-grant-')));
  let box;
  const dispose = () => {
    try {
      box?.dispose();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
  try {
    box = createSandbox();
    const store = openStore(root);
    const pin = box.inspect();
    const row = await start({
      pin,
      store,
      source: snapshot(pin, box.run),
      inspect: box.inspect,
      ci,
      brief: {
        request: 'Enable guest checkout.',
        constraints: 'Expiry must be 30 days.',
        implementer,
      },
      watch: { model: 'offline' },
      review: firstReview,
    });
    assert.equal(row.status, 'waiting');
    const scope = Object.freeze({
      ...pin,
      reviewId: row.id,
      issue: 'F1',
      path,
      check: 'checkout-contract',
      implementer,
      reviewer,
      expires: row.expires,
      edits: 1,
      updates: 1,
      rechecks: 1,
    });
    const grant = offer(store, scope);
    const currentScope = () => ({ ...scope, ...box.inspect() });
    const canUpdate = () => {
      const saved = store.get(row.id);
      return (
        saved.status === 'waiting' &&
        saved.owner === 'Hypher' &&
        assignment(saved) === row.assignment &&
        valid(store, grant.id, currentScope())
      );
    };
    const cancel = () => store.cancel(row.id);
    async function decide(answer) {
      if (answer !== grant.confirmation) {
        store.cancel(grant.id);
        return { ...cancel(), message: 'Cancelled. No repair attempted.' };
      }
      // Claim before asking for any work. A failure never frees the attempt.
      claim(store, grant.id, answer, currentScope());
      assert.ok(canUpdate());
      const proposal = await edit();
      assert.ok(canUpdate());
      const updated = box.apply(pin, proposal, canUpdate);
      const result = await poll({
        id: row.id,
        store,
        inspect: box.inspect,
        ci,
        recheck: secondReview,
        prepare: (a, b, paths) => {
          assert.deepEqual(b, updated);
          return recheckSource(a, b, paths, box.run);
        },
      });
      const message =
        result.status === 'cancelled'
          ? 'Local trial branch updated. Recheck cancelled. No verdict.'
          : 'Local trial branch updated.';
      return { ...result, updatedHead: updated.head, message };
    }
    return {
      scope,
      preview: describe(scope),
      confirmation: grant.confirmation,
      decide,
      cancel,
      inspect: box.inspect,
      advance: box.advance,
      dispose,
    };
  } catch {
    dispose();
    throw Error('Unable to prepare offline trial');
  }
}

async function main() {
  if (process.argv.length !== 2 || !process.stdin.isTTY) throw Error();
  const demo = await prepareDemo();
  const io = createInterface({ input: process.stdin, output: process.stdout });
  const stop = new AbortController();
  io.once('SIGINT', () => stop.abort());
  io.once('close', () => stop.abort());
  try {
    console.log(demo.preview);
    const choice = 'repair F1 ' + demo.confirmation.slice(-6);
    const answer = await io.question('Type ' + choice + ' to approve. Anything else cancels.\n> ', {
      signal: stop.signal,
    });
    const result = await demo.decide(answer === choice ? demo.confirmation : null);
    if (result.updatedHead) console.log('Local trial head ' + result.updatedHead);
    if (result.status === 'cancelled') return console.log(result.message);
    if (result.status !== 'checked') throw Error();
    for (const issue of result.recheck.issues)
      console.log(issue.id + ' · ' + issue.state + ' · ' + issue.reason);
    console.log(result.recheck.limitation);
    console.log('Stopped. Any further action needs the builder.');
  } finally {
    io.close();
    demo.dispose();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => {
    console.error(
      'Offline repair demo only. Run interactively with no arguments. No automatic retry.',
    );
    process.exitCode = 1;
  });
