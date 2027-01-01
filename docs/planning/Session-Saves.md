# Two sessions in one checkout

A save answers “did this session leave its reasoning?” Git can tell us
whether the files changed. Two agents can see those same files and have
different decisions, checks and unfinished work.

## Design

1. Bind local state to the checkout, host and session. Use the hook's session
   ID and the corresponding host identity in the shell or local MCP bridge.
   Prefer the current Codex thread over a shared parent. Keep host IDs local.
   No builder input, added setup, new service or change to the hosted tools.
2. Keep the revision, proposal, receipt, pending save, evidence and checkpoint
   queue entries with their session. Retry the identical request with the
   same key. Two writers mustn't get credit for one retry. Never borrow
   another session's receipt.
3. Share the saved position of the files. Every session in a folder follows
   one rule, kept in `state/checkouts/`: compare the files and Git's record
   with the last save there, by any session. One save settles them all.
4. Add one rule for a session that used its own edit tool. Keep the position
   from before its first edit, and ask it until it saves, whoever else saved.
   A shell command never counts as its edit. Each rule keeps its own record of
   requests, so asking an editor about its own edits changes nothing for the
   others.
5. When nothing says who made a save, it may have been anyone's, so it settles
   the editors too. That covers a shell or bridge with no ID, and a save the
   server knows about but no session here was seen making.
6. Keep Cursor's end-of-chat fallback specific to the chat that saved.
   A missing match may leave an extra activity record. Suppressing a
   different chat's activity would hide work.

## Acceptance

Start two sessions of the same tool on the same branch. Both use their edit
tool. Save one. Its Stop stays quiet while the other can still see its unsaved
work and acknowledge the note it actually read. Reverse the order, switch
tools, repeat with identical files, simulate an interrupted save, and
verify the sent requests contain no host identities. An ordinary pull
alone should cause no prompt.

Then start a session that never uses its edit tool. It must never be asked
where the shared rule alone would stay quiet: after another session edits and
saves twice, saves on a new branch, pulls, runs a formatter or amends, and
after read-only commands of its own.

## Rejected

An earlier version gave every session its own position and kept a history of
saves and drafts to recognize another session's files. Every ordinary move of
Git (a new branch, a pull, an amend, a formatter) broke that history, and the
session that had changed nothing was asked.
