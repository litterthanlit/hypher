// Synthetic #221 scenario shared by the offline evidence tests.
import { replayCloudReview } from './cloud-replay.mjs';

const original = {
  repo: 'sample/store',
  number: 221,
  baseBranch: 'main',
  headBranch: 'gift-cards',
  base: 'a'.repeat(40),
  head: '1'.repeat(40),
};
const review = {
  id: 'gift-card-review',
  approved: true,
  expires: 100,
  pin: original,
  request: 'Limit spending and reject cancelled cards.',
  constraints: 'Only change redemption checks.',
  implementer: 'agent-1',
  requester: 'owner-2',
  reviewer: 'reviewer-3',
  findings: [
    { id: 'F1', label: 'Overdraft', ref: 'finding-1' },
    { id: 'F2', label: 'Cancelled card', ref: 'finding-2' },
  ],
};
const pin = { ...original, head: '2'.repeat(40) };
const onFix = { review: review.id, pin };
const revision = {
  ...onFix,
  kind: 'revision',
  actor: review.implementer,
  parent: original.head,
  inScope: true,
};
const request = {
  ...onFix,
  kind: 'recheck-requested',
  actor: review.requester,
  ref: 'request-1',
};
const answer = {
  ...onFix,
  kind: 'recheck-answered',
  actor: review.reviewer,
  ref: 'answer-1',
  requestRef: request.ref,
};
const check = {
  ...onFix,
  kind: 'verdict',
  actor: review.reviewer,
  ref: 'balance-test',
  finding: 'F1',
  state: 'fixed',
  check: 'Redeem more than the balance.',
};

const cancelCheck = {
  ...check,
  finding: 'F2',
  check: 'Redeem a cancelled card.',
  ref: 'cancel-test',
};

const current = { pin, now: 50, revoked: false };
function replay(events, assignment = review) {
  return replayCloudReview(assignment, [revision, ...events], current);
}

export {
  original,
  review,
  pin,
  onFix,
  current,
  revision,
  request,
  answer,
  check,
  cancelCheck,
  replay,
};
