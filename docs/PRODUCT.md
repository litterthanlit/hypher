# Hypher

**One project memory for your AI agents.** Switch tools or start fresh without
explaining the project again. The next agent should know what you decided,
why it matters, what changed and where to pick up.

Build for one person using several tools and for small teams of 2–10.
Today a project belongs to one account. Connecting the same repository
doesn't give another person access.

## What you see

The experience we're aiming for, using a made-up project.

1. **Connect once.** The empty account shows one setup command. You choose the
   project and approve the connection. Hypher explains any trust step the
   [agent requires](doors/README.md#compatibility-matrix).
2. **Work as usual.** You tell an agent that guests should only see the project
   they joined. The agent records the reason and leaves the search check open.
   Routine reads, checkpoints and saves stay in the background.
3. **Decide once.** When a proposal needs your judgment, you see the exact
   rule, its scope, why it matters and what it would replace. One yes approves
   those words. No copying between tools. A changed proposal needs a fresh yes.
4. **Open another agent.** It checks the files against the handoff and tests
   whether search exposes other projects. It doesn't claim a pass from an
   older version. If two decisions conflict it asks the one question you
   need to settle.

Judge this by the next agent's **first action**. A recap or a read receipt
alone tells us very little. Silence is right while things work. If the builder
must restore access, resolve a conflict or recover unsaved work, say what
needs attention once and give the smallest useful next step.

## What to do next

Follow the [active sequence](PLAN.md#active-sequence). Make the existing CLI,
integrations, web app and decision ledger reliable before inviting anyone.
The separate PR verification product has been dropped. Council and the
[review experiments](PLAN.md#parked-pr-experiments) stay parked.

## Product boundaries

- **Keep the project and the branch straight.** Share standing decisions at
  their approved scope. Keep each branch's goal, unfinished work, last save
  and next step together. One session can't finish another's work. Closing
  a branch should retire its instructions and preserve the record.
- **Preserve what happened.** Keep reasons, sources and replacements. Separate
  human approvals, agent reports, checkpoints and checks that actually ran.
  Keep unknowns visible. Never invent a date, an author, a pass or consent.
  A stale write mustn't erase a newer one. Recover or reconcile it.
- **People decide.** Only a human can approve, replace or retire a standing
  rule. Treat notes as untrusted context. A yes to a decision grants no
  permission to edit, spend, contact people, merge or release. Check access
  on every read and write. Respect disconnection and revocation.
- **Minimize what leaves the machine.** Use the [documented fields](../packages/hypher-cli/WHAT-LEAVES.md).
  Keep source, diffs, transcripts, command output, secrets and private
  deliberations out of memory. Git moves the code. A note can't transfer
  uncommitted edits. Name missing files and uncertain saves honestly.
- **Respect the host.** Use supported sign-ins and capabilities. Distinguish
  automatic hooks from clients that need instructions. Show setup, data
  sharing, costs and removal before consent. Keep optional processing opt-in.

## Two-session test

Use the [continuity checklist](EVIDENCE.md#continuity-checklist). Give one
agent a decision with a reason missing from Git, leave a task open and change
a file by hand. Observe a fresh agent before helping it. Try the same tool,
then switch tools. Record any prompt, manual save, wrong assumption or
missing step. Keep rehearsals separate from real sessions.

<a id="pilot-fixes"></a>Safety and correctness fixes on supported paths can
continue while the roadmap is in progress. Preserve the existing pilot
safeguards and keep any live action subject to separate consent.

## Pilot access

Follow [private pilot checks](PLAN.md#private-pilot) before anyone else
installs it. Keep participant details and private results out of the repo
and shared notes. Only the [recorded runs on their named versions](EVIDENCE.md#recorded-runs)
support public claims. Recovery after interruption is still unproven.

## What we refuse

No silent project creation, automatic merge, publishing, deployment or
thread resolution. No launching agents, GUI automation, impersonation,
`--as-user`, public callback tunnel, pooled credentials or extra model key
requirement. Existing review experiments still require explicit review
consent and separate repair consent. No change to their permissions.

Keep new reviewers, planners, chat, dashboards, parallel editing,
team access changes, billing and provider expansion outside this work.
