/**
 * M3b local-until-seal intent capture (docs/planning/M3b-Intent-Design.md).
 *
 * Two strict surfaces:
 * 1. Agent task list (`TodoWrite`, `TaskCreate`, `TaskUpdate` on Claude Code `PostToolUse`):
 *    reads ONLY structured task title + status (never descriptions, notes, file paths, or arbitrary
 *    metadata), drops secrets, sanitizes with `noteText`, keeps up to 12 open/in-progress items
 *    locally (`0600`, 7-day TTL), and attaches up to 8 bounded titles to unsealed checkpoints.
 * 2. User's last instruction (`UserPromptSubmit`):
 *    reads ONLY `prompt` (string), drops secrets (and clears any stale prompt for that branch),
 *    sanitizes to a single line <= 280 chars, and keeps it strictly local on disk (`0600`).
 *    NEVER enqueues an outbox item and NEVER leaves the machine over the network.
 */
import path from "node:path";
import { paths } from "./env.mjs";
import { readJson, sha256, writeJson } from "./fsutil.mjs";
import { findSecret } from "./secrets.mjs";
import { noteText } from "../vendor/handoffNote.mjs";

export const INTENT_TTL_MS = 7 * 86_400_000;
export const MAX_STORED_TASKS = 12;
export const CHECKPOINT_MAX_OPEN_TASKS = 8;
export const MAX_TASK_TITLE = 160;
export const MAX_PROMPT_SNIPPET = 280;
export const TASK_TOOLS = new Set(["TodoWrite", "TaskCreate", "TaskUpdate"]);

const CLOSED_STATUSES = new Set(["completed", "done", "cancelled", "canceled", "deleted", "removed"]);

function intentFile(env, root) {
  return path.join(paths(env).stateDir, "intent", `${sha256(String(root)).slice(0, 20)}.json`);
}

function normalizeStatus(raw) {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

function isClosedStatus(raw) {
  return CLOSED_STATUSES.has(normalizeStatus(raw));
}

function normalizeId(raw) {
  if (typeof raw === "string" && raw.trim()) return raw.trim().slice(0, 80);
  if (typeof raw === "number" && Number.isFinite(raw)) return String(raw);
  return null;
}

function cleanTaskTitle(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (findSecret(trimmed)) return null;
  const clean = noteText(trimmed, MAX_TASK_TITLE);
  if (!clean || findSecret(clean)) return null;
  return clean;
}

/**
 * Pure extractor for Claude Code task tools (`TodoWrite`, `TaskCreate`, `TaskUpdate`).
 * Reads ONLY structured title + status and the task id; ignores descriptions, notes,
 * file paths, stdout, or any other fields.
 *
 * Claude Code assigns a TaskCreate's id itself: it is in `tool_response.task.id`, never in the input. Without it a
 * later `TaskUpdate({ taskId, status: "completed" })` matches nothing and the finished task stays "open".
 */
export function extractTaskIntent(toolName, toolInput, toolResponse = undefined) {
  if (!TASK_TOOLS.has(toolName) || !toolInput || typeof toolInput !== "object" || Array.isArray(toolInput)) {
    return null;
  }

  if (toolName === "TodoWrite") {
    if (!Array.isArray(toolInput.todos)) return null;
    const tasks = [];
    const seen = new Set();
    for (const item of toolInput.todos) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const status = normalizeStatus(item.status) || "pending";
      if (isClosedStatus(status)) continue;
      const title = cleanTaskTitle(item.content ?? item.subject ?? item.title);
      if (!title) continue;
      const key = title.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const id = normalizeId(item.id);
      tasks.push({ ...(id ? { id } : {}), title, status: status === "in_progress" ? "in_progress" : "pending" });
      if (tasks.length >= MAX_STORED_TASKS) break;
    }
    return { mode: "replace", tasks };
  }

  if (toolName === "TaskCreate") {
    const status = normalizeStatus(toolInput.status) || "pending";
    if (isClosedStatus(status)) return null;
    const title = cleanTaskTitle(toolInput.subject ?? toolInput.title ?? toolInput.content);
    if (!title) return null;
    const created = toolResponse && typeof toolResponse === "object" ? toolResponse.task : null;
    const id = normalizeId(created && typeof created === "object" ? created.id : null) ?? normalizeId(toolInput.id ?? toolInput.taskId);
    return {
      mode: "upsert",
      task: { ...(id ? { id } : {}), title, status: status === "in_progress" ? "in_progress" : "pending" },
    };
  }

  if (toolName === "TaskUpdate") {
    const id = normalizeId(toolInput.taskId ?? toolInput.id)
      ?? normalizeId(toolResponse && typeof toolResponse === "object" ? toolResponse.taskId : null);
    const status = normalizeStatus(toolInput.status);
    const title = cleanTaskTitle(toolInput.subject ?? toolInput.title ?? toolInput.content);
    if (!id && !title) return null;
    return {
      mode: "update",
      ...(id ? { id } : {}),
      ...(title ? { title } : {}),
      ...(status ? { status } : {}),
    };
  }

  return null;
}

/**
 * Pure extractor for Claude Code `UserPromptSubmit`.
 * Reads ONLY `input.prompt`. If it matches a secret shape, returns `{ secret: true }` so the
 * caller clears any stale local prompt for that branch and writes nothing.
 */
export function extractUserPrompt(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  if (typeof input.prompt !== "string") return null;
  const raw = input.prompt.trim();
  if (!raw) return null;
  if (findSecret(raw)) return { secret: true };
  const text = noteText(raw, MAX_PROMPT_SNIPPET);
  if (!text) return null;
  if (findSecret(text)) return { secret: true };
  return { secret: false, text };
}

function pruneBranches(raw, now) {
  const branches = {};
  const input = raw?.branches && typeof raw.branches === "object" ? raw.branches : {};
  for (const [branch, entry] of Object.entries(input)) {
    if (!entry || typeof entry !== "object") continue;
    const tasks = Array.isArray(entry.tasks)
      ? entry.tasks
          .filter(
            (t) =>
              t &&
              typeof t.title === "string" &&
              typeof t.updatedAt === "number" &&
              now - t.updatedAt <= INTENT_TTL_MS &&
              !isClosedStatus(t.status) &&
              !findSecret(t.title),
          )
          .slice(0, MAX_STORED_TASKS)
      : [];
    const prompt =
      entry.prompt &&
      typeof entry.prompt.text === "string" &&
      typeof entry.prompt.capturedAt === "number" &&
      now - entry.prompt.capturedAt <= INTENT_TTL_MS &&
      !findSecret(entry.prompt.text)
        ? entry.prompt
        : null;
    if (tasks.length > 0 || prompt) {
      branches[branch] = {
        ...(tasks.length > 0 ? { tasks } : {}),
        ...(prompt ? { prompt } : {}),
      };
    }
  }
  return branches;
}

function readStore(env, root, now) {
  if (!root) return {};
  return pruneBranches(readJson(intentFile(env, root), null), now);
}

function writeStore(env, root, branches) {
  if (!root) return;
  writeJson(intentFile(env, root), { root, branches }, { mode: 0o600 });
}

/** Persist a sanitized task update for `(root, branch)` in the local `0600` intent file. */
export function recordTaskUpdate(env, root, branch, update, now = Date.now()) {
  if (!root || !branch || !update) return [];
  const branches = readStore(env, root, now);
  const current = branches[branch] ?? {};
  let tasks = Array.isArray(current.tasks) ? [...current.tasks] : [];

  if (update.mode === "replace") {
    tasks = update.tasks.slice(0, MAX_STORED_TASKS).map((t) => ({ ...t, updatedAt: now }));
  } else if (update.mode === "upsert" && update.task) {
    const incoming = { ...update.task, updatedAt: now };
    const key = incoming.title.toLowerCase();
    const idx = tasks.findIndex((t) => (incoming.id && t.id === incoming.id) || t.title.toLowerCase() === key);
    if (idx >= 0) tasks[idx] = { ...tasks[idx], ...incoming };
    else tasks.push(incoming);
    tasks = tasks.slice(-MAX_STORED_TASKS);
  } else if (update.mode === "update") {
    const idx = tasks.findIndex(
      (t) =>
        (update.id && t.id === update.id) ||
        (update.title && t.title.toLowerCase() === update.title.toLowerCase()),
    );
    if (update.status && isClosedStatus(update.status)) {
      if (idx >= 0) tasks.splice(idx, 1);
    } else if (idx >= 0) {
      tasks[idx] = {
        ...tasks[idx],
        ...(update.id ? { id: update.id } : {}),
        ...(update.title ? { title: update.title } : {}),
        ...(update.status ? { status: update.status === "in_progress" ? "in_progress" : "pending" } : {}),
        updatedAt: now,
      };
    } else if (update.title) {
      tasks.push({
        ...(update.id ? { id: update.id } : {}),
        title: update.title,
        status: update.status === "in_progress" ? "in_progress" : "pending",
        updatedAt: now,
      });
      tasks = tasks.slice(-MAX_STORED_TASKS);
    }
  }

  if (tasks.length > 0 || current.prompt) {
    branches[branch] = {
      ...(current.prompt ? { prompt: current.prompt } : {}),
      ...(tasks.length > 0 ? { tasks } : {}),
    };
  } else {
    delete branches[branch];
  }
  writeStore(env, root, branches);
  return tasks.slice(0, CHECKPOINT_MAX_OPEN_TASKS).map((t) => t.title);
}

/**
 * Record (or clear on secret match) the latest local-only user prompt snippet for `(root, branch)`.
 * Strictly local on disk (`0600`); never enqueues an outbox upload and never touches the network.
 */
export function recordLocalPrompt(env, root, branch, extracted, now = Date.now()) {
  if (!root || !branch || !extracted) return false;
  const branches = readStore(env, root, now);
  const current = branches[branch] ?? {};
  if (extracted.secret) {
    if (current.tasks?.length) {
      branches[branch] = { tasks: current.tasks };
    } else {
      delete branches[branch];
    }
    writeStore(env, root, branches);
    return false;
  }
  branches[branch] = {
    ...(current.tasks?.length ? { tasks: current.tasks } : {}),
    prompt: { text: extracted.text, capturedAt: now },
  };
  writeStore(env, root, branches);
  return true;
}

/** Bounded, secret-scanned open/in-progress task titles for `(root, branch)`. */
export function readOpenTasks(env, root, branch, { now = Date.now(), limit = CHECKPOINT_MAX_OPEN_TASKS } = {}) {
  if (!root || !branch) return [];
  const branches = readStore(env, root, now);
  const tasks = branches[branch]?.tasks ?? [];
  const out = [];
  const seen = new Set();
  for (const item of tasks) {
    const clean = cleanTaskTitle(item.title);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Read the local-only prompt snippet for `(root, branch)` when it is newer than `after` (typically
 * the last sealed handoff's `savedAt`). Returns `null` when absent, stale, or older than `after`.
 */
export function readLocalPrompt(env, root, branch, { now = Date.now(), after = 0 } = {}) {
  if (!root || !branch) return null;
  const branches = readStore(env, root, now);
  const prompt = branches[branch]?.prompt;
  if (!prompt || typeof prompt.text !== "string" || typeof prompt.capturedAt !== "number") return null;
  if (prompt.capturedAt <= after) return null;
  if (findSecret(prompt.text)) return null;
  const text = noteText(prompt.text, MAX_PROMPT_SNIPPET);
  if (!text || findSecret(text)) return null;
  return { text, capturedAt: prompt.capturedAt };
}

/**
 * Once a seal succeeds on `(root, branch)`: clear the local prompt (the seal now carries the goal and next action)
 * and keep the tasks still open. Finished tasks already left the store on the update that closed them.
 */
export function clearBranchIntent(env, root, branch, now = Date.now()) {
  if (!root || !branch) return;
  const branches = readStore(env, root, now);
  const current = branches[branch];
  if (!current) return;
  if (current.tasks?.length) branches[branch] = { tasks: current.tasks };
  else delete branches[branch];
  writeStore(env, root, branches);
}
