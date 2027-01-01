import type { ActivityEntry, AgentEvent, AnyObject, Handoff, Project, ProjectAction, ProjectMemory } from "@/types";
import { buildAgentContextApiResponse } from "./agentContextApi";
import { selectPrimaryNextAction } from "./projectMemory";
import { selectCompiledIdentity, selectCompiledNextAction, captureDumpTexts, hydratePacketAgentEvents, newerLegacyWriteback } from "./projectContext";
import {
  buildSynthesisInput,
  dropBriefSelfTalkWhenProductStateExists,
  isContinueDumpEcho,
  isDumpPrefixEcho,
  isProductWorkReceipt,
  PROJECT_MEMORY_COMPILED_JSON_MAX,
  splitSentences,
  unwrapProjectMemoryJson,
  type ExistingSilentMemory,
} from "../../shared/projectMemoryGenerate";
import {
  AGENT_EVENT_KINDS,
  matchProjectForAgentEvent,
  validateAgentEventPayload,
  type AgentEventPayload,
} from "./agentEvents";
import { normalizeGitHubRepo, projectForRepository } from "../../shared/githubRepo";
import { describeCheckpoint, formatAge, NOTE_CHAR_LIMIT, noteText, renderHandoffNote, saveQuestionLine, type NoteCheckpoint } from "../../shared/handoffNote";
import { approvalPath } from "../../shared/decisionApproval";
import { ledgerReadText, recordOpsText, type LedgerRead, type OpResult, type RecordOpsCounts } from "../../shared/ledgerApi";
import {
  compareRepoSnapshot,
  isUnobservedRepoSnapshot,
  UNOBSERVED_GIT_REF,
  type RepoSnapshot,
  HANDOFF_PROPOSAL_JSON_SCHEMA,
  parseHandoffProposalLenient,
  parseRepoSnapshot,
  parseResumeCall,
  readHandoffCommand,
  renderHandoffPacket,
} from "../../shared/structuredHandoff";
import { NO_ACTIVE_WORK, NO_GOAL_YET } from "../../shared/ledgerV1";

type JsonObject = Record<string, unknown>;

type SubscriptionLike = {
  status?: string;
  plan?: string;
} | null | undefined;

export interface HypherMcpProjectContext {
  project: Project;
  memory?: ProjectMemory | null;
  captures: AnyObject[];
  activity?: ActivityEntry[];
  actions: ProjectAction[];
  agentEvents: AgentEvent[];
  handoffs?: Handoff[];
  subscription?: SubscriptionLike;
}

export interface HypherMcpContext {
  projects: Project[];
  projectContexts: Record<string, HypherMcpProjectContext>;
}

export interface HypherMcpToolAnnotations {
  readOnlyHint: boolean;
  openWorldHint: boolean;
  destructiveHint: boolean;
}

export interface HypherMcpToolDescriptor {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonObject;
  annotations: HypherMcpToolAnnotations;
}

export interface HypherMcpToolResult {
  structuredContent: JsonObject;
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

/**
 * Hashes the whole working tree in a throwaway index, so nothing is staged.
 * Same result as worktreeTreeHash in packages/hypher-git.
 */
export const HANDOFF_TREE_FINGERPRINT_COMMAND =
  't=$(mktemp -d); GIT_INDEX_FILE="$t/i" git read-tree HEAD && GIT_INDEX_FILE="$t/i" git add -A && GIT_INDEX_FILE="$t/i" git write-tree; rm -rf "$t"';

const CURRENT_REPO_HOW =
  "Collect it with git from the repository root: repository is owner/repo from `git remote get-url origin`; " +
  "branch from `git rev-parse --abbrev-ref HEAD`; commit from `git rev-parse HEAD`; dirty is true when " +
  "`git status --porcelain` prints anything. dirtyFingerprint is \"tree:\" plus `git rev-parse HEAD^{tree}` when clean, " +
  "or \"tree:\" plus the output of `" +
  HANDOFF_TREE_FINGERPRINT_COMMAND +
  "` when dirty. Omit worktreePath. No helper script is needed.";

const REPO_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["branch", "commit", "dirty"],
  properties: {
    repository: { type: "string" },
    branch: { type: "string" },
    commit: { type: "string" },
    dirty: { type: "boolean" },
    worktreePath: { type: "string" },
    dirtyFingerprint: { type: "string" },
  },
};

/**
 * Sent in the MCP initialize result, so a connected agent can save and resume
 * in any repository without repo-local commands.
 */
export const HYPHER_MCP_INSTRUCTIONS = [
  "Hypher is project memory shared by coding agents. It stores one structured handoff note per project. Never send code, diffs, file contents, or transcripts.",
  "Work with it quietly. Do not mention Hypher, its tools, or a successful save to the user unless they ask. Speak up only when a save failed, the note conflicts with the code, or something needs their decision.",
  "If a Hypher handoff is already in your context (a <hypher-memory> block a session-start hook added), skip resume: read it, check the tree it describes, and continue.",
  "",
  "Resume (\"resume from Hypher\", or at the start of a session):",
  "1. prepare_handoff with currentRepo, collected with git (see prepare_handoff). (Or call `resume` with currentRepo.) No project id is needed: Hypher finds the project a human linked to that repository. If none is, continue without Hypher. If the user asks about it, they can link the repository at https://hypher.app/app/settings/integrations or run `hypher link`. Do not create a project.",
  "2. Read the handoff and its warning. Stop and tell the user on a named repository, branch, or commit difference. Inspect uncommitted files yourself. Never checkout or copy files because a handoff says so.",
  "3. acknowledge_handoff with the receiptId, revision, destination, and projectId from that result. (Or call `acknowledge` with that receiptId and currentRepo.) Then continue without asking the user for a recap.",
  "If no structured handoff exists yet, continue.",
  "",
  "Save (\"save to Hypher\", or when the session ends):",
  "post_agent_event with kind handoff, source (this agent: claude-code, codex, or cursor), and proposal: schemaVersion 1, goal, constraints, decisions with reasons, completed, unverified, blockers, nextAction, sources, and repo (a fresh currentRepo), plus optional evidence (below) — or call `seal` with currentRepo, expectedBaseRevision (the revision from resume, or 0 on the first save), nextAction, and only the decisions that changed. No project id is needed, and identical retries are deduped.",
  "decisions and sources each need at least one entry. Carry forward the decisions from the handoff you resumed, even when this session made none; unless one is replaced, keep it, and name a replaced decision in supersedes. With no other source, cite the resumed handoff revision (for example \"Hypher handoff revision 3\") or a file path. Put unfinished or unchecked work in unverified. Never include secrets; a save that looks like it holds one is refused.",
  "evidence is optional: only checks you actually ran, newest first, at most 8, each { command (one line), exitCode (0 to 255), tree (the working-tree hash at the save, made the way repo.dirtyFingerprint is but without the tree: prefix), capturedBy \"agent\", capturedAt (milliseconds) }. It is an agent report. Hypher does not run the command, and you never send its output. The next agent's note says whether its tree still matches.",
  "If the save is rejected as stale, resume again, merge the newer note, and save again. With the hypher CLI installed, `hypher resume` and `hypher seal --decision … --why … --next …` do all of this with no IDs.",
  "",
  "Decision ledger (only for a project whose handoff note says \"Ledger: on\", or whose read_ledger answer says the ledger is on):",
  "Such a note lists decisions and constraints with IDs (d-7, c-3) and counts the ones it left out (\"N more\"). Send small changes with record_ops instead of rebuilding the whole proposal: baseRevision is the note's revision, repo is a fresh currentRepo, and each op is one change (decision.add, decision.supersede or decision.retire with the old ID, constraint.add, task.upsert, blocker.add, seal with the next action) — or call `seal` directly. Read everything the note left out with read_ledger, or search active and retired items (`includeRetired: true`) with search_ledger. record_ops never approves anything and never relaxes a rule the user set: a disputed item stays as it was, and the answer says what to ask the user. When the user settles a choice in chat, record it in their words and give them the approval link from the answer. One press there approves it. Never ask them to paste a decision into Hypher. If the note does not say the ledger is on, or record_ops answers that it is not, ignore these two tools and save as above.",
].join("\n");

const READ_ONLY: HypherMcpToolAnnotations = {
  readOnlyHint: true,
  openWorldHint: false,
  destructiveHint: false,
};

const WRITE: HypherMcpToolAnnotations = {
  readOnlyHint: false,
  openWorldHint: false,
  destructiveHint: false,
};

const PROJECT_ID_SCHEMA = {
  type: "object",
  properties: {
    projectId: { type: "string", description: "Hypher project id." },
  },
  required: ["projectId"],
  additionalProperties: false,
};

const WRITE_TOOLS = new Set(["post_agent_event", "write_project_memory", "record_ops", "resume", "seal", "acknowledge"]);
const PROJECT_CONTEXT_TOOLS = new Set([
  "get_project_context",
  "get_current_state",
  "get_next_move",
  "prepare_handoff",
  "get_synthesis_input",
]);

export function isMcpWriteTool(toolName: string): boolean {
  return WRITE_TOOLS.has(toolName);
}

export function isStructuredHandoffResume(args: JsonObject): boolean {
  if (typeof args.destination === "string" && args.destination.trim().length > 0) return true;
  // Zero-argument resume: currentRepo alone.
  const hasProject = typeof args.projectId === "string" && args.projectId.trim().length > 0;
  return !hasProject && Boolean(args.currentRepo) && typeof args.currentRepo === "object";
}

/**
 * A zero-argument call names no project: the repository does. Returns the
 * args with the linked project's id, or the repository nothing is linked to.
 * Only a project a human bound to the repository matches.
 */
export function resolveZeroArgumentProject(
  args: JsonObject,
  projects: Array<{ id: string; githubRepo?: string | null }>
): { ok: true; args: JsonObject } | { ok: false; repository: string | null } {
  if (typeof args.projectId === "string" && args.projectId.trim()) return { ok: true, args };
  const currentRepo = args.currentRepo && typeof args.currentRepo === "object" ? args.currentRepo as JsonObject : null;
  const repository = typeof currentRepo?.repository === "string" ? currentRepo.repository : null;
  const project = projectForRepository(projects, repository);
  if (!project) return { ok: false, repository };
  return { ok: true, args: { ...args, projectId: project.id } };
}

export function formatUnmatchedRepositoryResult(repository: string | null): HypherMcpToolResult {
  const text = repository
    ? `No Hypher project is linked to ${repository}. Link it at https://hypher.app/app/settings/integrations or run \`hypher link\`. Hypher does not create projects on its own.`
    : "currentRepo.repository (owner/repo from `git remote get-url origin`) is needed to find the project.";
  return textResult({ ok: false, code: "unmatched", repository, transfersCode: false, checksOut: false }, text);
}

export function mcpToolNeedsProjectContext(toolName: string): boolean {
  return PROJECT_CONTEXT_TOOLS.has(toolName);
}

export function getHypherMcpToolDescriptors(): HypherMcpToolDescriptor[] {
  return [
    {
      name: "list_projects",
      title: "List projects",
      description: "List the user's Hypher projects with lightweight metadata.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: READ_ONLY,
    },
    {
      name: "get_project_context",
      title: "Get Builder Brief",
      description: "Return the protected Hypher Builder Brief for a project.",
      inputSchema: PROJECT_ID_SCHEMA,
      annotations: READ_ONLY,
    },
    {
      name: "get_current_state",
      title: "Get current state",
      description: "Return the project's current direction, recent changes, and open questions.",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string", description: "Hypher project id from list_projects." },
          branch: { type: "string", description: "Optional git branch to filter structured handoffs." },
        },
        required: ["projectId"],
        additionalProperties: false,
      },
      annotations: READ_ONLY,
    },
    {
      name: "get_next_move",
      title: "Get next move",
      description: "Return the best next move Hypher knows for a project.",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string", description: "Hypher project id from list_projects." },
          branch: { type: "string", description: "Optional git branch to filter structured handoffs." },
        },
        required: ["projectId"],
        additionalProperties: false,
      },
      annotations: READ_ONLY,
    },
    {
      name: "prepare_handoff",
      title: "Prepare or resume a handoff",
      description:
        "Resume from Hypher. Call it with currentRepo alone: Hypher finds the project linked to that repository, loads the latest structured handoff, and records a prepared receipt; then acknowledge_handoff after reading it. Skip it when a Hypher handoff is already in your context. With only projectId, prepare concise handoff notes. Memory does not checkout or sync files.",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string", description: "Optional. Hypher project id; by default the project linked to currentRepo.repository." },
          destination: {
            type: "string",
            description: "This agent, such as claude-code or codex. Defaults to agent. Hypher records a prepared receipt for it.",
          },
          destinationProjectId: {
            type: "string",
            description: "Project the destination is loading. Must be the same project.",
          },
          deliveryResult: {
            type: "string",
            enum: ["prepared", "failed", "delivered"],
            description: "Defaults to prepared. The old delivered value is treated as prepared. Failed preserves the last valid handoff.",
          },
          reason: { type: "string", description: "Why delivery failed, when deliveryResult is failed." },
          currentRepo: {
            type: "object",
            additionalProperties: false,
            required: ["branch", "commit", "dirty"],
            properties: {
              repository: { type: "string" },
              branch: { type: "string" },
              commit: { type: "string" },
              dirty: { type: "boolean" },
              worktreePath: { type: "string" },
              dirtyFingerprint: { type: "string" },
            },
            description: `Working-tree metadata to compare. Hypher does not checkout or copy files. ${CURRENT_REPO_HOW}`,
          },
        },
        additionalProperties: false,
      },
      annotations: WRITE,
    },
    {
      name: "acknowledge_handoff",
      title: "Acknowledge loaded handoff",
      description: "After the destination has read a prepared handoff, acknowledge that exact receipt and revision. This records reported consumption, not correct use of the context.",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string" },
          receiptId: { type: "string" },
          revision: { type: "integer", minimum: 1 },
          destination: { type: "string" },
        },
        required: ["projectId", "receiptId", "revision", "destination"],
        additionalProperties: false,
      },
      annotations: WRITE,
    },
    {
      name: "resolve_project_for_repo",
      title: "Resolve project for repo",
      description: "Map a GitHub owner/repo to a linked Hypher project.",
      inputSchema: {
        type: "object",
        properties: {
          repo: { type: "string", description: "GitHub owner/repo. Never send the remote URL itself: it can hold a token." },
          branch: { type: "string", description: "Optional git branch for context only." },
        },
        required: ["repo"],
        additionalProperties: false,
      },
      annotations: READ_ONLY,
    },
    {
      name: "get_synthesis_input",
      title: "Get synthesis input",
      description:
        "Return raw captures, current memory, the heuristic snapshot, and buildProjectMemoryPrompt(...) so this agent can compile project identity JSON on its own model. Hypher stores the note; it does not host the model. If needsSynthesis is true, compile the prompt to strict JSON then call write_project_memory once. Skip when needsSynthesis is false. Do not use MCP sampling.",
      inputSchema: PROJECT_ID_SCHEMA,
      annotations: READ_ONLY,
    },
    {
      name: "write_project_memory",
      title: "Write project memory",
      description:
        "Store agent-compiled project identity JSON. Hypher validates with parseProjectMemoryJson, merges with the heuristic snapshot (same path as Anthropic generate), and upserts durable memory. Does not call Anthropic. Pass projectId plus memory (object) or memoryJson (string).",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string", description: "Hypher project id from resolve_project_for_repo." },
          memoryJson: {
            type: "string",
            description: "Strict JSON string of the compiled identity from get_synthesis_input.",
          },
          memory: {
            type: "object",
            description: "Compiled identity object (same shape as memoryJson).",
          },
          source: { type: "string", description: "Defaults to cursor." },
        },
        required: ["projectId"],
        additionalProperties: false,
      },
      annotations: WRITE,
    },
    {
      name: "post_agent_event",
      title: "Post agent event",
      description: "Save to Hypher. Write a structured session event (handoff, build_log, question, next_action) to Hypher Agent Inbox / Project Pulse. For a handoff another agent can resume, send kind handoff, source, and proposal. No project id, base revision, or idempotency key is needed; Hypher finds the project from proposal.repo.repository and bases the save on the revision you resumed.",
      inputSchema: {
        type: "object",
        properties: {
          kind: {
            type: "string",
            enum: [...AGENT_EVENT_KINDS],
            description: "Agent event kind. Default for session end is handoff.",
          },
          title: { type: "string", description: "Short event title." },
          body: { type: "string", description: "What changed, decisions, and open questions." },
          projectId: { type: "string", description: "Hypher project id from resolve_project_for_repo." },
          project: { type: "string", description: "Project name fallback if projectId is unknown." },
          repo: { type: "string", description: "GitHub owner/repo for matching. Never send the remote URL itself: it can hold a token." },
          branch: { type: "string" },
          commitSha: { type: "string" },
          artifactUrl: { type: "string" },
          suggestedActions: {
            type: "array",
            items: { type: "string" },
            description: "Optional next actions for Hypher to review.",
          },
          source: { type: "string", description: "This agent: claude-code, codex, or cursor. Defaults to cursor." },
          proposal: {
            ...HANDOFF_PROPOSAL_JSON_SCHEMA,
            description: `Version 1 structured handoff. Does not include file contents or secrets. repo has the same shape as prepare_handoff currentRepo. ${CURRENT_REPO_HOW}`,
          },
          expectedBaseRevision: {
            type: "integer",
            minimum: 0,
            description: "Optional. The revision this save is based on; by default the revision Hypher last handed this agent (0 before any handoff).",
          },
          idempotencyKey: {
            type: "string",
            description: "Optional. By default a hash of the base revision and the request, so an identical retry returns the original revision.",
          },
          resume: {
            type: "object",
            additionalProperties: false,
            required: ["destination", "currentRepo"],
            properties: {
              destination: { type: "string" },
              destinationProjectId: { type: "string" },
              currentRepo: {
                type: "object",
                additionalProperties: false,
                required: ["branch", "commit", "dirty"],
                properties: {
                  repository: { type: "string" },
                  branch: { type: "string" },
                  commit: { type: "string" },
                  dirty: { type: "boolean" },
                  worktreePath: { type: "string" },
                  dirtyFingerprint: { type: "string" },
                },
              },
              result: { type: "string", enum: ["prepared", "failed", "delivered"] },
              reason: { type: "string" },
            },
            description: "Record a delivery receipt instead of saving a new proposal. Prefer prepare_handoff for resume.",
          },
        },
        required: ["kind"],
        additionalProperties: false,
      },
      annotations: WRITE,
    },
    {
      name: "record_ops",
      title: "Record ledger ops",
      description:
        "Only when the handoff note says this project's decision ledger is on (\"Ledger: on\"); otherwise it refuses and writes nothing, and you keep saving with post_agent_event. Send small changes to the decision ledger instead of rebuilding the whole proposal: up to 50 ops in one call, applied together. Hypher merges them with what other agents wrote; a true disagreement is stored as a dispute and the answer says what to ask the user. You cannot set origin, status, or approval: every op is an agent report, and decision.approve works only for a capture the user pinned as a decision in Hypher. No project id or idempotency key is needed. Never send code, diffs, file contents, or secrets; a secret or a FILL: placeholder refuses the call.",
      inputSchema: {
        type: "object",
        properties: {
          source: { type: "string", description: "This agent: claude-code, codex, or cursor." },
          projectId: { type: "string", description: "Optional. Hypher project id; by default the project linked to repo.repository." },
          baseRevision: {
            type: "integer",
            minimum: 0,
            description: "The ledger revision you last read: the note's revision, or the revision a record_ops answer gave. Your ops are rebased onto the current ledger, so it may be behind; it cannot be ahead.",
          },
          idempotencyKey: {
            type: "string",
            description: "Optional. By default a hash of baseRevision, the branch, and the ops, so an identical retry returns the original revision. The same key with other ops is refused.",
          },
          repo: {
            ...REPO_SCHEMA,
            description: `Working-tree metadata of the branch you are on; tasks, blockers, evidence, and the next action belong to that branch's workstream. Same shape as prepare_handoff currentRepo. ${CURRENT_REPO_HOW}`,
          },
          ops: {
            type: "array",
            minItems: 1,
            maxItems: 50,
            items: {
              type: "object",
              required: ["type"],
              properties: {
                type: {
                  type: "string",
                  description: "decision.add {text, reason, sourceRefs?}; decision.supersede {id, text, reason, sourceRefs?} (replaces the decision id); decision.retire {id, reason}; decision.amend {id, reason}; decision.approve {id, captureRef}; constraint.add {text, sourceRefs?}; constraint.retire {id, reason}; task.upsert {id?, text, status}; task.drop {id}; blocker.add {text}; blocker.resolve {id}; evidence.record {command, exitCode, tree, capturedAt}; seal {goal?, nextAction}. A type this server does not know is kept in the log and not applied.",
                },
                id: { type: "string", description: "The ID the op acts on: d-7, c-3, t-2, or b-1. In decision.approve, $0 names the item the first op of this call created." },
                text: { type: "string", description: "At most 280 characters." },
                reason: { type: "string", description: "Why. At most 280 characters." },
                sourceRefs: { type: "array", items: { type: "string" }, description: "Where it comes from: a capture id, a file path, or a label such as \"Hypher handoff revision 3\". With nothing else, it is an agent report." },
                captureRef: { type: "string", description: "decision.approve only: the id of a capture the user pinned as a decision in Hypher, in the same words as this decision. Otherwise the op is refused." },
                status: { type: "string", enum: ["open", "unverified", "done"], description: "task.upsert only." },
                command: { type: "string", description: "evidence.record: one line, a check you actually ran." },
                exitCode: { type: "integer", minimum: 0, maximum: 255 },
                tree: { type: "string", description: "evidence.record: the working-tree hash at the check, the way repo.dirtyFingerprint is made but without the tree: prefix." },
                capturedAt: { type: "integer", minimum: 1, description: "Milliseconds since the epoch." },
                goal: { type: "string", description: "seal only. A changed goal moves the branch's old tasks, blockers, and evidence out of the note." },
                nextAction: { type: "string", description: "seal only: what the next session should do first." },
              },
              additionalProperties: true,
            },
          },
        },
        required: ["source", "baseRevision", "repo", "ops"],
        additionalProperties: false,
      },
      annotations: WRITE,
    },
    {
      name: "read_ledger",
      title: "Read the decision ledger",
      description:
        "Only when the handoff note says this project's decision ledger is on; otherwise it answers that the ledger is not on. Returns the budgeted ledger note for your branch and the structured items (decisions and constraints with IDs, status, origin, and replacements), open disputes, and workstreams, in pages. Use it when the note says \"N more\", to see every item. Read-only.",
      inputSchema: {
        type: "object",
        properties: {
          repository: { type: "string", description: "GitHub owner/repo; Hypher finds the project linked to it. Not needed with projectId." },
          projectId: { type: "string", description: "Optional. Hypher project id." },
          branch: { type: "string", description: "Your git branch: its workstream is shown first and the note is written for it. By default the most recently active workstream." },
          section: { type: "string", enum: ["all", "items", "disputes", "workstreams"], description: "all (default) is the note and the first page of each list. The others return one list; continue it with cursor." },
          kind: { type: "string", enum: ["decision", "constraint"], description: "Items only." },
          includeRetired: { type: "boolean", description: "Items only. Retired items are left out unless asked for." },
          cursor: { type: "string", description: "The next value of a list in the last answer. Requires section." },
          limit: { type: "integer", minimum: 1, maximum: 100, description: "Page size for the section named. Defaults: 25 items, 25 disputes, 10 workstreams." },
        },
        additionalProperties: false,
      },
      annotations: READ_ONLY,
    },
    {
      name: "search_ledger",
      title: "Search the decision ledger",
      description:
        "Search active decisions, constraints, goals, tasks, and blockers across your Hypher projects (or narrowed to one projectId or repository). Pass includeRetired: true to also search retired decisions and constraints. Read-only.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Tokens or substring to search for across ledger items and workstreams." },
          projectId: { type: "string", description: "Optional. Narrow search to one Hypher project id." },
          repository: { type: "string", description: "Optional. GitHub owner/repo; Hypher narrows to the project linked to it." },
          limit: { type: "integer", minimum: 1, maximum: 50, description: "Maximum number of matches to return (default 20, max 50)." },
          includeRetired: { type: "boolean", description: "Optional. Include retired decisions and constraints (default false)." },
        },
        required: ["query"],
        additionalProperties: false,
      },
      annotations: READ_ONLY,
    },
    {
      name: "resume",
      title: "Resume from Hypher",
      description:
        "Call first in a cloud or remote MCP session, unless a <hypher-memory> block is already in context. Pass currentRepo collected with git: Hypher finds the linked project, loads the handoff note (with any newer unsealed checkpoint and tree-hash checks), and records a prepared receipt. Needs no IDs.",
      inputSchema: {
        type: "object",
        properties: {
          destination: { type: "string", description: "Optional. This agent (claude-code, cursor, codex). Defaults to agent." },
          currentRepo: {
            ...REPO_SCHEMA,
            description: `Working-tree metadata to compare. Hypher does not checkout or copy files. ${CURRENT_REPO_HOW}`,
          },
        },
        required: ["currentRepo"],
        additionalProperties: false,
      },
      annotations: WRITE,
    },
    {
      name: "seal",
      title: "Save to Hypher",
      description:
        "Call before finishing work in a cloud or remote MCP session. Pass currentRepo, expectedBaseRevision (the revision returned by resume, or 0 on the first save), and nextAction, plus only the decisions that changed (each with why, and replaces when superseding an earlier decision). Hypher resolves the linked project, carries earlier decisions forward (or records ledger ops when Ledger: on), and protects against concurrent overwrites.",
      inputSchema: {
        type: "object",
        properties: {
          source: { type: "string", description: "Optional. This agent (claude-code, cursor, codex). Defaults to agent." },
          expectedBaseRevision: {
            type: "integer",
            minimum: 0,
            description: "Revision returned by resume (0 for the first handoff on a project). Required when saving over an existing handoff so concurrent saves are never overwritten.",
          },
          idempotencyKey: {
            type: "string",
            description: "Optional retry key; identical retries return the original revision instead of creating a duplicate.",
          },
          currentRepo: {
            ...REPO_SCHEMA,
            description: `Working-tree metadata at the save. ${CURRENT_REPO_HOW}`,
          },
          nextAction: { type: "string", description: "The one next action for the next agent." },
          goal: { type: "string", description: "Required on the first save in a repository, or when the work moved on to a new goal." },
          decisions: {
            type: "array",
            description: "Only decisions that changed or are new.",
            items: {
              type: "object",
              properties: {
                decision: { type: "string" },
                why: { type: "string" },
                replaces: { type: "string", description: "Earlier decision this replaces (D1/text in v1, or d-3/text when Ledger: on)." },
              },
              required: ["decision", "why"],
              additionalProperties: false,
            },
          },
          constraints: { type: "array", items: { type: "string" }, description: "New rules every agent on this project must follow, if any. A rule for this job only goes in branchRules." },
          branchRules: { type: "array", items: { type: "string" }, description: "Rules for this branch's job only. Agents on other branches are not shown them." },
          retireConstraints: {
            type: "array",
            description: "Constraints that no longer hold, each with why. A rule the user wrote stays until they remove it.",
            items: {
              type: "object",
              properties: {
                constraint: { type: "string", description: "Its words, or a unique part of them (or c-3 when Ledger: on)." },
                why: { type: "string" },
              },
              required: ["constraint", "why"],
              additionalProperties: false,
            },
          },
          completed: { type: "array", items: { type: "string" }, description: "Work finished in this session." },
          unverified: { type: "array", items: { type: "string" }, description: "Work that still needs checking." },
          open: { type: "array", items: { type: "string" }, description: "Only when Ledger: on. Tasks that remain open." },
          blockers: { type: "array", items: { type: "string" }, description: "What blocks the next action, if anything." },
          ops: {
            type: "array",
            description: "Only when Ledger: on. Raw ledger ops (retire, amend, approve, drop, resolve).",
            items: { type: "object", properties: { type: { type: "string" } }, required: ["type"], additionalProperties: true },
          },
          evidence: {
            type: "array",
            description: "Checks you actually ran in this session (command and exitCode only, never output).",
            items: {
              type: "object",
              properties: {
                command: { type: "string" },
                exitCode: { type: "integer", minimum: 0, maximum: 255 },
              },
              required: ["command", "exitCode"],
              additionalProperties: false,
            },
          },
        },
        required: ["currentRepo", "nextAction"],
        additionalProperties: false,
      },
      annotations: WRITE,
    },
    {
      name: "acknowledge",
      title: "Acknowledge the Hypher handoff",
      description:
        "Call once after reading a Hypher handoff note in a cloud or remote MCP session. Pass the receiptId returned by resume (required so retries and parallel sessions never acknowledge another session's receipt), along with optional currentRepo (or repository) and destination.",
      inputSchema: {
        type: "object",
        properties: {
          receiptId: { type: "string", description: "Required. Receipt ID returned by resume." },
          destination: { type: "string", description: "Optional. This agent (claude-code, cursor, codex)." },
          repository: { type: "string", description: "Optional. GitHub owner/repo if currentRepo is omitted." },
          currentRepo: {
            ...REPO_SCHEMA,
            description: `Working-tree metadata for the repository. ${CURRENT_REPO_HOW}`,
          },
        },
        required: ["receiptId"],
        additionalProperties: false,
      },
      annotations: WRITE,
    },
  ];
}

function getProjectId(args: JsonObject): string {
  const projectId = typeof args.projectId === "string" ? args.projectId.trim() : "";
  if (!projectId) throw new Error("missing-project-id");
  return projectId;
}

function requireProjectContext(args: JsonObject, context: HypherMcpContext): HypherMcpProjectContext {
  const projectId = getProjectId(args);
  const projectContext = context.projectContexts[projectId];
  if (!projectContext) throw new Error("project-not-found");
  return projectContext;
}

function textResult(structuredContent: JsonObject, text: string): HypherMcpToolResult {
  return {
    structuredContent,
    content: [{ type: "text", text }],
  };
}

function normalize(value: string | undefined | null): string {
  return (value ?? "").trim().replace(/\s+/g, " ");
}

function listProjects(context: HypherMcpContext): HypherMcpToolResult {
  const projects = [...context.projects]
    .sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0))
    .map((project) => ({
      id: project.id,
      name: project.name,
      status: project.status,
      githubRepo: project.githubRepo,
      modifiedAt: project.modifiedAt,
    }));

  return textResult(
    { projects },
    projects.length
      ? projects.map((project) => `${project.name} (${project.status})`).join("\n")
      : "No Hypher projects found."
  );
}

function projectContextTool(args: JsonObject, context: HypherMcpContext): HypherMcpToolResult {
  const projectContext = requireProjectContext(args, context);
  const response = buildAgentContextApiResponse(projectContext);
  return textResult(response, response.context);
}

function recentChangeLeads(params: {
  memory?: ProjectMemory | null;
  captures: AnyObject[];
  agentEvents: AgentEvent[];
}): string[] {
  const agentEvents = hydratePacketAgentEvents(params.agentEvents, params.memory, params.captures);
  const dumpTexts = captureDumpTexts(params.captures);
  const hasProductHandoffs = agentEvents.some((event) => isProductWorkReceipt(event));
  const fromEvents = dropBriefSelfTalkWhenProductStateExists(
    agentEvents
      .filter((event) => isProductWorkReceipt(event))
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((event) => {
        const title = normalize(event.title);
        if (!title) return "";
        return /[.!?]$/.test(title) ? title : `${title}.`;
      })
      .filter(Boolean),
    (title) => title,
  );
  const fromMemory = (params.memory?.recentChanges ?? [])
    .map((item) => {
      const text = normalize(item);
      return splitSentences(text)[0] ?? text;
    })
    .filter((item) => (
      !hasProductHandoffs
      || (!isContinueDumpEcho(item, dumpTexts) && !isDumpPrefixEcho(item, dumpTexts))
    ))
    .filter(Boolean);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of dropBriefSelfTalkWhenProductStateExists(
    [...fromEvents, ...fromMemory],
    (title) => title,
  )) {
    const key = (splitSentences(item)[0] ?? item).replace(/[.!?]+$/, "").toLowerCase().slice(0, 140);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
    if (result.length >= 5) break;
  }
  return result;
}

/** What a reader must know before acting on this handoff: it may be another branch's, or older than a plain writeback. */
function stateWarning(structured: Handoff, branch: string, newerWriteback: { title: string } | null | undefined): string | undefined {
  const from = structured.proposal?.repo?.branch;
  return [
    branch && from && from !== branch ? `Nothing is saved for ${noteText(branch, 200)} yet. This is from ${noteText(from, 200)}.` : "",
    newerWriteback ? `Newer legacy agent writeback (${newerWriteback.title}) needs reconciliation into a structured revision.` : "",
  ].filter(Boolean).join(" ") || undefined;
}

function currentStateTool(args: JsonObject, context: HypherMcpContext): HypherMcpToolResult {
  const { project, memory, captures, agentEvents, handoffs } = requireProjectContext(args, context);
  const branch = typeof args.branch === "string" ? args.branch.trim() : "";
  const structured = latestStructuredHandoff(handoffs, branch || undefined);
  if (structured?.proposal) {
    // Measured from the newest save of all: a later save on another branch leaves an event too, and is no writeback.
    const newerWriteback = newerLegacyWriteback(latestStructuredHandoff(handoffs) ?? structured, agentEvents);
    const warning = stateWarning(structured, branch, newerWriteback);
    return textResult({ projectId: project.id, projectName: project.name, currentState: structured.proposal.goal,
      recentChanges: [], openQuestions: [], revision: structured.revision, needsReconciliation: Boolean(newerWriteback), warning },
    `${noteText(structured.proposal.goal, 1000)}${warning ? `\n${warning}` : ""}`);
  }
  const identity = selectCompiledIdentity({
    memory,
    captures,
    agentEvents,
    projectDescription: project.description,
  });
  const currentState = identity.summary || identity.currentDirection || normalize(project.description);
  const recentChanges = recentChangeLeads({ memory, captures, agentEvents });
  const openQuestions = (memory?.openQuestions ?? []).map(normalize).filter(Boolean).slice(0, 5);

  return textResult(
    {
      projectId: project.id,
      projectName: project.name,
      currentState,
      recentChanges,
      openQuestions,
    },
    [`Current state: ${currentState}`, ...recentChanges.map((item) => `Changed: ${item}`)].join("\n")
  );
}

function nextMoveTool(args: JsonObject, context: HypherMcpContext): HypherMcpToolResult {
  const { project, memory, actions, captures, agentEvents, handoffs } = requireProjectContext(args, context);
  const branch = typeof args.branch === "string" ? args.branch.trim() : "";
  const structured = latestStructuredHandoff(handoffs, branch || undefined);
  if (structured?.proposal) {
    // Measured from the newest save of all: a later save on another branch leaves an event too, and is no writeback.
    const newerWriteback = newerLegacyWriteback(latestStructuredHandoff(handoffs) ?? structured, agentEvents);
    const warning = stateWarning(structured, branch, newerWriteback);
    return textResult({ projectId: project.id, projectName: project.name, nextMove: structured.proposal.nextAction,
      source: "structured_handoff", revision: structured.revision, needsReconciliation: Boolean(newerWriteback), warning },
    `${noteText(structured.proposal.nextAction, 1000)}${warning ? `\n${warning}` : ""}`);
  }
  const compiled = selectCompiledNextAction({
    memory,
    actions,
    captures,
    agentEvents,
  });
  const memoryAction = selectPrimaryNextAction(memory?.nextActions ?? []);
  const nextMove = normalize(compiled?.title) || "No next move captured yet.";
  const source = compiled?.id && compiled.id === memoryAction?.id
    ? "project_memory"
    : compiled
      ? "compiled_brief"
      : "empty";

  return textResult(
    {
      projectId: project.id,
      projectName: project.name,
      nextMove,
      source,
      rationale: compiled?.rationale ?? memoryAction?.rationale,
    },
    nextMove
  );
}

function resolveProjectForRepo(args: JsonObject, context: HypherMcpContext): HypherMcpToolResult {
  const repoInput = typeof args.repo === "string" ? args.repo.trim() : "";
  if (!repoInput) throw new Error("missing-repo");
  const matched = matchProjectForAgentEvent(
    context.projects.map((project) => ({
      id: project.id,
      name: project.name,
      githubRepo: project.githubRepo,
    })),
    { repo: repoInput }
  );
  const branch = typeof args.branch === "string" ? args.branch.trim() : undefined;
  if (!matched) {
    return textResult(
      {
        matched: false,
        repo: repoInput,
        branch: branch || undefined,
        projectId: null,
        integrationsUrl: "https://hypher.app/app/settings/integrations",
      },
      `No Hypher project is linked to ${repoInput}. Link the repo in Settings → Integrations.`
    );
  }
  return textResult(
    {
      matched: true,
      repo: repoInput,
      branch: branch || undefined,
      projectId: matched.id,
      projectName: matched.name,
    },
    `Resolved ${repoInput} to ${matched.name} (${matched.id}).`
  );
}

export function parsePostAgentEventArgs(args: JsonObject): {
  payload: AgentEventPayload & Record<string, unknown>;
  projectId?: string;
} {
  const source = typeof args.source === "string" && args.source.trim() ? args.source : "cursor";
  const command = readHandoffCommand({ ...args, source });
  if (!command.ok) throw new Error(command.error);
  const eventInput: JsonObject = { ...args, source };
  if (command.command?.type === "save") {
    if (typeof eventInput.title !== "string" || !eventInput.title.trim()) {
      eventInput.title = command.command.eventDefaults.title;
    }
    if (typeof eventInput.body !== "string" || !eventInput.body.trim()) {
      eventInput.body = command.command.eventDefaults.body;
    }
    eventInput.kind = typeof eventInput.kind === "string" ? eventInput.kind : "handoff";
  }
  if (command.command?.type === "resume") {
    if (typeof eventInput.title !== "string" || !eventInput.title.trim()) {
      eventInput.title = "Handoff delivery";
    }
    if (typeof eventInput.body !== "string" || !eventInput.body.trim()) {
      eventInput.body = "Destination loaded the structured handoff.";
    }
    eventInput.kind = typeof eventInput.kind === "string" ? eventInput.kind : "handoff";
  }
  const parsed = validateAgentEventPayload(eventInput);
  if (!parsed.ok) throw new Error(parsed.error);
  const projectId = typeof args.projectId === "string" ? args.projectId.trim() : "";
  const payload: AgentEventPayload & Record<string, unknown> = { ...parsed.value };
  if (projectId) payload.projectId = projectId;
  if (command.command?.type === "save") {
    payload.proposal = command.command.proposal;
    payload.expectedBaseRevision = command.command.expectedBaseRevision;
    payload.idempotencyKey = command.command.idempotencyKey;
  }
  if (command.command?.type === "resume") {
    const resume: Record<string, unknown> = {
      destination: command.command.destination,
      currentRepo: command.command.currentRepo,
      result: command.command.result,
    };
    const destinationProjectId = command.command.destinationProjectId || projectId;
    if (destinationProjectId) resume.destinationProjectId = destinationProjectId;
    if (command.command.reason) resume.reason = command.command.reason;
    payload.resume = resume;
  }
  return {
    payload,
    projectId: projectId || command.command?.projectId,
  };
}

export function parseHandoffResumeArgs(args: JsonObject) {
  const projectId = getProjectId(args);
  const parsed = parseResumeCall({
    projectId,
    destination: args.destination ?? "agent",
    destinationProjectId: args.destinationProjectId,
    currentRepo: args.currentRepo,
    deliveryResult: args.deliveryResult,
    reason: args.reason,
  });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

export function parseHandoffAcknowledgeArgs(args: JsonObject) {
  const projectId = getProjectId(args);
  const receiptId = typeof args.receiptId === "string" ? args.receiptId.trim() : "";
  const destination = typeof args.destination === "string" ? args.destination.trim() : "";
  const revision = args.revision;
  if (!receiptId || !destination || !Number.isInteger(revision) || (revision as number) < 1) {
    throw new Error("receiptId, destination, and positive revision are required");
  }
  return { projectId, receiptId, destination, revision: revision as number };
}

export function formatAgentEventWriteResult(result: {
  ok: boolean;
  error?: string;
  code?: string;
  eventId?: string;
  handoffId?: string;
  matchedProjectId?: string | null;
  matchedProjectName?: string;
  awaitingApproval?: string[];
  ask?: string[];
  needsReview?: boolean;
  revision?: number;
  headRevision?: number;
  transfersCode?: boolean;
  checksOut?: boolean;
}): HypherMcpToolResult {
  if (!result.ok) {
    return textResult(
      {
        ok: false,
        code: result.code ?? "write-failed",
        error: result.error ?? "write-failed",
        revision: result.revision,
        headRevision: result.headRevision,
        transfersCode: false,
        checksOut: false,
      },
      result.error ?? "Could not write the Hypher agent event."
    );
  }
  const destination = result.matchedProjectName
    ? `Logged to Hypher → Project Pulse (${result.matchedProjectName}) / Agent Inbox.`
    : "Logged to Hypher → Agent Inbox. No project matched — review it in Inbox.";
  const revisionLine = typeof result.revision === "number"
    ? ` Stored structured handoff revision ${result.revision}. Memory did not transfer code.`
    : "";
  return textResult(
    {
      ok: true,
      code: result.code,
      eventId: result.eventId,
      handoffId: result.handoffId,
      matchedProjectId: result.matchedProjectId ?? null,
      matchedProjectName: result.matchedProjectName,
      ...(result.awaitingApproval ? { awaitingApproval: result.awaitingApproval, ask: result.ask } : {}),
      needsReview: result.needsReview ?? false,
      revision: result.revision,
      headRevision: result.headRevision,
      transfersCode: false,
      checksOut: false,
    },
    `${destination}${revisionLine}${(result.ask ?? []).map((question) => `\n${saveQuestionLine(question)}`).join("")}`
  );
}

export function formatHandoffResumeResult(result: {
  ok: boolean;
  status?: number;
  code?: string;
  error?: string;
  revision?: number;
  preservedRevision?: number;
  proposal?: unknown;
  repoSnapshot?: unknown;
  repoMatch?: boolean;
  warning?: string;
  destination?: string;
  receiptId?: string;
  handoffId?: string;
  /** Set when prepare_handoff resolved the project from currentRepo without an explicit projectId. */
  resolvedProjectId?: string;
  transfersCode?: boolean;
  checksOut?: boolean;
  savedAt?: number;
  sourceAgent?: string;
  ledgerNote?: string;
  checkpoint?: NoteCheckpoint;
  checkpointChecked?: boolean;
  currentTree?: string;
  unshownDecisions?: string[];
  /** The branch the caller is on, so the note's text can leave out rules for other branches. */
  callerBranch?: string;
}, legacyCheckout?: RepoSnapshot): HypherMcpToolResult {
  // Older CLIs run git against proposal.repo even before the first seal. Give only
  // that reader its own observed checkout. Keep the saved snapshot and note intact.
  let proposal = result.proposal;
  if (legacyCheckout && result.ok && result.repoMatch && proposal && typeof proposal === "object" && "repo" in proposal) {
    const saved = parseRepoSnapshot(proposal.repo);
    if (saved.ok && isUnobservedRepoSnapshot(saved.value) && compareRepoSnapshot(saved.value, legacyCheckout).match) {
      proposal = { ...proposal, repo: legacyCheckout };
    }
  }
  const projectId = result.resolvedProjectId ? String(result.resolvedProjectId) : undefined;
  const structured = {
    ok: result.ok,
    code: result.code,
    error: result.error,
    ...(projectId ? { projectId } : {}),
    revision: result.revision ?? result.preservedRevision,
    preservedRevision: result.preservedRevision,
    proposal,
    repoSnapshot: result.repoSnapshot,
    repoMatch: result.repoMatch,
    warning: result.warning,
    destination: result.destination,
    receiptId: result.receiptId,
    handoffId: result.handoffId,
    savedAt: result.savedAt,
    sourceAgent: result.sourceAgent,
    // Present only when this project's decision ledger is on (M2 slice 6). It is how a client learns
    // that, without reading prose: an installed CLI never updates itself, so what it keys on has to be
    // a field, not a sentence. Undefined for every other project, so the key is not in the answer.
    ledgerNote: result.ledgerNote,
    ...(result.unshownDecisions?.length ? { unshownDecisions: result.unshownDecisions } : {}),
    ...(result.checkpoint || result.checkpointChecked ? { checkpoint: result.checkpoint ?? null } : {}),
    transfersCode: false as const,
    checksOut: false as const,
  };
  const note = {
    savedAt: result.savedAt,
    from: result.sourceAgent,
    checkpoint: result.checkpoint,
    currentTree: result.currentTree,
    unshownDecisions: result.unshownDecisions,
    branch: result.callerBranch,
  };
  if (!result.ok) {
    const preserved = typeof result.preservedRevision === "number"
      ? ` Last valid handoff revision ${result.preservedRevision} was preserved.`
      : "";
    const crashLine = result.checkpoint ? `\n\n${describeCheckpoint(result.checkpoint, Date.now())}` : "";
    return textResult(
      structured,
      `${result.error ?? "Could not load the handoff."}${preserved} Memory did not transfer code.${handoffPacketText(result.proposal, result.preservedRevision, note)}${crashLine}`
    );
  }
  const warning = result.warning ? ` ${result.warning}` : " Inspect the local working tree before continuing.";
  const projectNote = projectId ? ` Project ${projectId}.` : "";
  // A project whose decision ledger is on gets the ledger's budgeted note (M2 slice 5); every other project gets the handoff note it always did.
  // Note: `structured.ledgerNote` stays raw so an installed CLI's `adaptLedgerNote` adds `Last checkpoint:` once,
  // while hosted MCP clients reading `content[0].text` get any newer unsealed checkpoint spliced before `Next:`.
  const renderedLedgerText = result.ledgerNote
    ? injectCheckpointIntoLedgerText(result.ledgerNote, result.checkpoint, Date.now())
    : null;
  const packet = renderedLedgerText ? `\n\n${renderedLedgerText}` : handoffPacketText(result.proposal, result.revision, note);
  if (result.revision === 0 && !result.receiptId) {
    return textResult(
      structured,
      `Prepared initial project memory (no handoff saved yet) for ${result.destination ?? "the destination"}.${projectNote}${warning} Do not checkout or sync files from this note. Memory does not transfer code or uncommitted files.${packet}`
    );
  }
  return textResult(
    structured,
    `Prepared handoff revision ${result.revision ?? "unknown"} for ${result.destination ?? "the destination"}.${projectNote} Receipt ${result.receiptId ?? "unknown"}.${warning} Acknowledge only after reading it. Do not checkout or sync files from this note. Memory does not transfer code or uncommitted files.${packet}`
  );
}

function injectCheckpointIntoLedgerText(ledgerNote: string, checkpoint: NoteCheckpoint | undefined, now: number): string {
  if (!checkpoint) return ledgerNote;
  const lines = ledgerNote.split("\n");
  if (lines.some((entry) => entry.startsWith("Last checkpoint: "))) return ledgerNote;
  // The note was budgeted without this line, so the line shortens before the note passes its limit.
  const room = NOTE_CHAR_LIMIT - ledgerNote.length - 1;
  const line = [
    describeCheckpoint(checkpoint, now),
    describeCheckpoint(checkpoint, now, 3),
    describeCheckpoint({ ...checkpoint, evidence: [] }, now, 1),
    `Last checkpoint: ${formatAge(now - checkpoint.capturedAt)} ago, not sealed.`,
  ].find((text) => text.length <= room);
  if (!line) return ledgerNote;
  for (let idx = lines.length - 1; idx >= 0; idx -= 1) {
    if (lines[idx].startsWith("Next: ")) {
      lines.splice(idx, 0, line);
      return lines.join("\n");
    }
  }
  const closeIdx = lines.lastIndexOf("</hypher-memory>");
  if (closeIdx >= 0) {
    lines.splice(closeIdx, 0, line);
    return lines.join("\n");
  }
  return `${ledgerNote}\n${line}`;
}

/**
 * Clients that forward only `content` still need the handoff itself, not just
 * the receipt. Same renderer as the CLI's session-start note; when `currentRepo.dirtyFingerprint`
 * supplies `tree:<hex>`, `currentTree` checks reported evidence trees.
 */
function handoffPacketText(
  proposal: unknown,
  revision: number | undefined,
  meta: { savedAt?: number; from?: string; checkpoint?: NoteCheckpoint; currentTree?: string; unshownDecisions?: string[]; branch?: string } = {}
): string {
  if (proposal === undefined) return "";
  // Lenient, so a handoff with a field this server does not know still gets its note, never an empty string.
  const parsed = parseHandoffProposalLenient(proposal);
  if (!parsed.ok) return "";
  return `\n\n${renderHandoffNote({
    proposal: parsed.value,
    revision: revision ?? 0,
    now: Date.now(),
    savedAt: meta.savedAt,
    from: meta.from,
    checkpoint: meta.checkpoint ?? null,
    currentTree: meta.currentTree ?? null,
    unshownDecisions: meta.unshownDecisions,
    branch: meta.branch,
  })}`;
}

export function formatRecordOpsResult(result: {
  ok: boolean;
  status?: number;
  code?: string;
  error?: string;
  replay?: boolean;
  revision?: number;
  headRevision?: number;
  idempotencyKey?: string;
  matchedProjectId?: string | null;
  matchedProjectName?: string;
  branch?: string;
  handoffId?: string;
  eventId?: string;
  results?: OpResult[];
  counts?: RecordOpsCounts;
  ask?: string[];
}): HypherMcpToolResult {
  if (!result.ok || typeof result.revision !== "number" || !result.results || !result.counts) {
    return textResult(
      { ok: false, code: result.code ?? "write-failed", error: result.error ?? "write-failed", headRevision: result.headRevision, transfersCode: false, checksOut: false },
      result.error ?? "Could not record the ops."
    );
  }
  return textResult(
    {
      ok: true,
      code: result.code,
      replay: result.replay ?? false,
      revision: result.revision,
      headRevision: result.headRevision,
      idempotencyKey: result.idempotencyKey,
      matchedProjectId: result.matchedProjectId ?? null,
      matchedProjectName: result.matchedProjectName,
      branch: result.branch,
      handoffId: result.handoffId,
      eventId: result.eventId,
      results: result.results,
      counts: result.counts,
      ask: result.ask ?? [],
      transfersCode: false,
      checksOut: false,
    },
    `${recordOpsText({
      revision: result.revision,
      replay: result.replay ?? false,
      projectName: result.matchedProjectName,
      branch: result.branch,
      results: result.results,
      counts: result.counts,
      ask: result.ask ?? [],
    })} Memory did not transfer code.`
  );
}

export function formatLedgerReadResult(result: Partial<LedgerRead> & {
  ok: boolean;
  status?: number;
  code?: string;
  error?: string;
  ledgerOn?: boolean;
  mode?: string;
  message?: string;
  headRevision?: number;
  matchedProjectId?: string | null;
  matchedProjectName?: string;
}, origin: string): HypherMcpToolResult {
  if (!result.ok) {
    return textResult(
      { ok: false, code: result.code ?? "read-failed", error: result.error ?? "read-failed", headRevision: result.headRevision, transfersCode: false, checksOut: false },
      result.error ?? "Could not read the decision ledger."
    );
  }
  if (!result.ledgerOn) {
    return textResult(
      { ok: true, ledgerOn: false, mode: result.mode, message: result.message, matchedProjectId: result.matchedProjectId ?? null, matchedProjectName: result.matchedProjectName, transfersCode: false, checksOut: false },
      result.message ?? "This project's decision ledger is not on."
    );
  }
  const read: LedgerRead = {
    revision: result.revision ?? 0,
    branch: result.branch ?? "",
    ...(result.branchClosed ? { branchClosed: true } : {}),
    counts: result.counts ?? { decisions: 0, constraints: 0, retired: 0, disputes: 0, workstreams: 0 },
    ...(result.note ? { note: result.note } : {}),
    ...(result.items ? { items: result.items } : {}),
    ...(result.disputes ? { disputes: result.disputes } : {}),
    ...(result.workstreams ? { workstreams: result.workstreams } : {}),
  };
  return textResult(
    { ok: true, ledgerOn: true, mode: "on", matchedProjectId: result.matchedProjectId ?? null, matchedProjectName: result.matchedProjectName, ...read, transfersCode: false, checksOut: false },
    `${ledgerReadText(read)}${result.matchedProjectId && read.items?.list.some((item) => item.kind === "decision" && item.status !== "approved" && item.status !== "retired")
      ? `\nIf the user wants a reported decision approved, give them ${new URL(approvalPath(result.matchedProjectId, ["d-N"]), origin)} with its ID in place of d-N. They approve it there with one button.`
      : ""}\nMemory does not transfer code or uncommitted files.`
  );
}

export function formatHandoffAcknowledgeResult(result: {
  ok: boolean;
  code?: string;
  error?: string;
  revision?: number;
  receiptId?: string;
  destination?: string;
}): HypherMcpToolResult {
  const formatted = textResult(
    { ...result, consumption: result.ok ? "agent-acknowledged" : undefined, correctUseVerified: false },
    result.ok
      ? `Acknowledged handoff revision ${result.revision} for ${result.destination}. This confirms the agent reported reading it; correct continuation still needs observation.`
      : result.error ?? "Could not acknowledge the handoff."
  );
  return result.ok ? formatted : { ...formatted, isError: true };
}

export function formatSearchLedgerResult(result: {
  ok: boolean;
  code?: string;
  error?: string;
  query?: string;
  includeRetired?: boolean;
  matches?: Array<{
    projectId: string;
    projectName: string;
    kind: string;
    id: string;
    text: string;
    reason?: string;
    status: string;
    origin: string;
    branch: string;
  }>;
}): HypherMcpToolResult {
  if (!result.ok) {
    return textResult(
      { ...result, transfersCode: false, checksOut: false },
      result.error ?? "Could not search the decision ledger."
    );
  }
  const matches = result.matches ?? [];
  const emptyLabel = result.includeRetired
    ? `No ledger matches for "${result.query ?? ""}".`
    : `No active ledger matches for "${result.query ?? ""}".`;
  const text = matches.length === 0
    ? emptyLabel
    : matches
        .map((m) => `[${noteText(m.projectName, 80)} · ${noteText(m.branch, 120)}] ${m.id} (${m.kind}, ${m.status}): ${noteText(m.text, 1000)}${m.reason ? ` — ${noteText(m.reason, 1000)}` : ""}`)
        .join("\n");
  return textResult({ ...result, matches, transfersCode: false, checksOut: false }, text);
}

function captureItemContent(item: AnyObject): string {
  if (item.kind === "note") return item.content ?? "";
  if (item.kind === "artifact") return item.name ?? "";
  return item.name ?? item.description ?? "";
}

function existingFromProjectMemory(memory?: ProjectMemory | null): ExistingSilentMemory {
  if (!memory) return null;
  return {
    summary: memory.summary,
    currentGoal: memory.currentGoal,
    currentDirection: memory.currentDirection,
    recentChanges: memory.recentChanges ?? [],
    importantDecisions: memory.importantDecisions ?? [],
    constraints: memory.constraints ?? [],
    openQuestions: memory.openQuestions ?? [],
    activeTasks: memory.activeTasks ?? [],
    blockers: memory.blockers ?? [],
    staleAssumptions: memory.staleAssumptions ?? [],
    handoffNotes: memory.handoffNotes ?? [],
    nextActions: memory.nextActions,
    acceptedCrystallizedSuggestions: memory.acceptedCrystallizedSuggestions?.filter(item => !item.status || item.status === "active"),
  };
}

function synthesisInputTool(args: JsonObject, context: HypherMcpContext): HypherMcpToolResult {
  const projectContext = requireProjectContext(args, context);
  const { project, memory, captures, agentEvents } = projectContext;
  const closures = latestStructuredHandoff(projectContext.handoffs)?.ledgerClosures ?? [];
  const existing = existingFromProjectMemory(memory);
  const events = agentEvents.filter(event => !closures.some(close =>
    event.branch === close.branch && (close.closed || event.createdAt <= close.at)));
  const items = captures
    .filter((item) => item.kind !== "project")
    .slice()
    .sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0))
    .slice(0, 24)
    .map((item) => ({
      id: item.id,
      name: item.kind === "note" ? (item.content ?? "").slice(0, 80) : item.name,
      content: captureItemContent(item),
      modifiedAt: item.modifiedAt,
    }));
  const built = buildSynthesisInput({
    project: {
      id: project.id,
      name: project.name,
      description: project.description,
      status: project.status,
      blockers: project.blockers,
    },
    items,
    events: events.map((event) => ({
      id: event.id,
      kind: event.kind,
      source: event.source,
      title: event.title,
      body: event.body,
      suggestedActions: event.suggestedActions,
      createdAt: event.createdAt,
    })),
    existing,
    identityMemory: memory ? { summary: memory.summary, model: memory.model } : null,
    now: memory?.generatedAt ?? project.modifiedAt ?? 0,
  });
  const instruction = built.needsSynthesis
    ? "Compile this into strict project-memory JSON on your model, then call write_project_memory with projectId and that JSON. Hypher stores the note and does not host the model. Do not use MCP sampling."
    : "Identity is already compiled. Skip write_project_memory unless the builder asked to rebuild.";
  // An agent may be compiling a previous prompt when a branch closes.
  const lastCloseRevision = closures.reduce((revision, close) => Math.max(revision, close.revision), 0);
  const prompt = lastCloseRevision
    ? `Include "lastCloseRevision": ${lastCloseRevision} in the top-level memory JSON.\n${built.prompt}`
    : built.prompt;
  return textResult(
    {
      projectId: project.id,
      identityKind: built.identityKind,
      needsSynthesis: built.needsSynthesis,
      generationInput: built.generationInput,
      ...(lastCloseRevision ? { lastCloseRevision } : {}),
      prompt,
    },
    `${instruction}\n\n${prompt}`
  );
}

export function parseWriteProjectMemoryArgs(args: JsonObject): {
  projectId: string;
  compiledJson: string;
  source: string;
} {
  const projectId = getProjectId(args);
  const source = typeof args.source === "string" && args.source.trim() ? args.source.trim() : "cursor";
  let compiledJson = "";
  if (args.memory && typeof args.memory === "object") {
    compiledJson = JSON.stringify(args.memory);
  } else if (typeof args.memoryJson === "string") {
    compiledJson = unwrapProjectMemoryJson(args.memoryJson);
  }
  if (!compiledJson) throw new Error("missing-compiled-memory");
  if (compiledJson.length > PROJECT_MEMORY_COMPILED_JSON_MAX) {
    throw new Error("compiled-json-too-large");
  }
  return { projectId, compiledJson, source };
}

export function formatWriteProjectMemoryResult(result: {
  ok: boolean;
  error?: string;
  projectId?: string;
  identityKind?: string;
  model?: string;
}): HypherMcpToolResult {
  if (!result.ok) {
    return textResult(
      { ok: false, error: result.error ?? "write-failed" },
      result.error ?? "Could not store project memory."
    );
  }
  return textResult(
    {
      ok: true,
      projectId: result.projectId,
      identityKind: result.identityKind ?? "compiled",
      model: result.model,
    },
    "Stored agent-compiled project memory. Next get_project_context will be warmer."
  );
}

export function latestStructuredHandoff(handoffs: Handoff[] | undefined, branch?: string): Handoff | null {
  const rows = (handoffs ?? []).filter((item) => item.proposal && typeof item.revision === "number");
  rows.sort((a, b) => (b.revision ?? 0) - (a.revision ?? 0));
  const latest = rows[0];
  if (branch) {
    // The close receipt can be older than every recent handoff. An exact lookup must still
    // return this branch's empty job, even when the project default has moved on.
    if (latest?.proposal && latest.ledgerClosures?.some(close => close.branch === branch && close.closed)) {
      return { ...latest, proposal: {
        ...latest.proposal, goal: NO_GOAL_YET, nextAction: NO_ACTIVE_WORK,
        completed: [], unverified: [], blockers: [], evidence: [],
        repo: { repository: latest.proposal.repo.repository, branch, commit: UNOBSERVED_GIT_REF, dirty: false },
      } };
    }
    const matched = rows.find((item) => item.proposal?.repo?.branch === branch);
    if (matched) return matched;
  }
  return latest?.ledgerFallback ? { ...latest, proposal: latest.ledgerFallback } : latest ?? null;
}

function handoffTool(args: JsonObject, context: HypherMcpContext): HypherMcpToolResult {
  const projectContext = requireProjectContext(args, context);
  const structured = latestStructuredHandoff(projectContext.handoffs);
  if (structured?.proposal) {
    const response = buildAgentContextApiResponse(projectContext);
    let repoMatch: boolean | undefined;
    let warning: string | undefined;
    if (args.currentRepo !== undefined) {
      const currentRepo = parseRepoSnapshot(args.currentRepo);
      if (!currentRepo.ok) throw new Error(currentRepo.error);
      const comparison = compareRepoSnapshot(structured.proposal.repo, currentRepo.value);
      repoMatch = comparison.match;
      warning = comparison.warning;
    }
    return textResult({ projectId: projectContext.project.id, projectName: projectContext.project.name,
      handoff: response.context, revision: structured.revision, proposal: structured.proposal,
      repoSnapshot: structured.proposal.repo, repoMatch, warning, transfersCode: false, checksOut: false },
    `${response.context}${warning ? `\n${warning}` : ""}`);
  }
  const current = currentStateTool(args, context).structuredContent;
  const next = nextMoveTool(args, context).structuredContent;
  const lines = [
    `Project: ${projectContext.project.name}`,
    `Current state: ${current.currentState || "No current state captured yet."}`,
    `Next move: ${next.nextMove || "No next move captured yet."}`,
    "Account linking wording: Connect your Hypher account to Cursor.",
  ];

  const handoff = lines.join("\n");
  return textResult(
    {
      projectId: projectContext.project.id,
      projectName: projectContext.project.name,
      handoff,
      revision: undefined,
      proposal: undefined,
      repoSnapshot: undefined,
      repoMatch: undefined,
      warning: undefined,
      transfersCode: false,
      checksOut: false,
    },
    handoff
  );
}

export function buildMcpToolResult(toolName: string, args: JsonObject, context: HypherMcpContext): HypherMcpToolResult {
  switch (toolName) {
    case "list_projects":
      return listProjects(context);
    case "get_project_context":
      return projectContextTool(args, context);
    case "get_current_state":
      return currentStateTool(args, context);
    case "get_next_move":
      return nextMoveTool(args, context);
    case "prepare_handoff":
      return handoffTool(args, context);
    case "resolve_project_for_repo":
      return resolveProjectForRepo(args, context);
    case "get_synthesis_input":
      return synthesisInputTool(args, context);
    default:
      throw new Error("unknown-tool");
  }
}
