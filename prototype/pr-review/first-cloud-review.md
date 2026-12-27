# Will Codex review a draft when GitHub Actions asks?

**Offline preparation only. Live test blocked.** [Draft #240](../../docs/EVIDENCE.md#partial-repair-with-the-mac-off) tested code. This experiment would test one handoff with the Mac shut down. This plan grants no permission.

## What we can rehearse now

Run `node --test prototype/pr-review/cloud-review-preview.test.mjs prototype/pr-review/cloud-action-safety.test.mjs` locally. Synthetic records exercise the pending message, separate consent, single reservation, restart, Stop and uncertain delivery. The tests contact no agents.

The [request builder](cloud-review-preview.mjs) treats `approved: null` with no approval timestamp as undecided. A denial or a missing decision field yields no proposal. The proposal cannot reserve a send. For a separate approval, compare the pinned roles, scope, message and deadline again. Discard a changed proposal and ask again.

## Before opening a draft

On December 27, 2026, GitHub reported PR, deletion and force-push rules on `main` at [707ed48](https://github.com/litterthanlit/hypher/commit/707ed4858f7210d6d7dfc59777fc3512476732b6). On [draft #240](https://github.com/litterthanlit/hypher/pull/240/checks), the [Claude review workflow](../../.github/workflows/claude-review.yml) skipped review. CI and Vercel ran. Check the rules, bypass privileges, preview settings and other providers again before setup.

- Protect `main` and the trusted workflow. Confirm automatic reviews and Claude Auto-fix are off. Account for CI, previews and comment triggers. Stop if anything could start unapproved work or deploy.
- Verify the accounts, app IDs and cloud session. Require a way to link the reviewer’s response to the exact request and revision. Timing and display names are insufficient.
- Prove that two runners and the founder’s Stop control share one durable reservation and revocation record across crashes. The [local store](cloud-action-safety.mjs) covers one machine. Missing or ambiguous state must block action.

## Two separate founder decisions

1. **Setup.** Approve the [practice brief](../../docs/PLAN.md#practice-brief), provider access, retention, removal, Stop link and UTC deadline. One Claude cloud session may open one fresh synthetic draft in `litterthanlit/hypher` with one commit directly on pinned `main`. Never reuse a previous PR.
2. **Review.** Approve the exact message from `github-actions[bot]` to `chatgpt-codex-connector[bot]`, the original session, PR, files and both commits. Only a future [isolated sender](../../docs/PLAN.md#proposed-approval-card) may post one request. Its `pull-requests: write` permission is broader than a single comment. Require an allowlist for the exact target and message. Recheck scope, identities, permission, time and usage immediately before sending. Never run PR code. Observe read-only.

Allow **one review and one report**, counting native triggers. Use existing subscriptions and included runner minutes only. No paid overage or extra keys. Stop ten minutes after delivery or 30 minutes after setup approval, whichever comes first. No retries, reminders, repair, recheck, merge or deployment.

Reserve once before sending. If the save fails, the receipt is unclear or the draft changes, halt and reconcile. A receipt must identify the approved sender, target and exact message. It establishes delivery only.

## Read the result

**Pass** requires confirmed delivery and an authenticated Codex response tied to the request and commit, with findings or explicit completion. Report actionable findings separately. Zero fixes are verified.

Silence, reactions, generic praise and ambiguous links are inconclusive. Record quota and account access problems separately. Only an explicit rejection of bot requests demonstrates refusal.

**Stop** revokes permission for further sends. [Cancel the workflow and stop provider tasks separately](../../docs/PLAN.md#stop-and-fallback). A posted comment cannot be recalled. Reconcile uncertain delivery before considering a separately approved manual review. Label it assisted.

Keep only approved IDs, revision references, times, evidence links, usage, human steps and the outcome. Store no copies of raw payloads, code, logs or transcripts.
