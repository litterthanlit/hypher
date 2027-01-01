---
name: hypher-brief
description: Load the Hypher Builder Brief for the current repo
---

Run the Hypher `start-session` skill.

Call `resolve_project_for_repo` with the repository as `owner/repo`, never the remote URL, then call `get_project_context` for the matched project. If nothing matches, follow `link-project`.
