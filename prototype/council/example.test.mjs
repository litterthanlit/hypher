import assert from 'node:assert/strict';
import test from 'node:test';
import { agents, brief, proposals, challenges } from './example.mjs';

test('the guest question starts split, changes one view on privacy and keeps a dissent', () => {
  assert.match(brief.question, /guest.*workspace.*project/i);
  assert.deepEqual(agents, ['Astra', 'Opus', 'Neon']);
  assert.deepEqual(proposals.map(p => p.choice), brief.options);
  assert.equal(new Set(brief.options).size, 3);
  assert.deepEqual(challenges.map(c => c.choice), ['Project only', 'Project only', 'Project bundle']);
  assert.equal(challenges[1].peer, 'A');
  assert.match(challenges[1].reflection, /project name/i);
  assert.ok(challenges.some(c => /revoke/i.test(c.check)));
  for (const answer of [...proposals, ...challenges]) {
    for (const value of Object.values(answer)) assert.doesNotMatch(value, /Astra|Opus|Neon/i);
  }
});
