import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { assignment, freshness } from './review.mjs';
import { checkScope, rejectScope } from './pages.mjs';
import { isSupportedText, safePath } from './source.mjs';
import { proposeNeon } from './neon.mjs';
import { buildCandidate, publish } from './publish.mjs';

// The operator supplies a trusted, standalone check outside the target checkout.
// Freeze it BEFORE consent. Neither the PR nor either model can choose a command.
export function loadCheck(path, checkout = process.cwd()) {
  try {
    assert.ok(isAbsolute(path) && path.endsWith('.mjs'));
    const file = realpathSync(path);
    assert.ok(file.endsWith('.mjs'));
    const stat = lstatSync(file);
    assert.ok(!file.startsWith(realpathSync(checkout) + sep));
    assert.ok(stat.nlink === 1 && !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(file));
    assert.ok(
      stat.isFile() && stat.uid === process.getuid() && !(stat.mode & 0o022) && stat.size <= 32768,
    );
    const program = readFileSync(file, 'utf8');
    const digest = createHash('sha256').update(program).digest('hex');
    return {
      file,
      digest,
      run(content) {
        const cwd = mkdtempSync(join(tmpdir(), 'hypher-check-'));
        try {
          const result = spawnSync(process.execPath, ['--input-type=module', '--eval', program], {
            cwd,
            env: {},
            input: content,
            encoding: 'utf8',
            timeout: 15000,
            maxBuffer: 4096,
            killSignal: 'SIGKILL',
          });
          assert.ok(!result.error && result.status === 0 && !result.stderr);
          const verdict = result.stdout.trim();
          assert.ok(verdict === 'PASS' || verdict === 'FAIL');
          return verdict;
        } finally {
          rmSync(cwd, { recursive: true, force: true });
        }
      },
    };
  } catch {
    rejectScope('Choose an absolute, trusted, owner-controlled .mjs check outside the checkout.');
  }
}

// Live pilot deliberately excludes workflows, configuration, scripts and tests.
export function targetFile(source, path) {
  const file = source.files.find((f) => f.path === path);
  if (file?.executable) rejectScope('Repair requires a regular, non-executable source file.');
  if (
    !file?.after ||
    !safePath(path) ||
    !/^(?:src|lib|app|components)\/(?:[\w-]+\/)*[\w-]+\.(?:tsx?|jsx?|css)$/.test(path) ||
    /(?:^|\/)(?:__tests__|tests?|scripts|fixtures|node_modules)\//i.test(path)
  ) {
    rejectScope('Select one existing application source file in the approved review.');
  }
  return { path, after: file.after };
}

// Apply all edits against the original text, never an earlier replacement.
function replace(file, edits, findings) {
  assert.ok(Array.isArray(edits) && edits.length >= 1 && edits.length <= 4);
  const original = file.after;
  let budget = 25;
  let automatic = edits.length === 1;
  const spans = edits
    .map(({ path, before, after }) => {
      assert.ok(
        path === file.path &&
          typeof before === 'string' &&
          before.trim() &&
          typeof after === 'string' &&
          before !== after,
      );
      const bytes = Buffer.byteLength(before) + Buffer.byteLength(after);
      assert.ok(bytes <= 8192);
      const start = original.indexOf(before);
      assert.ok(start >= 0 && original.lastIndexOf(before) === start);
      const line = original.slice(0, start).split('\n').length;
      // Check the whole removed AND inserted span. A multiline replacement
      // starting on a finding can also change an unrelated line much later.
      const lines = Math.max(before.split('\n').length, after.split('\n').length);
      automatic &&=
        lines === 1 &&
        bytes <= 256 &&
        findings.some((f) => f.line === line) &&
        !/[\r\p{Cf}]/u.test(before + after);
      budget -= lines;
      assert.ok(budget >= 0);
      return { start, end: start + before.length, after };
    })
    .sort((a, b) => a.start - b.start);
  let cursor = 0,
    next = '';
  for (const s of spans) {
    assert.ok(s.start >= cursor);
    next += original.slice(cursor, s.start) + s.after;
    cursor = s.end;
  }
  next += original.slice(cursor);
  assert.ok(next.trim() && next !== original && Buffer.from(next).toString() === next);
  assert.ok(isSupportedText(next));
  return {
    change: Object.freeze({ path: file.path, before: original, after: next }),
    spans,
    automatic,
  };
}

// Show complete affected lines from the exact strings the publisher will hash.
// Escape control characters, line endings and non-ASCII text for the terminal.
function diffLines(text, sign) {
  return (text.match(/[^\n]*\n|[^\n]+$/g) ?? []).map(
    (line) =>
      sign +
      ' ' +
      JSON.stringify(line).replace(
        /[^\x20-\x7e]/g,
        (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'),
      ),
  );
}

function exactDiff({ path, before, after }, spans) {
  const groups = [];
  for (const edit of spans) {
    const start = edit.start ? before.lastIndexOf('\n', edit.start - 1) + 1 : 0;
    const newline = before.indexOf('\n', edit.end);
    const end = newline === -1 ? before.length : newline + 1;
    const delta = edit.after.length - (edit.end - edit.start);
    const last = groups.at(-1);
    if (last && start < last.end) {
      last.end = end;
      last.delta += delta;
    } else groups.push({ start, end, delta });
  }
  const lines = ['--- a/' + path, '+++ b/' + path];
  let offset = 0;
  for (const { start, end, delta } of groups) {
    const left = before.slice(0, start).split('\n').length;
    const right = after.slice(0, start + offset).split('\n').length;
    const minus = diffLines(before.slice(start, end), '-');
    const plus = diffLines(after.slice(start + offset, end + offset + delta), '+');
    lines.push(`@@ -${left},${minus.length} +${right},${plus.length} @@`, ...minus, ...plus);
    offset += delta;
  }
  return lines.join('\n');
}

async function approveDiff({ input, output, active, id, pin, change, diff }) {
  assert.ok(input.isTTY && output.isTTY && active());
  const digest = createHash('sha256')
    .update(JSON.stringify([id, pin, change.path, change.before, change.after]))
    .digest('hex');
  const phrase = 'approve ' + digest.slice(0, 12);
  const io = createInterface({ input, terminal: false });
  const timer = setInterval(() => {
    try {
      if (active()) return;
    } catch {
      /* Lost the private grant. */
    }
    io.close();
  }, 250);
  try {
    const answers = io[Symbol.asyncIterator]();
    output.write(
      [
        'Outside automatic limits. Review the exact change below (JSON-escaped lines).',
        pin.repo + ' #' + pin.number + ' · ' + pin.headBranch + ' at ' + pin.head,
        diff,
        'Type ' + phrase + ' to push only this diff, or press Enter to decline. ',
      ].join('\n'),
    );
    const answer = await answers.next();
    assert.ok(!answer.done && answer.value === phrase && active());
    return digest;
  } finally {
    clearInterval(timer);
    io.close();
  }
}

export async function repairOnce({
  store,
  row,
  source,
  inspect,
  check,
  propose = proposeNeon,
  build = buildCandidate,
  push = publish,
  progress = () => {},
  input = process.stdin,
  output = process.stdout,
}) {
  const { id, pin } = row;
  const grant = row.watch?.repair;
  assert.ok(grant && row.delivery === 'neon' && row.status === 'repair-ready' && !row.repair);
  assert.equal(assignment(row), row.assignment);
  assert.equal(grant.checkSha256, check.digest);
  // A crash consumes the attempt. Continue can only poll after a confirmed push.
  let repair = { state: 'claimed' };
  const held = store.update(id, 'repair-ready', { status: 'repairing', owner: 'Hypher', repair });
  const active = () => {
    const now = store.get(id);
    return (
      now.status === 'repairing' &&
      Date.now() < row.expires &&
      now.expires === row.expires &&
      now.assignment === row.assignment &&
      assignment(now) === row.assignment
    );
  };
  const requireCurrent = () => {
    assert.ok(active() && freshness(row, inspect) === 'current' && active());
  };
  let reason = 'The repair grant, PR revision or approved finding no longer matches.';
  try {
    assert.equal(assignment(held), row.assignment);
    requireCurrent();
    assert.deepEqual(
      source.files.map((f) => f.path),
      row.files,
    );
    const file = targetFile(source, grant.path);
    const findings = row.evidence.findings.filter(
      (f) => f.severity === 'important' && f.side === 'after' && f.path === file.path,
    );
    assert.ok(findings.length && row.turn && row.reviewer.thread);
    checkScope(pin, source);
    reason = 'Original file did not reproduce a failure in the approved check. No edit requested.';
    assert.equal(check.run(file.after), 'FAIL');
    requireCurrent();
    reason = 'Neon declined, was interrupted or returned an unconfirmed proposal. No push.';
    progress('Original failed the check. Requesting one scoped proposal from Neon.');
    const { session, edits } = await propose({
      pin,
      files: [file],
      findings,
      active,
      expires: row.expires,
    });
    requireCurrent();
    repair = { state: 'proposed', session, issues: findings.map((f) => f.id) };
    reason = 'Proposed edits were ambiguous, unsafe or outside the approved scope. No push.';
    const { change, spans, automatic } = replace(file, edits, findings);
    const files = source.files.map((f) =>
      f.path === file.path ? { ...f, after: change.after } : f,
    );
    checkScope(pin, { files }, true);
    reason = 'Proposed change failed the approved check. No push.';
    assert.equal(check.run(change.after), 'PASS');
    const diff = exactDiff(change, spans);
    if (automatic) {
      progress('Within automatic limits. Exact change (JSON-escaped lines):\n' + diff);
    } else {
      reason =
        'This proposal needs explicit approval of the exact diff in an interactive terminal. No push.';
      requireCurrent();
      const approvedDiff = await approveDiff({ input, output, active, id, pin, change, diff });
      repair = { ...repair, approvedDiff };
    }
    reason = 'Revision or verified Git tree changed. No push.';
    requireCurrent();
    const { head } = build({ pin, changes: [change] });
    requireCurrent();
    reason = 'Pre-push validation failed. No push.';
    push({
      pin,
      head,
      active,
      beforePush() {
        progress('Candidate passed. Attempting one guarded push to ' + pin.headBranch + '.');
        assert.ok(active());
        // Saved first, so an unconfirmed push still shows what was sent.
        const pending = { ...repair, head, diff, state: 'unconfirmed' };
        store.update(id, 'repairing', { repair: pending });
        repair = pending;
        reason = 'Push unconfirmed. Inspect the branch before any new action.';
      },
    });
    assert.equal(repair.state, 'unconfirmed');
    repair = { ...repair, state: 'pushed' };
    return store.update(id, 'repairing', { status: 'waiting', repair, revision: 'stale' });
  } catch {
    const current = store.get(id);
    if (current.status !== 'repairing') return current;
    return store.update(id, 'repairing', {
      status: 'paused',
      owner: 'builder',
      reason,
      revision: 'unknown',
      repair,
    });
  }
}
