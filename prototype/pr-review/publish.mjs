import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { matchesOrigin, maxFiles, safePath, validPin } from './source.mjs';

const candidates = new Map();

function check(condition) {
  if (!condition) throw Error();
}

function run(cmd, args, input, env) {
  return execFileSync(cmd, args, {
    input,
    encoding: 'utf8',
    timeout: 30000,
    stdio: ['pipe', 'pipe', 'ignore'],
    env: {
      ...process.env,
      ...env,
      LC_ALL: 'C',
      GH_PROMPT_DISABLED: '1',
      GIT_NO_LAZY_FETCH: '1',
      GIT_TERMINAL_PROMPT: '0',
    },
  });
}

function git(args, input, env) {
  return run(
    'git',
    [
      '--no-replace-objects',
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.splitIndex=false',
      ...args,
    ],
    input,
    env,
  );
}

function text(value) {
  return (
    typeof value === 'string' &&
    Buffer.byteLength(value) <= 512 * 1024 &&
    Buffer.from(value).toString() === value &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u2028\u2029\uFFFD]|\r(?!\n)/.test(value)
  );
}

function writeCandidate(pin, changes, env) {
  check(validPin(pin) && pin.headBranch !== pin.baseBranch);
  check(Array.isArray(changes) && changes.length && changes.length <= maxFiles);
  check(git(['cat-file', '-t', pin.head]) === 'commit\n');
  git(['read-tree', pin.head], undefined, env);
  const expected = new Map();
  let updates = '';
  for (const { path, before, after } of changes) {
    check(safePath(path) && !expected.has(path) && text(before) && text(after) && before !== after);
    const old = git(['hash-object', '--stdin'], before).trim();
    const next = git(['hash-object', '-w', '--stdin'], after).trim();
    expected.set(path, `:100644 100644 ${old} ${next} M`);
    updates += `100644 ${next}\t${path}\0`;
  }
  git(['update-index', '-z', '--index-info'], updates, env);
  const tree = git(['write-tree'], undefined, env).trim();
  // Compare full tree IDs and modes for every delta, including unexpected paths.
  const raw = git([
    'diff-tree',
    '--no-relative',
    '--no-commit-id',
    '-r',
    '--raw',
    '-z',
    '--no-renames',
    '--no-abbrev',
    '--no-ext-diff',
    '--no-textconv',
    '--ignore-submodules=none',
    pin.head,
    tree,
    '--',
  ]).split('\0');
  check(raw.pop() === '' && raw.length === expected.size * 2);
  for (let i = 0; i < raw.length; i += 2) {
    check(expected.get(raw[i + 1]) === raw[i]);
    expected.delete(raw[i + 1]);
  }
  const message =
    'Apply scoped Neon review fixes\n\nVerified: checked original blobs, replacement blobs, file modes and exact changed paths before push.\n';
  const head = git(['commit-tree', tree, '-p', pin.head], message).trim();
  check(/^[0-9a-f]{40}$/.test(head));
  check(git(['cat-file', 'commit', head]).startsWith(`tree ${tree}\nparent ${pin.head}\nauthor `));
  candidates.set(head, { pin: { ...pin }, cwd: process.cwd() });
  return { head };
}

export function buildCandidate({ pin, changes }) {
  try {
    const dir = mkdtempSync(join(tmpdir(), 'hypher-index-'));
    try {
      return writeCandidate(pin, changes, {
        GIT_INDEX_FILE: join(dir, 'index'),
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    throw Error('Could not verify the exact repair against the pinned Git tree.');
  }
}

function destination(repo) {
  const fetch = git(['remote', 'get-url', '--all', 'origin']).slice(0, -1);
  const push = git(['remote', 'get-url', '--push', '--all', 'origin']).slice(0, -1);
  check(matchesOrigin(repo, fetch) && matchesOrigin(repo, push));
  // Passing a literal destination avoids mirror/refspec and tracking updates.
  // Reject secondary URL rewrites or a remote named after the literal URL.
  const entries = git(['config', '--null', '--get-regexp', '^(remote|url)\\.']).split('\0');
  for (const entry of entries) {
    const key = entry.split('\n', 1)[0];
    const value = entry.slice(key.length + 1);
    if (/^remote\.origin\.(push)?url$/.test(key)) check(matchesOrigin(repo, value));
    if (/^url\..*\.(push)?insteadof$/i.test(key)) check(!push.startsWith(value));
    check(!key.startsWith('remote.' + push + '.'));
  }
  return push;
}

function checkPull(pin) {
  const pr = JSON.parse(
    run('gh', ['api', '--hostname', 'github.com', `repos/${pin.repo}/pulls/${pin.number}`]),
  );
  check(pr.number === pin.number && pr.state === 'open');
  for (const side of ['base', 'head']) {
    const { sha, ref, repo } = pr[side];
    check(
      sha === pin[side] &&
        ref === pin[side + 'Branch'] &&
        repo.full_name.toLowerCase() === pin.repo.toLowerCase(),
    );
    check(
      typeof repo.default_branch === 'string' &&
        repo.default_branch &&
        repo.default_branch !== pin.headBranch,
    );
  }
}

// Run before contacting either model, then again at the actual push boundary.
export function preflightPublish(pin) {
  check(validPin(pin) && pin.headBranch !== pin.baseBranch);
  checkPull(pin);
  return destination(pin.repo);
}

export function publish({ pin, head, active, beforePush }) {
  try {
    const candidate = candidates.get(head);
    candidates.delete(head);
    check(candidate?.cwd === process.cwd() && validPin(pin));
    check(
      ['repo', 'number', 'head', 'base', 'headBranch', 'baseBranch'].every(
        (k) => candidate.pin[k] === pin[k],
      ),
    );
    const url = preflightPublish(pin);
    const ref = 'refs/heads/' + pin.headBranch;
    const spec = head + ':' + ref;
    const lease = '--force-with-lease=' + ref + ':' + pin.head;
    check(active() === true);
    beforePush?.();
    const output = git([
      '-c',
      'push.pushOption=',
      'push',
      '--porcelain',
      '--no-verify',
      '--no-follow-tags',
      '--no-recurse-submodules',
      '--no-signed',
      lease,
      url,
      spec,
    ]);
    const statuses = output.split('\n').filter((line) => line[1] === '\t');
    check(statuses.length === 1 && statuses[0].startsWith(' \t' + spec + '\t'));
  } catch {
    throw Error('Repair push not confirmed. Check the PR before any further action.');
  }
}
