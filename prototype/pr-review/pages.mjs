import { findSecret } from '../../packages/hypher-cli/vendor/secretScan.mjs';
import { pageBytes, rejectScope } from './scope.mjs';

const maxPages = 6;
const context = 3;

export function changedLine(file, side, line) {
  return (
    file.before === null ||
    file.after === null ||
    file.changed[side].some(([lo, hi]) => lo <= line && line <= hi)
  );
}

export function snapshotText(files) {
  return JSON.stringify(
    files.map((file) => {
      const numbered = (side) =>
        file[side] === null
          ? null
          : file[side]
              .replace(/\n$/, '')
              .split('\n')
              .map((s, i) => (changedLine(file, side, i + 1) ? '*' : ' ') + (i + 1) + ' ' + s)
              .join('\n');
      return { path: file.path, before: numbered('before'), after: numbered('after') };
    }),
  );
}

export function currentText(files) {
  return JSON.stringify(
    files.map(({ path, after }) => ({
      path,
      after:
        after === null
          ? null
          : after
              .replace(/\n$/, '')
              .split('\n')
              .map((line, i) => i + 1 + ' ' + line)
              .join('\n'),
    })),
  );
}

// Never split a line, renumber a file or move a citation. For a recheck the
// reviewer needs the entire current side, including restored lines.
function* linesFor(file, side, recheck) {
  if (file[side] === null) {
    yield '(absent)';
    return;
  }
  const ranges = recheck ? null : file.changed?.[side];
  let index = 0;
  let mark = 0;
  for (const [i, text] of file[side].replace(/\n$/, '').split('\n').entries()) {
    const n = i + 1;
    if (recheck) {
      yield n + ' ' + text;
      continue;
    }
    let changed = true;
    if (ranges) {
      while (index < ranges.length && n > ranges[index][1] + context) index++;
      if (index === ranges.length || n < ranges[index][0] - context) continue;
      while (mark < ranges.length && n > ranges[mark][1]) mark++;
      changed = mark < ranges.length && ranges[mark][0] <= n;
    }
    yield (changed ? '*' : ' ') + n + ' ' + text;
  }
}

function paginate(files, recheck) {
  const pages = [];
  let page = '',
    bytes = 0;
  for (const [i, file] of files.entries()) {
    for (const side of recheck ? ['after'] : ['before', 'after']) {
      const header = 'File ' + (i + 1) + ' ' + side + ' ' + file.path + '\n';
      let prefix = header;
      for (const line of linesFor(file, side, recheck)) {
        const row = line + '\n';
        if (!page || bytes + Buffer.byteLength(prefix + row) > pageBytes) {
          if (page) pages.push(page);
          if (pages.length >= maxPages)
            rejectScope('Review exceeds six pages of 32,000 bytes. Split this PR before review.');
          page = 'Page ' + (pages.length + 1) + '\n';
          bytes = Buffer.byteLength(page);
          prefix = header;
        }
        bytes += Buffer.byteLength(prefix + row);
        if (bytes > pageBytes)
          rejectScope(
            'One line exceeds the review page size. Split long lines or remove generated files.',
          );
        page += prefix + row;
        prefix = '';
      }
    }
  }
  pages.push(page);
  return pages;
}

export function checkScope(pin, source, recheck = false) {
  const { files } = source;
  if (!files.length) rejectScope('This PR has no text changes to review.');
  // Screen both original sides even when only nearby lines will be shared.
  if (
    findSecret(JSON.stringify(pin)) ||
    files.some((f) => [f.path, f.before, f.after].some((v) => v && findSecret(v)))
  )
    rejectScope('Possible secret detected. Remove sensitive content before review.');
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
  return { mode: recheck ? 'current' : 'changes', pages: paginate(files, recheck) };
}

export function scopeLabel({ mode, pages }) {
  const coverage =
    mode === 'changes'
      ? 'All changed lines with up to three lines of nearby context. Other lines excluded.'
      : 'Full before and after text of the listed files.';
  return coverage + ' ' + pages.length + (pages.length === 1 ? ' page.' : ' pages.');
}
