// Setup for Claude Code and Codex, shown in Settings → Integrations.
// One command per tool installs Hypher for the user (every repository) and
// signs in through the browser; there is no API key. The save and resume steps
// ride on the MCP server itself (initialize instructions and tool descriptions).
// This is a pilot path: the live switch is not recorded, so never label
// either door as supported here.

import { CLI_KEY_NAME_PREFIX } from "../../shared/cliDevice";
import { localAgentKindForClientId } from "../../shared/oauthClients";
import { cursorConnectionStatus } from "./cursorPlugin";

export const HYPHER_MCP_URL = "https://www.hypher.app/api/mcp";

export const AGENT_CLI_PILOT_NOTE =
  "Pilot · not yet recorded: the switch between Claude Code and Codex has not been recorded. Automatic checkpoints come only through the optional installer and claim nothing until a recording shows them working.";

/**
 * The automatic path: one command in any git repository and one browser
 * approval. The package is `@litterthanlit/hypher-cli` (the `@hypher` scope on
 * npm is taken). Turning this on shows the installer to every builder, so it
 * stays the owner's call (a human step), made once 0.1.1 or later is on npm:
 * 0.1.0's own hints still name the old package. This is a code constant, not
 * an environment variable: flip it here and deploy the web app.
 */
export const HYPHER_CLI_PUBLISHED = false;
export const HYPHER_INSTALL_COMMAND = "npx @litterthanlit/hypher-cli init";

export const INSTALLER_DOOR = {
  title: "Automatic handoffs",
  summary:
    "One command in any git repository, then Approve once in the browser. It keeps the sign-in below and adds hooks, so Claude Code and Codex load the handoff and record checkpoints without being asked. It lists every file it changes.",
  steps: [
    "Codex asks once to trust the hooks: run /hooks in Codex and approve Hypher.",
    "Check this computer any time with hypher doctor. Undo everything with hypher uninstall.",
  ],
  unpublished:
    "Once the installer is on npm, one command adds hooks so Claude Code and Codex load the handoff and record checkpoints without being asked. Until then, sign in above; the agent saves and resumes when you ask.",
};

/** What the sign-in cards do, said on each card so "signed in" never reads as "automatic". */
export const MANUAL_MODE = "Save and resume on request";

/** The section's opening line: which path is primary depends on whether the installer can be run. */
export function agentSetupIntro(published: boolean): string {
  return published
    ? "Automatic setup is the main path: one command adds hooks, so the note loads when a session starts and checkpoints are recorded while the agent works. Signing in alone is the lighter option: the agent saves and resumes only when you ask."
    : "Sign in once per tool on this computer, with your Hypher account instead of an API key. The agent then saves and resumes when you ask; nothing runs on its own. Automatic setup, with hooks, comes with the installer, which is not on npm yet.";
}

/** Any other agentic tool: open standards only, nothing tool-specific. `hypher init` prints the entry with the real path. */
export const ANY_AGENT_DOOR = {
  title: "Any other agent",
  summary:
    "After the installer, give any agent that runs MCP servers this entry (hypher init prints it with your path), or let an agent with a terminal run the commands. The repository's AGENTS.md tells agents to resume first and save at the end. There are no hooks there, so the agent does it when it reads that block.",
  /** Illustrative only: the path is the builder's own, so the card shows it without a Copy button. */
  mcpEntry: '"hypher": { "command": "/Users/you/.hypher/bin/hypher", "args": ["mcp"] }',
  mcpEntryLabel: "Example · hypher init prints yours",
  shell: 'hypher resume\nhypher seal --decision "…" --why "…" --next "…"',
  tested: "Not yet tested with any tool other than Claude Code, Codex, and Cursor.",
  /** Replaces the summary and the snippets until the installer is on npm. */
  unpublished:
    "Any agent that runs MCP servers, or has a terminal, reaches the same note through the installer's bridge. The installer is not on npm yet; once it is, this card shows the MCP entry and the shell commands. The repository's AGENTS.md tells agents to resume first and save at the end. There are no hooks there, so the agent does it when it reads that block.",
};

/**
 * Cursor's plugin hooks cannot see Cursor's MCP sign-in, so automatic load and
 * writeback need a key in the hook process. Name `hypher init` only once it can be run.
 */
export function cursorHookKeyNote(published: boolean): string {
  return published
    ? "Signing in covers MCP. The plugin's automatic hooks cannot see that sign-in, so they use the key hypher init stored on this computer, or HYPHER_API_KEY from Settings → API keys."
    : "Signing in covers MCP. The plugin's automatic hooks cannot see that sign-in, so they need HYPHER_API_KEY, a key from Settings → API keys, in Cursor's environment. Without it, the agent still saves through MCP.";
}

/** The terminal twin of Settings → Integrations → Bind repositories. Shown only once the CLI is installable. */
export function bindRepositoriesCliHint(published: boolean): string | null {
  return published
    ? "From a terminal, hypher link binds the repository you are in, with one browser approval."
    : null;
}

export const SETTINGS_INTEGRATIONS_SUMMARY =
  "Start here. Claude Code, Codex, Cursor, and any other agent, where your setup stands, and each project's GitHub repo.";

/** Keys are the fallback: most builders sign in from Integrations and never make one. */
export const SETTINGS_API_KEYS_SUMMARY =
  "For headless and cloud sessions that cannot open a browser, and for Cursor hooks. Computers you approved show here too.";

export type AgentCliDoor = {
  id: "claude-code" | "codex";
  name: string;
  /** One line to paste into a terminal. Installs for the user, in every repository. */
  connect: string;
  signIn: string;
  save: string;
  resume: string;
};

export const AGENT_CLI_DOORS: AgentCliDoor[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    connect: `claude mcp add --transport http --scope user hypher ${HYPHER_MCP_URL} && claude mcp login hypher`,
    signIn: "Your browser opens. Click Allow. The desktop app reads the same user settings (not yet verified).",
    save: "“save to Hypher”",
    resume: "“resume from Hypher”",
  },
  {
    id: "codex",
    name: "Codex",
    connect: `codex mcp add hypher --url ${HYPHER_MCP_URL}`,
    signIn:
      "Codex opens your browser. Click Allow. If it does not, run codex mcp login hypher. The Codex app reads the same user settings (not yet verified).",
    save: "“save to Hypher”",
    resume: "“resume from Hypher”",
  },
];

export interface OAuthConnectionRow {
  clientId: string;
  revokedAt?: number;
  expiresAt: number;
  lastUsedAt?: number;
}

export function agentConnectionStatus(
  id: AgentCliDoor["id"],
  connections: OAuthConnectionRow[],
  now: number
): { connected: boolean; lastUsedAt?: number } {
  const active = connections.filter(
    (connection) =>
      localAgentKindForClientId(connection.clientId) === id &&
      connection.revokedAt === undefined &&
      connection.expiresAt > now
  );
  if (active.length === 0) return { connected: false };
  const lastUsedAt = active
    .map((connection) => connection.lastUsedAt)
    .filter((value): value is number => typeof value === "number")
    .sort((a, b) => b - a)[0];
  return { connected: true, lastUsedAt };
}

/** A sign-in is per account, not per computer, and it only covers save and resume on request. */
export function signedInLabel(status: { connected: boolean; lastUsedAt?: number }, now: number): string {
  return status.connected ? `Signed in · ${formatLastUsed(status.lastUsedAt, now)}` : "Not signed in";
}

export interface ApiKeyRow {
  name: string;
  createdAt: number;
  lastUsed?: number;
  revokedAt?: number;
}

/** Computers approved on /connect: each holds a live key named for it. */
export function installerComputers(keys: ApiKeyRow[]): { machine: string; lastUsed?: number }[] {
  return keys
    .filter((key) => key.revokedAt === undefined && key.name.startsWith(CLI_KEY_NAME_PREFIX))
    .map((key) => ({ machine: key.name.slice(CLI_KEY_NAME_PREFIX.length), lastUsed: key.lastUsed }))
    .sort((a, b) => (b.lastUsed ?? 0) - (a.lastUsed ?? 0));
}

/** "on" has evidence; "unverified" has some but not the part that matters; "off" has none. */
export type SetupState = "on" | "unverified" | "off";

export interface SetupStatusRow {
  id: "signed-in" | "automatic" | "repositories";
  label: string;
  state: SetupState;
  value: string;
  detail: string;
}

/**
 * Where setup stands, from what the server can see. The browser cannot see a
 * computer's hooks, so automatic setup is never "on" here: an approved
 * computer is "unverified" until `hypher doctor` checks it there. None of
 * these rows says a handoff reached the next agent.
 */
export function setupStatusRows(input: {
  published: boolean;
  signedIn: { name: string; connected: boolean; lastUsedAt?: number }[];
  keys: ApiKeyRow[];
  projects: { githubRepo?: string | null }[];
  now: number;
}): SetupStatusRow[] {
  const live = input.signedIn.filter((tool) => tool.connected);
  const computers = installerComputers(input.keys);
  const bound = input.projects.filter((project) => Boolean(project.githubRepo)).length;
  const total = input.projects.length;
  return [
    {
      id: "signed-in",
      label: "Signed in",
      state: live.length > 0 ? "on" : "off",
      value: live.length > 0
        ? live.map((tool) => `${tool.name} · ${formatLastUsed(tool.lastUsedAt, input.now)}`).join("; ")
        : "No agent yet",
      detail: "A sign-in belongs to your account, not to one computer. The agent saves and resumes when you ask.",
    },
    computers.length > 0
      ? {
          id: "automatic",
          label: "Automatic setup",
          state: "unverified",
          value: `Unverified · approved on ${computers.map((computer) => computer.machine).join(", ")}`,
          detail: `${computers[0].lastUsed === undefined ? "Its key has not been used yet" : `Its key was ${formatLastUsed(computers[0].lastUsed, input.now)}`}. The browser cannot see a computer's hooks; run hypher doctor there to check them.`,
        }
      : {
          id: "automatic",
          label: "Automatic setup",
          state: "off",
          value: input.published ? "Not set up" : "Not available yet",
          detail: input.published
            ? "Run the installer from Settings → Integrations in any git repository."
            : "The installer is not on npm yet. Sign-in still saves and resumes on request.",
        },
    {
      id: "repositories",
      label: "Repositories",
      state: bound > 0 ? "on" : "off",
      value: total === 0 ? "No projects yet" : `${bound} of ${total} ${total === 1 ? "project" : "projects"} bound`,
      detail: total === 0
        ? "Put some context on a project, then bind its GitHub repo in Settings → Integrations."
        : bound < total
          ? "A handoff from an unbound repository finds no project."
          : "Handoffs from these repositories find their project.",
    },
  ];
}

/**
 * The same rows from what the server returns: each agent's OAuth sign-in, the
 * account's API keys, and its projects. Settings → Integrations and the
 * Overview both use this, so they never disagree.
 */
export function serverSetupStatusRows(input: {
  published: boolean;
  oauthConnections: OAuthConnectionRow[];
  apiKeys: ApiKeyRow[];
  projects: { githubRepo?: string | null }[];
  now: number;
}): SetupStatusRow[] {
  return setupStatusRows({
    published: input.published,
    signedIn: [
      ...AGENT_CLI_DOORS.map((door) => ({ name: door.name, ...agentConnectionStatus(door.id, input.oauthConnections, input.now) })),
      { name: "Cursor", ...cursorConnectionStatus(input.oauthConnections, input.now) },
    ],
    keys: input.apiKeys,
    projects: input.projects,
    now: input.now,
  });
}

export function formatLastUsed(lastUsedAt: number | undefined, now: number): string {
  if (lastUsedAt === undefined) return "not used yet";
  const minutes = Math.max(0, Math.round((now - lastUsedAt) / 60_000));
  if (minutes < 1) return "last used just now";
  if (minutes < 60) return `last used ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `last used ${hours} h ago`;
  return `last used ${Math.round(hours / 24)} days ago`;
}
