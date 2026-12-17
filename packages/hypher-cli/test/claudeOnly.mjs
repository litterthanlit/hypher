import { writeFileSync } from "node:fs";
import path from "node:path";

// Keep node and git on PATH, but shadow any other agents installed on the host.
export function hideOtherAgents(bin) {
  for (const tool of ["codex", "cursor"]) {
    writeFileSync(path.join(bin, tool), "#!/bin/sh\nexit 127\n", { mode: 0o755 });
  }
}
