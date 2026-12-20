import { pageBytes, ReviewScopeError, rejectScope } from './scope.mjs';
export const maxFiles = 32;
const oid = (value) =>
  typeof value === 'string' && /^[0-9a-f]{40}$/.test(value) && !/^0+$/.test(value);
const zero = '0'.repeat(40);
const fail = () => {
  throw new Error('Unable to inspect PR safely');
};
const repoPart = '[A-Za-z0-9_][A-Za-z0-9_.-]*';
const repoPattern = new RegExp(`^${repoPart}/${repoPart}$`);

export function parsePr(url) {
  if (typeof url !== 'string') return fail();
  const match = new RegExp(
    `^https://github\\.com/(${repoPart}/${repoPart})/pull/([1-9][0-9]*)$`,
  ).exec(url);
  if (!match || match[1].split('/').some((s) => s === '.' || s === '..' || s.endsWith('.git')))
    return fail();
  const number = Number(match[2]);
  if (!Number.isSafeInteger(number)) return fail();
  return { repo: match[1], number };
}

function branch(value) {
  return (
    typeof value === 'string' &&
    value.length <= 255 &&
    /^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(value) &&
    !value.includes('..') &&
    !value.includes('//') &&
    !value.includes('@{') &&
    !value.endsWith('/') &&
    !value.endsWith('.') &&
    value.split('/').every((s) => !s.startsWith('.') && !s.endsWith('.lock'))
  );
}

export function matchesOrigin(repo, url) {
  return ['git@github.com:' + repo, 'https://github.com/' + repo].some(
    (base) => url === base || url === base + '.git',
  );
}

export function validPin(pin) {
  return (
    pin &&
    typeof pin.repo === 'string' &&
    repoPattern.test(pin.repo) &&
    !pin.repo.split('/').some((s) => s.endsWith('.git')) &&
    Number.isSafeInteger(pin.number) &&
    pin.number > 0 &&
    branch(pin.baseBranch) &&
    branch(pin.headBranch) &&
    oid(pin.base) &&
    oid(pin.head)
  );
}

export function inspect(url, run) {
  try {
    const { repo, number } = parsePr(url);
    const data = JSON.parse(
      run('gh', [
        'pr',
        'view',
        String(number),
        '--repo',
        repo,
        '--json',
        'number,state,isCrossRepository,baseRefName,headRefName,baseRefOid,headRefOid',
      ]),
    );
    if (data.state !== 'OPEN') rejectScope('Choose an open pull request.');
    if (data.isCrossRepository !== false)
      rejectScope('Choose a PR from this repository. Forks are unsupported.');
    if (
      data.number !== number ||
      !branch(data.baseRefName) ||
      !branch(data.headRefName) ||
      !oid(data.baseRefOid) ||
      !oid(data.headRefOid)
    )
      fail();
    const origin = run('git', [
      '--no-replace-objects',
      'config',
      '--get',
      'remote.origin.url',
    ]).trim();
    if (!matchesOrigin(repo, origin))
      rejectScope('Choose the checkout whose GitHub origin matches this PR.');
    return {
      repo,
      number,
      baseBranch: data.baseRefName,
      headBranch: data.headRefName,
      base: data.baseRefOid,
      head: data.headRefOid,
    };
  } catch (error) {
    if (error instanceof ReviewScopeError) throw error;
    rejectScope(
      'Could not verify this PR. Check the URL, GitHub CLI access and the repository origin.',
    );
  }
}

function safePath(path) {
  if (typeof path !== 'string' || path.length > 1024 || !/^[A-Za-z0-9_./@+()[\]-]+$/.test(path))
    return false;
  return path
    .split('/')
    .every(
      (part) =>
        part &&
        part !== '.' &&
        part !== '..' &&
        !/^\.env(?:\.|$)/i.test(part) &&
        !/^\.git(?:\.|$)/i.test(part) &&
        !/\.(?:pem|key|p12|pfx|keystore)$/i.test(part) &&
        !/^(?:id_rsa|id_dsa|id_ecdsa|id_ed25519)(?:\.|$)/i.test(part),
    );
}

// A file addition or deletion has only one side, all of which changed.
function ranges(git, before, after) {
  if (before === zero || after === zero) return null;
  const patch = git(
    'diff',
    '--no-ext-diff',
    '--no-textconv',
    '--no-color',
    '--unified=0',
    '--inter-hunk-context=0',
    before,
    after,
    '--',
  );
  const changed = { before: [], after: [] };
  // Keep the anchor of an insertion or deletion for surrounding context.
  // An empty interval can never be cited as a changed line.
  const interval = (start, count) =>
    count === 0 ? [start + 1, start] : [start, start + count - 1];
  for (const [, old, n = '1', next, m = '1'] of patch.matchAll(
    /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm,
  )) {
    changed.before.push(interval(+old, +n));
    changed.after.push(interval(+next, +m));
  }
  if (!changed.before.length)
    rejectScope('No readable change lines. Split out binary or permission-only changes.');
  return changed;
}

export function snapshot(pin, run) {
  try {
    if (!validPin(pin)) fail();
    const git = (...args) => run('git', ['--no-replace-objects', ...args]);
    let ancestor;
    try {
      ancestor = git('merge-base', pin.base, pin.head).trim();
    } catch {
      rejectScope('No common Git history found. Fetch the full history and try again.');
    }
    if (!oid(ancestor)) fail();
    const raw = git(
      'diff',
      '--raw',
      '-z',
      '--no-renames',
      '--no-abbrev',
      '--no-ext-diff',
      '--no-textconv',
      '--ignore-submodules=none',
      ancestor,
      pin.head,
      '--',
    );
    if (typeof raw !== 'string' || (raw && !raw.endsWith('\0'))) fail();
    const parts = raw ? raw.slice(0, -1).split('\0') : [];
    if (parts.length % 2) fail();
    if (parts.length > 2 * maxFiles)
      rejectScope('More than ' + maxFiles + ' files changed. Split this PR before review.');
    const entries = [];
    const seen = new Set();
    for (let i = 0; i < parts.length; i += 2) {
      const m = /^:(\d{6}) (\d{6}) ([0-9a-f]{40}) ([0-9a-f]{40}) ([AMD])$/.exec(parts[i]);
      const path = parts[i + 1];
      if (!safePath(path))
        rejectScope('A file has a sensitive or unsupported path. Remove it from the PR.');
      if (!m || seen.has(path)) fail();
      seen.add(path);
      const [, oldMode, newMode, before, after, status] = m;
      if (
        !['000000', '100644', '100755'].includes(oldMode) ||
        !['000000', '100644', '100755'].includes(newMode) ||
        (oldMode === '000000') !== (before === zero) ||
        (newMode === '000000') !== (after === zero) ||
        (status === 'A' && (oldMode !== '000000' || newMode === '000000')) ||
        (status === 'D' && (oldMode === '000000' || newMode !== '000000')) ||
        (status === 'M' && (oldMode === '000000' || newMode === '000000'))
      )
        rejectScope('Unsupported Git file type. Exclude symlinks, submodules and special files.');
      entries.push({ path, before, after });
    }
    let total = 0;
    const read = (hash) => {
      if (hash === zero) return null;
      const sizeText = git('cat-file', '-s', hash).trim();
      if (!/^(0|[1-9][0-9]*)$/.test(sizeText)) fail();
      const size = Number(sizeText);
      if (!Number.isSafeInteger(size) || size > 512 * 1024)
        rejectScope('A file exceeds 512 KiB. Split it before review.');
      if ((total += size) > 2 * 1024 * 1024)
        rejectScope('Combined file versions exceed 2 MiB. Split this PR before review.');
      const content = git('cat-file', 'blob', hash);
      if (
        typeof content !== 'string' ||
        Buffer.byteLength(content) !== size ||
        /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\uFFFD]/.test(content)
      )
        rejectScope('Binary or unsupported text detected. Review text-only changes.');
      if (content.split('\n').some((line) => Buffer.byteLength(line) > pageBytes))
        rejectScope('One line exceeds 32,000 bytes. Split long lines or remove generated files.');
      return content;
    };
    return {
      ancestor,
      files: entries.map(({ path, before, after }) => ({
        path,
        before: read(before),
        after: read(after),
        changed: ranges(git, before, after),
      })),
    };
  } catch (error) {
    if (error instanceof ReviewScopeError) throw error;
    rejectScope('Git could not read this change safely. Check the fetched history and file types.');
  }
}
