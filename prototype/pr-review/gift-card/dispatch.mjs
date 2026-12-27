import { appendFileSync } from 'node:fs';
import { loadPair } from './pins.mjs';
import { measure } from './isolated.mjs';
import { resultLine } from './result.mjs';
import { giftReport } from './report.mjs';

// No reviewer events, dispatch proposals or candidate-supplied text in the summary.
try {
  const [a, b] = loadPair(process.env, process.cwd());
  const report = giftReport(a.pin, b.pin, measure(a.source), measure(b.source), []);
  if (report.review.blocked) throw new Error();
  const lines = [
    '### Gift cards · PR ' + b.pin.number + ' · Run ' + process.env.GITHUB_RUN_ID,
    '', 'Trusted main ' + a.pin.base, '', 'Original ' + a.pin.head, '', 'Update ' + b.pin.head,
    '', report.summary, '', 'Fetched commits only. Check the current head before acting.',
    '', 'No reviewer was contacted. An error is inconclusive.',
    '', 'Case | Original | Update', '--- | --- | ---',
    ...report.tests.map(t => [t.id, t.before, t.after].join(' | ')), '',
  ];
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'));
  console.log(resultLine(process.env.GITHUB_RUN_ID, a.pin, b.pin, report.tests));
  if (report.tested !== 2) process.exitCode = 1;
} catch {
  try {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      '### Gift cards · Not graded\n\nCheck the approved PR, commit pair and runtime.\n');
  } catch {
    // The summary itself may be unavailable. Never print raw exceptions.
  }
  console.error('Practice check stopped. Verify the approved PR, commit pair and runtime.');
  process.exitCode = 1;
}
