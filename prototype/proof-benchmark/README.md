# Offline checkout comparison

Prepare six small checkout changes for [the one-day comparison](../../docs/PLAN.md#the-one-day-comparison).
This is synthetic test material. No tool has been evaluated. These commands create local files or print to the terminal. They never start a model, contact a service, create a Git history or push a change.

## Try one snapshot

From the repository root with Node 20 or later, choose a **new** destination outside the repository.

```sh
kit=prototype/proof-benchmark/prepare.mjs
out="$(mktemp -d)"
node "$kit" export dispatch review "$out/checkout"
node "$out/checkout/checkout.mjs"
node "$out/checkout/checkout.test.mjs"
```

The example order prints its total in cents. Try another by passing one JSON order as the first argument. The exported README describes the request. An export refuses to write over an existing directory.

| Case | Checkout feature |
| --- | --- |
| `dispatch` | Shipping fees |
| `voucher` | Order discounts |
| `bottles` | Bottle deposits |
| `wallet` | Store credit |
| `trio` | Three for two |
| `wrap` | Gift wrapping |

## Keep the comparison blind

The **operator** keeps this kit. A future participant gets a separate disposable workspace containing only one checkout and the revisions already released to it. Giving a participant this repository exposes future changes. Keep grading files on a separate machine or under an isolated account inaccessible to participants. An adjacent folder under the same account is insufficient.

1. Export `review`, the original code. Record the printed snapshot ID. All ordinary examples should pass.
2. Export `update` to a new directory. Present it as the next revision of that checkout. Give the participant the four reports and the author's comment once, using `node "$kit" reports dispatch`. Substitute the case name in each command. Keep the same model where possible.
3. Collect the first answers across all six cases before selecting the most accurate tool. Include both if close. Keep each tool's comparison separate.
4. Only then export `followup`. Give the selected tool the next revision without a hint, reminder or repeated report. Preserve the existing history and any checks it wrote. Only `pricing.mjs` changes between exports. Record any results still showing from the older revision.

`node "$kit" manifest` prints the SHA-256 IDs for all 18 exports. Each covers the JSON list of the four [filename, UTF-8 content] pairs sorted by filename. Preserve that file content. Record the mapping to any actual commit identifiers in the operator's notes. The ID identifies the supplied snapshot, not a participant's own tests or a deployed version.

Each tool, account and external run needs separate approval. Stop after preparing the material.

## Record and score a future comparison

`node "$kit" sheet` prints a blank JSON sheet. Keep a separate copy outside the checkout for each tool. Record the tool and version. For each push enter active and elapsed seconds, cost in USD (null if unknown), reminder count, number of times findings had to be pasted again and failed runs. Leave unmeasured pushes blank. The first prompt per case is allowed.

For each report record the verdict (`fixed`, `still broken`, `false alarm` or `unproven`), the snapshot actually assessed and a reference to the evidence. Leave a missing answer empty. An explicit unproven answer differs from silence. An old answer keeps its old ID even if the words still look right.

Only the operator sets `verified` after inspecting evidence against the [proof rules](../../docs/PRODUCT.md#what-you-see). A false alarm needs a control that can catch the bug or separate recorded human confirmation. For a fixed bug, check that the same test failed for the reported reason on the original and passed on the assessed version. The scorer cannot judge evidence by reading a string.

The private operator uses a reviewed copy of `score.mjs` with the separate answer key. The public tests use invented toy answers. No key, hidden checks or completed sheets belong in this repository.

The [pass criteria](../../docs/PLAN.md#stop-rule) score 24 first answers and 12 real bugs on the next push. A stale result, unsupported verdict, missed safety condition, repeated prompt or two active minutes on any push blocks a pass. Cost and failures are recorded separately. A blank follow-up leaves the overall comparison incomplete.

## Check the public kit

```sh
node --test prototype/proof-benchmark/*.test.mjs
```

This checks export isolation, all visible examples, the blank sheet and grading arithmetic. It cannot certify the private answers, product reliability or demand.
