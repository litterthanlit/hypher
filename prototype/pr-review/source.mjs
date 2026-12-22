import { findSecret } from '../../packages/hypher-cli/vendor/secretScan.mjs';
import { pageBytes, ReviewScopeError, Unreachable, rejectScope } from './pages.mjs';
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

export function repoFromOrigin(url) {
  const match =
    /^(?:git@github\.com:|(?:ssh:\/\/git@|https:\/\/)github\.com\/)([^/]+\/[^/]+?)(?:\.git)?$/i.exec(
      url,
    );
  if (!match || !repoPattern.test(match[1]) || match[1].split('/').some((s) => /\.git$/i.test(s)))
    return null;
  return match[1];
}

export function matchesOrigin(repo, url) {
  return repoFromOrigin(url)?.toLowerCase() === repo.toLowerCase();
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

const unverified =
  'Could not verify this PR. Check the URL, GitHub CLI access and the repository origin.';

export function inspect(url, run) {
  try {
    const { repo, number } = parsePr(url);
    let data;
    try {
      data = JSON.parse(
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
    } catch {
      throw new Unreachable(unverified);
    }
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
    rejectScope(unverified);
  }
}

export function safePath(path) {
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

// Snapshots, repairs and Git candidates use the same text rules. Allow tabs,
// LF and CRLF, but reject other C0/C1 controls and ambiguous line separators.
export function isSupportedText(value) {
  return (
    typeof value === 'string' &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029\uFFFD]|\r(?!\n)/.test(value)
  );
}

// A file addition or deletion has only one side, all of which changed.
function ranges(git, before, after, beforeContent, afterContent) {
  if (before === zero || after === zero) return null;
  const patch = git(
    'diff',
    '--no-relative',
    '--no-ext-diff',
    '--no-textconv',
    '--no-color',
    '--unified=0',
    '--inter-hunk-context=0',
    before,
    after,
    '--',
  );
  if (typeof patch !== 'string' || /\r(?!\n)|[\u2028\u2029]/.test(patch)) fail();
  const changed = { before: [], after: [] };
  // Keep the anchor of an insertion or deletion for surrounding context.
  // An empty interval can never be cited as a changed line.
  const interval = (start, count) =>
    count === 0 ? [start + 1, start] : [start, start + count - 1];
  const lines = (content) => content.match(/[^\n]*\n|[^\n]+$/g) || [];
  const versions = [lines(beforeContent), lines(afterContent)];
  const positions = [0, 0];
  const patchLines = patch.split('\n');
  let i = 0;
  while (i < patchLines.length && !patchLines[i].startsWith('@@')) i++;
  while (i < patchLines.length && patchLines[i].startsWith('@@')) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:.*)$/.exec(patchLines[i++]);
    if (!header) fail();
    const starts = [Number(header[1]), Number(header[3])];
    const counts = [Number(header[2] ?? 1), Number(header[4] ?? 1)];
    if (![...starts, ...counts].every(Number.isSafeInteger) || (!counts[0] && !counts[1])) fail();
    const offsets = starts.map((start, side) => (counts[side] ? start - 1 : start));
    for (let side = 0; side < 2; side++) {
      if (offsets[side] < positions[side] || offsets[side] + counts[side] > versions[side].length)
        fail();
    }
    const unchanged = offsets.map((offset, side) => versions[side].slice(positions[side], offset));
    if (
      unchanged[0].length !== unchanged[1].length ||
      unchanged[0].some((line, j) => line !== unchanged[1][j])
    )
      fail();
    const consumed = [0, 0];
    while (i < patchLines.length && (consumed[0] < counts[0] || consumed[1] < counts[1])) {
      const line = patchLines[i++];
      if (line === '\\ No newline at end of file') continue;
      const side = line[0] === '-' ? 0 : line[0] === '+' ? 1 : -1;
      if (
        side < 0 ||
        consumed[side] >= counts[side] ||
        line.slice(1) !== versions[side][offsets[side] + consumed[side]].replace(/\n$/, '')
      )
        fail();
      consumed[side]++;
    }
    if (patchLines[i] === '\\ No newline at end of file') i++;
    positions[0] = offsets[0] + counts[0];
    positions[1] = offsets[1] + counts[1];
    changed.before.push(interval(starts[0], counts[0]));
    changed.after.push(interval(starts[1], counts[1]));
  }
  if (!changed.before.length)
    rejectScope('No readable change lines. Split out binary or permission-only changes.');
  if (i !== patchLines.length - 1 || patchLines[i] !== '') fail();
  const tail = versions.map((version, side) => version.slice(positions[side]));
  if (tail[0].length !== tail[1].length || tail[0].some((line, j) => line !== tail[1][j])) fail();
  return changed;
}

// Enumerate and check the whole diff before returning any names or reading blobs.
// Git's raw output has a separate 2 MiB limit in the local runner.
function manifest(pin, run) {
  try {
    if (!validPin(pin) || findSecret(JSON.stringify(pin))) fail();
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
      '--no-relative',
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
    if (parts.length > 2 * 4096)
      rejectScope('More than 4,096 paths changed. Split this PR before review.');
    const entries = [];
    const seen = new Set();
    for (let i = 0; i < parts.length; i += 2) {
      const m = /^:(\d{6}) (\d{6}) ([0-9a-f]{40}) ([0-9a-f]{40}) ([AMD])$/.exec(parts[i]);
      const path = parts[i + 1];
      if (!safePath(path) || findSecret(path))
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
      entries.push({ path, before, after, newMode });
    }
    return { ancestor, entries };
  } catch (error) {
    if (error instanceof ReviewScopeError) throw error;
    rejectScope('Git could not read this change safely. Check the fetched history and file types.');
  }
}

export function changedPaths(pin, run) {
  const { ancestor, entries } = manifest(pin, run);
  return { ancestor, paths: entries.map(({ path }) => path) };
}

export function snapshot(pin, run, paths = undefined, allowRestored = false) {
  try {
    const { ancestor, entries } = manifest(pin, run);
    const git = (...args) => run('git', ['--no-replace-objects', ...args]);
    let selected = entries;
    if (paths !== undefined) {
      if (
        !Array.isArray(paths) ||
        !paths.length ||
        paths.length > maxFiles ||
        new Set(paths).size !== paths.length ||
        !Array.from(paths).every(safePath)
      )
        rejectScope('Choose 1 to 32 distinct, literal changed paths.');
      const byName = new Map(entries.map((entry) => [entry.path, entry]));
      selected = paths.map((path) => byName.get(path)).filter(Boolean);
      if (!allowRestored && selected.length !== paths.length)
        rejectScope('A selected path is missing from this PR. Check the changed paths.');
    } else if (entries.length > maxFiles) {
      rejectScope(
        'More than ' +
          maxFiles +
          ' files changed. Select specific paths or split this PR before review.',
      );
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
      if (!isSupportedText(content) || Buffer.byteLength(content) !== size)
        rejectScope('Binary or unsupported text detected. Review text-only changes.');
      if (content.split('\n').some((line) => Buffer.byteLength(line) > pageBytes))
        rejectScope('One line exceeds 32,000 bytes. Split long lines or remove generated files.');
      return content;
    };
    return {
      ancestor,
      ...(paths !== undefined &&
        !allowRestored && {
          selection: { total: entries.length, selected: selected.length },
        }),
      files: selected.map(({ path, before, after, newMode }) => {
        const beforeContent = read(before);
        const afterContent = read(after);
        return {
          path,
          ...(newMode === '100755' && { executable: true }),
          before: beforeContent,
          after: afterContent,
          changed: ranges(git, before, after, beforeContent, afterContent),
        };
      }),
    };
  } catch (error) {
    if (error instanceof ReviewScopeError) throw error;
    rejectScope('Git could not read this change safely. Check the fetched history and file types.');
  }
}
