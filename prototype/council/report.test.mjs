import assert from 'node:assert/strict';
import test from 'node:test';
import { renderReport, summarize } from './report.mjs';

const question = 'Which projects can a guest open?';
const proposals = [
  { agent: 'Astra', choice: 'All', reason: 'One invitation.', risk: 'Too broad.', assumption: 'Same team.', check: 'Check the guest list.' },
  { agent: 'Opus', choice: 'All', reason: 'Less paperwork.', risk: 'Wrong workspace.', assumption: 'Same team.', check: 'Try a second invite.' },
  { agent: 'Neon', choice: 'One', reason: 'Keeps unrelated work private.', risk: 'Too narrow.', assumption: 'Mixed teams.', check: 'Try opening a sibling project.' },
];
const challenges = [
  { ...proposals[0], choice: 'One', reason: 'Protects private files.', peer: 'Neon', critique: 'Revocation matters too.', reflection: 'I missed the privacy constraint.', check: 'Revoke an invite and reload.' },
  { ...proposals[1], peer: 'Neon', critique: 'Multiple projects mean more invites.', reflection: 'Teams still need shared access.' },
  { ...proposals[2], peer: 'Astra', critique: 'The other projects may be confidential.', reflection: 'Privacy comes first.' },
];

test('the final two voices outweigh the initial two, with the dissenter and changed views visible', () => {
  const report = summarize({ question, proposals, challenges });
  assert.equal(report.recommendation, 'One');
  assert.equal(report.decision, null);
  assert.deepEqual(report.reasons.map(r => r.agent), ['Astra', 'Neon']);
  assert.deepEqual(report.dissent, [{ agent: 'Opus', choice: 'All', reason: 'Less paperwork.' }]);
  assert.deepEqual(report.assumptions, ['Same team.', 'Mixed teams.']);
  assert.ok(report.checks.includes('Revoke an invite and reload.'));
  assert.ok(!report.checks.includes('Check the guest list.'));
  const text = renderReport(report);
  for (const phrase of [question, 'simulated', '2 of 3', 'Astra', 'All → One', 'Dissent', 'You decide',
    ...challenges.flatMap(c => [c.reason, c.assumption, c.check, c.reflection])]) assert.ok(text.includes(phrase), phrase);
});

test('three different final choices stay unresolved, with every alternative visible', () => {
  const split = challenges.with(2, { ...challenges[2], choice: 'Allowlist' });
  const report = summarize({ question, proposals, challenges: split });
  assert.equal(report.recommendation, null);
  assert.equal(report.decision, null);
  const text = renderReport(report);
  assert.match(text, /No consensus/);
  for (const { agent, choice, reason } of split) {
    for (const phrase of [agent, choice, reason]) assert.ok(text.includes(phrase), phrase);
  }
});

test('unanimous advice still carries the remaining risks and requires a human decision', () => {
  const agreement = challenges.map(c => ({ ...c, choice: 'One' }));
  const report = summarize({ question, proposals, challenges: agreement });
  assert.equal(report.recommendation, 'One');
  assert.equal(report.decision, null);
  assert.deepEqual(report.dissent, []);
  const text = renderReport(report);
  assert.match(text, /3 of 3/);
  assert.match(text, /You decide/);
  assert.doesNotMatch(text, /Dissent/);
  for (const { risk } of agreement) assert.ok(text.includes(risk));
});

test('never summarize an incomplete or misattributed round as a recommendation', () => {
  for (const replies of [challenges.slice(0, 2), challenges.toReversed()]) {
    assert.throws(() => summarize({ question, proposals, challenges: replies }), /incomplete|mismatched/);
  }
});

test("the dissenter's objection names the actual proposal challenged", () => {
  const report = summarize({ question, proposals, challenges });
  assert.match(renderReport(report), /On One — Multiple projects mean more invites\./);
});
