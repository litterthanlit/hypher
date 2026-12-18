# PR #179 Historical Delivery Demo (`Prototype · historical example`)

Standalone, offline interactive mockup for Step 1 of [`docs/PLAN.md`](../../docs/PLAN.md#step-1-demonstrate-pr-179).

- **Isolated from production:** No production routes, Convex writes, credentials, billing, live GitHub/npm requests, or agent launches.
- **No account required:** Opens directly in any browser without signing into Hypher or GitHub; all supporting checks, code excerpts, and source links are shown inline.

## Entry point

Open [`prototype/pr-179-demo/index.html`](./index.html) directly in a browser (double-click or `open prototype/pr-179-demo/index.html`), or serve the folder locally:

```bash
python3 -m http.server 4179 --directory prototype/pr-179-demo
```

## 60-second walkthrough

1. **Read the opening verdict (December 14, 2026):** Opens on **“Privacy fix merged. Published CLI still predates it.”** with the 6-stage delivery rail (`Requested` → `Reviewed` → `Tested` → `Merged` → `Published` → `Available to users`), original Item 01 requirements, and the one unresolved release decision.
2. **Switch revisions:** Click **Initial patch · aba905b** in the top bar to see the 3 review findings open (`playwright --list`, `parseCdPrefix`, legacy/new V1 & ledger hook evidence). Switch back to **Corrected & merged · 0c7181c** to see why each closed — code change **plus** passing regression check (`PR CI #49044511796`), never a code edit alone.
3. **Inspect evidence inline:** Click **Inspect supporting check & diff** on any finding to view the diff excerpt and check output without needing a GitHub login. Notice the separate open issue (Prior Item 05): a background test launch without completion remains **Unknown** even when the launch returned exit 0.
4. **Copy next instructions:** Click **Copy next instructions** to copy the exact release-candidate request (with a visible selectable fallback box directly beneath it).
5. **Simulate recheck:** Click **Simulate recheck (missing release evidence)** or **Simulate uncompleted test launch** to confirm the decision stays **Unresolved / Unknown** when required evidence is missing.

## Verification

```bash
node --test prototype/pr-179-demo/demo.test.mjs
```
