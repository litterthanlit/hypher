import { giftReport } from './report.mjs';

const repo = 'litterthanlit/hypher';
const marker = 'HYPHER_GIFT_V1';
const outcome = value => ['pass', 'fail', 'error'].includes(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) && !/^0+$/.test(value);

// Only the trusted host writes this line, after loadPair and grading. Never
// serialize the report object, agent messages or submitted program output.
export function resultLine(runId, a, b, tests) {
  const [first, second] = tests;
  if (tests.length !== 2 || first.id !== 'F1' || second.id !== 'F2' ||
      !tests.every(t => outcome(t.before) && outcome(t.after))) throw new Error('Invalid grade');
  return [marker, runId, b.number, a.base, a.head, b.head,
    'F1', first.before, first.after, 'F2', second.before, second.after].join(' ');
}

// Offline adapter. Caller supplies an independently pinned comparison, GitHub
// REST run/job records and that job's original log. Never use PR-provided logs.
// null means no usable evidence, even when the run itself was green.
export function readGiftResult(expected, evidence) {
  const { runId, pr, base, original, fix } = expected ?? {};
  const { run, job, log } = evidence ?? {};
  if (!positive(runId) || !positive(pr) || pr === 221 || pr > 999999999 ||
      ![base, original, fix].every(sha) || new Set([base, original, fix]).size !== 3 ||
      run?.id !== runId || run.repository?.full_name !== repo ||
      run.path !== '.github/workflows/gift-card.yml' || run.event !== 'workflow_dispatch' ||
      run.head_branch !== 'main' || !positive(job?.id) || job.run_id !== runId || job.name !== 'grade' ||
      ![run, job].every(item => item.run_attempt === 1 && item.head_sha === base &&
        item.status === 'completed' && item.conclusion === run.conclusion) ||
      typeof log !== 'string' || log.length > 1_048_576) return null;

  // Checkout echoes the commit subject. Ignore only that diagnostic so a
  // second, malformed or unsupported record still makes the grade ambiguous.
  const lines = log.split(/\r?\n/)
    .filter(line => line.includes('HYPHER_GIFT_'))
    .map(line => line.replace(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{1,9}Z /, ''))
    .filter(line => {
      const checkout = /^HEAD is now at ([0-9a-f]{4,40}) /.exec(line);
      return !checkout || !base.startsWith(checkout[1]);
    });
  if (lines.length !== 1) return null;
  const [line] = lines;
  const cases = / F1 (\w+) (\w+) F2 (\w+) (\w+)$/.exec(line);
  if (!cases) return null;
  const [, oldF1, newF1, oldF2, newF2] = cases;
  const before = { F1: oldF1, F2: oldF2 };
  const after = { F1: newF1, F2: newF2 };
  if (![before.F1, before.F2, after.F1, after.F2].every(outcome)) return null;

  const pin = { repo, number: pr, baseBranch: 'main', headBranch: 'pull/' + pr + '/head', base };
  const a = { ...pin, head: original }, b = { ...pin, head: fix };
  const report = giftReport(a, b, before, after, []);
  if (report.review.blocked || resultLine(runId, a, b, report.tests) !== line ||
      run.conclusion !== (report.tested === 2 ? 'success' : 'failure')) return null;
  const { tests, tested, summary } = report;
  return { pins: { runId, pr, base, original, fix }, jobId: job.id, tests, tested, summary,
    verified: report.review.verified };
}
