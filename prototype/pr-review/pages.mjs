import { findSecret } from '../../packages/hypher-cli/vendor/secretScan.mjs';

export const pageBytes = 32000;
export class ReviewScopeError extends Error {
  name = 'ReviewScopeError';
}
// GitHub gave no answer, so nothing is known about the PR. Safe to ask again.
export class Unreachable extends ReviewScopeError {}

// Only safe diagnostics cross the CLI and Swift error boundaries.
export function rejectScope(message) {
  throw new ReviewScopeError(message);
}

const maxPages = 6;
const context = 3;

export function changedLine(file, side, line) {
  return (
    file.before === null ||
    file.after === null ||
    file.changed[side].some(([lo, hi]) => lo <= line && line <= hi)
  );
}

function numbered(file, side, current) {
  if (!file[side]) return file[side];
  return [...linesFor(file, side, current, true)].join('\n');
}

export function snapshotText(files) {
  return JSON.stringify(
    files.map((file) => ({
      path: file.path,
      before: numbered(file, 'before', false),
      after: numbered(file, 'after', false),
    })),
  );
}

export function currentText(files) {
  return JSON.stringify(
    files.map((file) => ({ path: file.path, after: numbered(file, 'after', true) })),
  );
}

// Never split a line, renumber a file or move a citation. For a recheck the
// reviewer needs the entire current side, including restored lines.
function* linesFor(file, side, recheck, full = false) {
  if (file[side] === null) {
    yield '(absent)';
    return;
  }
  if (!file[side].length) {
    yield '(empty file)';
    return;
  }
  const ranges = recheck ? null : file.changed?.[side];
  let index = 0;
  let mark = 0;
  let last = 0;
  const lines = file[side].replace(/\n$/, '').split('\n');
  // Both cursors only advance. A malformed interval must never hide later edits.
  let previous = 0;
  for (const [lo, hi] of ranges ?? []) {
    if (
      !Number.isSafeInteger(lo) ||
      !Number.isSafeInteger(hi) ||
      lo <= previous ||
      hi < lo - 1 ||
      hi > lines.length
    )
      rejectScope('Inconsistent edit positions. Cannot confirm a complete review.');
    previous = hi;
  }
  for (const [i, text] of lines.entries()) {
    const n = i + 1;

    let changed = true;
    if (ranges) {
      while (index < ranges.length && n > ranges[index][1] + context) index++;
      if (!full && (index === ranges.length || n < ranges[index][0] - context)) continue;
      while (mark < ranges.length && n > ranges[mark][1]) mark++;
      changed = mark < ranges.length && ranges[mark][0] <= n;
    }
    yield (recheck ? '' : changed ? '*' : ' ') + n + ' ' + text;
    last = n;
  }
  // Only flag a missing terminator on a recheck if that property changed.
  if (
    last === lines.length &&
    !file[side].endsWith('\n') &&
    (!recheck || file.before?.endsWith('\n'))
  )
    yield '(no final newline)';
}

function paginate(files, mode) {
  const recheck = mode === 'current';
  const full = mode === 'full-pages';
  const pages = [];
  let overflow = false;
  let page = '',
    bytes = 0;
  for (const [i, file] of files.entries()) {
    for (const side of recheck ? ['after'] : ['before', 'after']) {
      const header = 'File ' + (i + 1) + ' ' + side + ' ' + file.path + '\n';
      const maxRowBytes = pageBytes - Buffer.byteLength('Page ' + maxPages + '\n' + header);
      let prefix = header;
      for (const line of linesFor(file, side, recheck, full)) {
        const row = line + '\n';
        // Even after overflow, validate every side and line before falling back.
        // Discard the full packet immediately; retain at most six pages.
        if (Buffer.byteLength(row) > maxRowBytes)
          rejectScope(
            'One line exceeds the review page size. Split long lines or remove generated files.',
          );
        if (overflow) continue;
        if (!page || bytes + Buffer.byteLength(prefix + row) > pageBytes) {
          if (page) pages.push(page);
          if (pages.length >= maxPages) {
            if (full) {
              overflow = true;
              pages.length = 0;
              page = '';
              continue;
            }
            rejectScope('Review exceeds six pages of 32,000 bytes. Split this PR before review.');
          }
          page = 'Page ' + (pages.length + 1) + '\n';
          bytes = Buffer.byteLength(page);
          prefix = header;
        }
        bytes += Buffer.byteLength(prefix + row);
        page += prefix + row;
        prefix = '';
      }
    }
  }
  if (overflow) return null;
  pages.push(page);
  return pages;
}

export function checkScope(pin, source, recheck = false) {
  const packet = buildPacket(pin, source, recheck);
  if (source.selection) packet.selection = source.selection;
  return packet;
}

function buildPacket(pin, source, recheck) {
  const { files } = source;
  if (!files.length) rejectScope('This PR has no text changes to review.');
  // Screen both original sides even when only nearby lines will be shared.
  if (findSecret(JSON.stringify(pin)) || files.some((f) => findSecret(f.path)))
    rejectScope('Possible secret in the PR metadata or file paths. Check the names before review.');
  for (const file of files) {
    for (const side of ['before', 'after']) {
      const body = file[side];
      const rule = body && findSecret(body);
      if (!rule) continue;
      const offset = rule.pattern.exec(body).index;
      const line = body.slice(0, offset).split('\n').length;
      const location = changedLine(file, side, line) ? 'changed' : 'unchanged';
      rejectScope(
        'Possible secret detected (' +
          rule.name +
          ') in ' +
          file.path +
          ':' +
          line +
          ' (' +
          side +
          ', ' +
          location +
          '). Check this file before review.',
      );
    }
  }
  const small =
    files.reduce(
      (total, f) => total + (recheck ? 0 : (f.before?.length ?? 0)) + (f.after?.length ?? 0),
      0,
    ) <= pageBytes;
  if (small) {
    const text = recheck ? currentText(files) : snapshotText(files);
    if (Buffer.byteLength(text) <= pageBytes)
      return { mode: recheck ? 'current' : 'full', pages: [text] };
  }
  if (recheck) return { mode: 'current', pages: paginate(files, 'current') };
  const pages = paginate(files, 'full-pages');
  if (pages) return { mode: 'full-pages', pages };
  return { mode: 'changes', pages: paginate(files, 'changes') };
}

function sizeLabel({ pages }) {
  const bytes = pages.reduce((total, page) => total + Buffer.byteLength(page), 0);
  return (
    pages.length +
    (pages.length === 1 ? ' page' : ' pages') +
    ' · ' +
    bytes.toLocaleString('en-US') +
    ' bytes'
  );
}

export function scopeLabel(packet) {
  const coverage = {
    changes: 'All changed lines with up to three lines of nearby context. Other lines excluded.',
    full: 'Full before and after text of the listed files.',
    'full-pages': 'Full before and after text of the listed files.',
    current: 'Full current text of the listed files.',
  };
  let prefix = '';
  if (packet.selection) {
    const { selected, total } = packet.selection;
    prefix = `Selected ${selected} of ${total} original PR paths. `;
    if (selected < total) prefix += 'Other paths excluded. ';
  }
  return prefix + coverage[packet.mode] + ' ' + sizeLabel(packet) + '.';
}

export function watchEstimate(pin, source) {
  try {
    const current = checkScope(pin, source, true);
    return (
      'Recheck uses full current files (now ' +
      sizeLabel(current) +
      '). Size may change. Limit ' +
      maxPages +
      ' × ' +
      pageBytes.toLocaleString('en-US') +
      ' bytes.'
    );
  } catch (error) {
    if (!(error instanceof ReviewScopeError)) throw error;
    rejectScope(
      'The current files exceed the recheck limit. Turn off Watch and use a one-time review.',
    );
  }
}
