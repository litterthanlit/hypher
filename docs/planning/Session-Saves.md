# Two sessions in one checkout

A save answers “did this session leave its reasoning?” Git can tell us
whether the files changed. Two agents can see those same files and have
different decisions, checks and unfinished work.

## Design

1. Bind local state to the checkout, host and session. Use the hook's session
   ID and the corresponding host identity in the shell or local MCP bridge.
   Prefer the current Codex thread over a shared parent. Keep host IDs local.
   No builder input, added setup, new service or change to the hosted tools.
2. Keep the revision, proposal, receipt, pending save, evidence, checkpoint
   queue entries and reminder history with their session. A save advances
   only its own baseline after a confirmed response. Retry the identical
   request with the same key. Two writers mustn't get credit for one retry.
3. Keep the existing Git check for arriving commits. A matching server tree,
   agent name or most recent start doesn't establish who saved. When a host
   gives no identity, isolate the bridge connection or use a separate manual
   shell context. Never borrow another session's receipt or mark it saved.
4. Keep Cursor's end-of-chat fallback specific to the chat that saved.
   A missing match may leave an extra activity record. Suppressing a
   different chat's activity would hide work.

## Acceptance

Start two sessions of the same tool on the same branch. Both edit. Save
one. Its Stop stays quiet while the other can still see its unsaved work
and acknowledge the note it actually read. Reverse the order, switch
tools, repeat with identical files, simulate an interrupted save, and
verify the sent requests contain no host identities. An ordinary pull
alone should cause no prompt. A hook cannot tell who typed every edit
on a shared filesystem, so test ambiguous edits separately from pulls.
