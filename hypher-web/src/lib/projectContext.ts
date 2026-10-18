import type {
  AcceptedCrystallizedSuggestion,
  ActivityEntry,
  AgentEvent,
  AnyObject,
  CrystallizedSuggestionKind,
  Handoff,
  Project,
  ProjectAction,
  ProjectMemory,
  ProjectNextAction,
  TargetTool,
} from "@/types";
import { selectProjectActionQueue } from "./actions";
import { summarizeHandoffResult } from "./handoffResults";
import { renderHandoffPacket, type HandoffProposalV1 } from "../../shared/structuredHandoff";
import {
  projectMemoryIdentityKind,
  unsourcedStatementStanding,
  type UnsourcedStanding,
} from "../../shared/projectMemoryGenerate";
import { selectPrimaryNextAction } from "./projectMemory";
import {
  actionBlockedByConstraints,
  agentEventNeedsHumanAccept,
  dumpHeadline,
  expandConstraintLines,
  extractCurrentTask,
  extractDirectionLine,
  extractProductAim,
  honorConstraintBlockedNext,
  isContinueDumpEcho,
  isDumpLabeledNextEcho,
  isDumpPrefixEcho,
  isNextActionClone,
  isProductWorkReceipt,
  isUnusableCompiledIdentity,
  looksLikeBriefSelfTalk,
  looksLikeConstraint,
  looksLikeDoNotDo,
  looksLikeProductDecision,
  dropBriefSelfTalkWhenProductStateExists,
  splitSentences,
  uniqueConstraintLines,
  CONSTRAINT_ARRAY_LIMIT,
} from "../../shared/projectMemoryGenerate";

export interface CompileBuilderBriefParams {
  project: Project;
  memory?: ProjectMemory | null;
  captures: AnyObject[];
  sourceAuditCaptures?: AnyObject[];
  actions: ProjectAction[];
  agentEvents: AgentEvent[];
  handoffs?: Handoff[];
  activity?: ActivityEntry[];
  task?: string;
  role?: string;
  generatedAt?: number;
  targetTool?: TargetTool;
  limits?: {
    captures?: number;
    actions?: number;
    agentEvents?: number;
    handoffs?: number;
    recentActivity?: number;
    recentChanges?: number;
    openQuestions?: number;
    decisions?: number;
    constraints?: number;
    doNotDo?: number;
    recentProgress?: number;
    openActions?: number;
    agentWarnings?: number;
    acceptanceCriteria?: number;
    handoffNotes?: number;
  };
}

export type CompileProjectContextParams = CompileBuilderBriefParams;

export interface CompiledProjectContext {
  packet: string;
  sourceCaptureIds: string[];
  excludedSourceCaptureIds: string[];
  requestedTask: string;
  targetTool: TargetTool;
  generatedAt: number;
  freshness: string;
}

export function newerLegacyWriteback(handoff: Handoff, events: AgentEvent[]): AgentEvent | null {
  return events
    .filter((event) => event.status !== "dismissed"
      && isProductWorkReceipt(event)
      && event.createdAt > handoff.generatedAt)
    .sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
}

export type NewerContextKind = "decision" | "accepted" | "capture" | "writeback";

export type NewerContextItem = { kind: NewerContextKind; text: string };

export const NEWER_CONTEXT_LABELS: Record<NewerContextKind, string> = {
  decision: "Pinned decision",
  accepted: "Accepted answer",
  capture: "Capture",
  writeback: "Writeback",
};

const NEWER_CONTEXT_TEXT_MAX = 140;

/**
 * What a person added after a structured revision was saved that the revision does not cite:
 * pinned decisions, answers accepted in Pulse, new or edited captures, and a newer legacy
 * writeback. The revision stays the note; these stay visible as "not in this revision yet"
 * until the next save folds them in. Decisions come first, like constraints in the brief.
 */
export function newerContextSince(
  handoff: Handoff,
  params: { captures: AnyObject[]; agentEvents: AgentEvent[] }
): NewerContextItem[] {
  const savedAt = handoff.generatedAt;
  const cited = new Set(
    (handoff.proposal?.sources ?? []).map((source) => source.sourceId).filter((id): id is string => Boolean(id))
  );
  const byId = new Map<string, AnyObject>();
  for (const item of params.captures) {
    if (item.kind === "project" || !item.id || byId.has(item.id)) continue;
    byId.set(item.id, item);
  }
  const captures = [...byId.values()]
    .filter((item) => item.captureStatus !== "archived" && !item.stale && !item.excludeFromPackets)
    .filter((item) => !cited.has(item.id) && (item.modifiedAt ?? item.createdAt ?? 0) > savedAt)
    .sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0));
  const captureText = (item: AnyObject) =>
    truncate(normalizeText(item.kind === "note" ? item.content : item.name), NEWER_CONTEXT_TEXT_MAX);
  const accepted = params.agentEvents
    .filter((event) => event.status === "accepted"
      && (event.reviewedAt ?? 0) > savedAt
      && agentEventNeedsHumanAccept(event.kind, event.source))
    .sort((a, b) => (b.reviewedAt ?? 0) - (a.reviewedAt ?? 0));
  const writeback = newerLegacyWriteback(handoff, params.agentEvents);
  const items: NewerContextItem[] = [
    ...captures.filter((item) => item.pinnedAsDecision).map((item) => ({ kind: "decision" as const, text: captureText(item) })),
    ...accepted.map((event) => ({ kind: "accepted" as const, text: truncate(normalizeText(event.title), NEWER_CONTEXT_TEXT_MAX) })),
    ...captures.filter((item) => !item.pinnedAsDecision).map((item) => ({ kind: "capture" as const, text: captureText(item) })),
    ...(writeback ? [{ kind: "writeback" as const, text: truncate(normalizeText(writeback.title), NEWER_CONTEXT_TEXT_MAX) }] : []),
  ];
  // "Save as note" writes both an accepted event and a capture with the same words: show it once.
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = item.text.toLowerCase();
    if (!item.text || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const NEWER_CONTEXT_PACKET_MAX = 5;

export const BUILDER_BRIEF_COMPILER_VERSION = "project-context-v3";

export const BUILDER_BRIEF_DEFAULT_LIMITS = {
  captures: 5,
  actions: 5,
  agentEvents: 5,
  handoffs: 5,
  recentActivity: 5,
  recentChanges: 5,
  openQuestions: 5,
  decisions: 5,
  constraints: CONSTRAINT_ARRAY_LIMIT,
  doNotDo: CONSTRAINT_ARRAY_LIMIT,
  recentProgress: 5,
  openActions: 6,
  agentWarnings: 6,
  acceptanceCriteria: 6,
  handoffNotes: 6,
};

const DEFAULT_LIMITS = BUILDER_BRIEF_DEFAULT_LIMITS;
const PACKET_LINE_LIMIT = 280;
const CONSTRAINT_LINE_MAX = 500;

function clean(value: string | undefined | null): string {
  return (value ?? "").trim();
}

function normalizeText(value: string | undefined | null): string {
  return clean(value).replace(/\s+/g, " ");
}

function truncate(value: string, max = PACKET_LINE_LIMIT, ellipsis = true): string {
  const text = normalizeText(value);
  if (text.length <= max) return text;
  if (!ellipsis) return text;
  const budget = Math.max(1, max - 3);
  let slice = text.slice(0, budget).trimEnd();
  const nextChar = text[slice.length];
  if (slice && nextChar && !/\s/.test(nextChar)) {
    const broken = slice.lastIndexOf(" ");
    if (broken >= Math.floor(budget * 0.5)) {
      slice = slice.slice(0, broken).trimEnd();
    }
  }
  return `${slice}...`;
}

function pushSection(lines: string[], title: string, body: string[]) {
  lines.push("", `## ${title}`, "");
  lines.push(...body);
}

function bulletList(items: string[], empty: string): string[] {
  return items.length ? items.map((item) => `- ${item}`) : [`- ${empty}`];
}

function uniqueLines(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const normalized = normalizeText(item);
    const key = normalized.toLowerCase();
    if (!normalized || seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }
  return result;
}

function unlabeledPacketLine(line: string): string {
  return normalizeText(line.replace(/^\[[^\]]+\]\s*/, ""));
}

function uniqueByUnlabeled(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const key = unlabeledPacketLine(item).toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

function unlabeledLead(line: string): string {
  const text = unlabeledPacketLine(line).toLowerCase();
  const first = (splitSentences(text)[0] ?? text).replace(/[.!?]+$/, "");
  return first.slice(0, 140);
}

function uniqueByUnlabeledLead(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const key = unlabeledLead(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

function taskStem(line: string): string {
  return unlabeledPacketLine(line)
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5)
    .join(" ");
}

function uniqueByTaskStem(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const key = taskStem(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

function withoutDumpEchoLines(items: string[], dumpTexts: string[]): string[] {
  return items.filter((item) => {
    const text = unlabeledPacketLine(item);
    return !isDumpReprintLine(text, dumpTexts);
  });
}

function isDumpReprintLine(text: string, dumpTexts: string[]): boolean {
  return isContinueDumpEcho(text, dumpTexts) || isDumpPrefixEcho(text, dumpTexts);
}

function looksLikeIdentityDump(content: string): boolean {
  const sentences = splitSentences(normalizeText(content));
  return sentences.length >= 3 && sentences.some((line) => looksLikeDoNotDo(line) || looksLikeConstraint(line));
}

function leadSentence(value: string): string {
  const text = normalizeText(value);
  return splitSentences(text)[0] ?? text;
}

function headingLine(value: string): string {
  const text = normalizeText(value);
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

type AcceptedMemoryKind = Exclude<CrystallizedSuggestionKind, "current_task" | "open_action">;

function acceptedMemoryStatus(item: AcceptedCrystallizedSuggestion): "active" | "stale" | "excluded" {
  return item.status ?? "active";
}

function activeAcceptedMemoryTexts(memory: ProjectMemory | null, kinds: AcceptedMemoryKind[]): string[] {
  return (memory?.acceptedCrystallizedSuggestions ?? [])
    .filter((item) => kinds.includes(item.kind as AcceptedMemoryKind))
    .filter((item) => acceptedMemoryStatus(item) === "active")
    .map((item) => item.text);
}

function activeAcceptedMemoryItems(
  memory: ProjectMemory | null,
  kinds: AcceptedMemoryKind[]
): AcceptedCrystallizedSuggestion[] {
  return (memory?.acceptedCrystallizedSuggestions ?? [])
    .filter((item) => kinds.includes(item.kind as AcceptedMemoryKind))
    .filter((item) => acceptedMemoryStatus(item) === "active");
}

function activeAcceptedSuggestions(memory: ProjectMemory | null): AcceptedCrystallizedSuggestion[] {
  return (memory?.acceptedCrystallizedSuggestions ?? [])
    .filter((item) => acceptedMemoryStatus(item) === "active");
}

function inactiveAcceptedMemoryKeys(memory: ProjectMemory | null, kinds: AcceptedMemoryKind[]): Set<string> {
  return new Set(
    (memory?.acceptedCrystallizedSuggestions ?? [])
      .filter((item) => kinds.includes(item.kind as AcceptedMemoryKind))
      .filter((item) => acceptedMemoryStatus(item) !== "active")
      .map((item) => normalizeText(item.text).toLowerCase())
      .filter(Boolean)
  );
}

function withoutInactiveAcceptedMemory(
  memory: ProjectMemory | null,
  kinds: AcceptedMemoryKind[],
  items: string[]
): string[] {
  const inactive = inactiveAcceptedMemoryKeys(memory, kinds);
  if (!inactive.size) return items;
  return items.filter((item) => !inactive.has(normalizeText(item).toLowerCase()));
}

function captureLine(item: AnyObject): string {
  if (item.kind === "note") return truncate(item.content, PACKET_LINE_LIMIT);
  if (item.kind === "artifact") return `${truncate(item.name, 160)} (${item.type})`;
  return truncate(item.name);
}

function captureSourceLabel(item: AnyObject): string {
  if (item.kind === "note") return `capture:${item.captureType ?? "note"}`;
  if (item.kind === "artifact") return `capture:${item.type}`;
  return "capture:project";
}

function acceptedMemorySourceLabel(item: AcceptedCrystallizedSuggestion): string {
  return `accepted memory:${item.kind}`;
}

function labeledLine(label: string, value: string, max = PACKET_LINE_LIMIT, ellipsis = true): string {
  return `[${label}] ${truncate(value, max, ellipsis)}`;
}

function constraintLabeledLine(label: string, value: string): string {
  return labeledLine(label, value, CONSTRAINT_LINE_MAX, false);
}

function splitLines(value: string | undefined): string[] {
  return clean(value)
    .split(/\n+/)
    .map((line) => normalizeText(line))
    .filter(Boolean);
}

function findLabeledValue(items: string[], labels: string[]): string {
  for (const item of items) {
    const normalized = normalizeText(item);
    for (const label of labels) {
      const match = normalized.match(new RegExp(`^${label}\\s*:\\s*(.+)$`, "i"));
      if (match?.[1]) return normalizeText(match[1]);
    }
  }
  return "";
}

function isMilestoneLine(item: string): boolean {
  return /^(active\s+)?milestone\s*:/i.test(normalizeText(item));
}

function activityLine(entry: ActivityEntry): string {
  const summary = normalizeText(entry.summary);
  if (summary) return summary;
  const target = normalizeText(entry.targetName);
  const objectName = normalizeText(entry.objectName) || "project item";
  return target
    ? `${entry.action} ${objectName} -> ${target}`
    : `${entry.action} ${objectName}`;
}

function isGenericCompiledRationale(value: string): boolean {
  return /^compiled from the latest dump or writeback\.?$/i.test(normalizeText(value));
}

function nextMoveRationale(title: string, rationale?: string): string {
  const text = normalizeText(rationale);
  if (text && !isGenericCompiledRationale(text)) return text;
  return `Start with ${normalizeText(title)}.`;
}

function isCompactMode(limits: typeof DEFAULT_LIMITS): boolean {
  return (Object.keys(DEFAULT_LIMITS) as Array<keyof typeof DEFAULT_LIMITS>)
    .some((key) => limits[key] < DEFAULT_LIMITS[key]);
}

function inferTargetTool(action: string, role?: string): TargetTool {
  const text = `${action} ${role ?? ""}`.toLowerCase();
  if (/\b(linear|ticket|issue queue|triage)\b/.test(text)) return "Linear";
  // GitHub is a signal, not the agent door. Bare "PR" / "repo" / "issue" show up in
  // Hypher next moves ("Merge PR 62", "this repo") and must not reroute the session.
  if (/\bgithub\b/.test(text) || /\bpull requests?\b/.test(text)) return "GitHub";
  if (/\b(cursor|code|implement|build|bug|fix|refactor|test)\b/.test(text)) return "Cursor";
  if (/\b(windsurf)\b/.test(text)) return "Windsurf";
  if (/\b(copilot)\b/.test(text)) return "GitHub Copilot";
  if (/\b(claude)\b/.test(text)) return "Claude";
  if (/\b(chatgpt|gpt)\b/.test(text)) return "ChatGPT";
  if (/\b(manual|check by hand)\b/.test(text)) return "Manual";
  return "Cursor";
}

function actionFromQueue(actions: ProjectAction[]): ProjectNextAction | null {
  const action = selectProjectActionQueue(actions).find(
    (item) => item.status !== "dismissed" && item.status !== "completed"
  );
  if (!action) return null;
  return {
    id: action.id,
    title: action.title,
    rationale: action.rationale ?? "This is the highest priority active project action.",
    status: action.status === "accepted" ? "accepted" : "suggested",
    createdAt: action.createdAt,
    updatedAt: action.updatedAt,
  };
}

export function dumpTextsForBrief(memory?: ProjectMemory | null, captures: AnyObject[] = []): string[] {
  return [
    normalizeText(memory?.summary),
    ...captures.map((item) => (item.kind === "note" ? normalizeText(item.content) : "")),
  ].filter(Boolean);
}

export function captureDumpTexts(captures: AnyObject[] = []): string[] {
  return captures
    .map((item) => (item.kind === "note" ? normalizeText(item.content) : ""))
    .filter(Boolean);
}

const RECOVERED_WAIT_EVENT_ID = "recovered-wait-for-review";

/**
 * Production OAuth `dataForToken` still slices recency-12. Compact changelog
 * writebacks fill that window, so Wait-for-review never arrives. Recover the
 * merge-lock next as a product-state handoff so Clerk and OAuth compile the
 * same identity and next move without waiting on Convex prioritize.
 */
export function hydratePacketAgentEvents(
  events: AgentEvent[],
  memory?: ProjectMemory | null,
  captures: AnyObject[] = [],
): AgentEvent[] {
  const live = events.filter((event) => event.status !== "dismissed");
  if (live.some((event) => event.id === RECOVERED_WAIT_EVENT_ID)) return events;
  if (live.some((event) => isProductWorkReceipt(event) && !looksLikeBriefSelfTalk(event.title))) {
    return events;
  }
  const constraints = selectCompiledConstraints({ memory, captures, agentEvents: events });
  const dumpTexts = dumpTextsForBrief(memory, captures);
  const blockedTitles = [
    ...(memory?.nextActions ?? []).filter((action) => action.status !== "dismissed").map((action) => action.title),
    ...live.flatMap((event) => event.suggestedActions ?? []),
  ]
    .map((title) => normalizeText(title))
    .filter((title) => (
      Boolean(title)
      && !isContinueDumpEcho(title, dumpTexts)
      && !isDumpPrefixEcho(title, dumpTexts)
      && actionBlockedByConstraints(title, constraints)
    ));
  const honored = honorConstraintBlockedNext(blockedTitles, constraints);
  if (!honored) return events;
  if (live.some((event) => normalizeText(event.title) === normalizeText(honored))) return events;
  const seed = live.find((event) => isProductWorkReceipt(event));
  const recovered: AgentEvent = {
    id: RECOVERED_WAIT_EVENT_ID,
    userId: seed?.userId ?? "",
    projectId: seed?.projectId,
    source: seed?.source || "cursor",
    kind: "handoff",
    title: honored,
    body: seed?.body || "Do not merge until reviewed.",
    status: "reviewed",
    createdAt: Math.max(0, ...live.map((event) => event.createdAt), memory?.generatedAt ?? 0) + 1,
  };
  return [recovered, ...events];
}

export function selectCompiledIdentity(params: {
  memory?: ProjectMemory | null;
  captures?: AnyObject[];
  agentEvents?: AgentEvent[];
  projectDescription?: string;
}): { summary: string; currentGoal: string; currentDirection: string } {
  const captures = params.captures ?? [];
  const agentEvents = hydratePacketAgentEvents(params.agentEvents ?? [], params.memory, captures);
  const dumpTexts = captureDumpTexts(captures);
  const storedSummary = normalizeText(params.memory?.summary);
  const stickyDump = looksLikeIdentityDump(storedSummary) ? storedSummary : "";
  const echoCorpus = [...dumpTexts, stickyDump, storedSummary].filter(Boolean);
  const productEvents = agentEvents
    .filter((event) => isProductWorkReceipt(event))
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt);
  const latestEvent = productEvents[0];
  const identityEvent = productEvents.find((event) => {
    const title = normalizeText(event.title);
    return Boolean(title)
      && !isUnusableCompiledIdentity(title, dumpTexts)
      && !looksLikeBriefSelfTalk(title);
  });
  const latestReceipt = identityEvent ? normalizeText(identityEvent.title) : "";
  const hasProductHandoffs = productEvents.length > 0;
  const eventSentences = productEvents.flatMap((event) => splitSentences(`${event.title}. ${event.body}`));
  const dumpSentences = [...dumpTexts, stickyDump].filter(Boolean).flatMap(splitSentences);

  const storedOk = !isUnusableCompiledIdentity(storedSummary, dumpTexts)
    && !looksLikeIdentityDump(storedSummary)
    && !looksLikeBriefSelfTalk(storedSummary);
  const fromStored = storedOk ? storedSummary : "";
  const fromDescription = !isUnusableCompiledIdentity(params.projectDescription, dumpTexts)
    ? normalizeText(params.projectDescription)
    : "";
  const storedGoal = normalizeText(params.memory?.currentGoal);
  const eventGoal = extractCurrentTask(eventSentences)
    || normalizeText(latestEvent?.suggestedActions?.[0]);
  const dumpGoal = extractCurrentTask(dumpSentences) || "";
  const nextTitles = [
    ...(latestEvent?.suggestedActions ?? []).map((title) => normalizeText(title)),
    eventGoal,
    dumpGoal,
  ].filter(Boolean);
  const aim = extractProductAim([...dumpSentences, ...eventSentences], {
    echoCorpus,
    nextTitles,
    summary: latestReceipt || fromStored,
  });
  // Last product-state handoff is session 2 identity. Compiler changelog titles
  // ("Suggested next move is…", "packet slots") walk back. Dump never beats a writeback.
  const summary = latestReceipt
    || fromStored
    || (hasProductHandoffs ? (aim || "") : "")
    || fromDescription
    || (!hasProductHandoffs && dumpTexts[0] ? dumpHeadline(dumpTexts[0]) : "")
    || (!hasProductHandoffs && stickyDump ? dumpHeadline(stickyDump) : "");
  const storedGoalOk = !isUnusableCompiledIdentity(storedGoal, echoCorpus)
    && !looksLikeIdentityDump(storedGoal)
    && !(hasProductHandoffs && isNextActionClone(storedGoal, nextTitles));
  const currentGoal = storedGoalOk
    ? storedGoal
    : hasProductHandoffs
      ? (aim || eventGoal || dumpGoal)
      : (dumpGoal || eventGoal || aim || "");

  const storedDirection = normalizeText(params.memory?.currentDirection);
  const currentDirection = extractDirectionLine(dumpSentences)
    || extractDirectionLine(eventSentences)
    || (!isUnusableCompiledIdentity(storedDirection, echoCorpus) ? storedDirection : "")
    || (!isUnusableCompiledIdentity(params.projectDescription, dumpTexts)
      ? normalizeText(params.projectDescription)
      : "");

  return { summary, currentGoal, currentDirection };
}

export function selectCompiledConstraints(params: {
  memory?: ProjectMemory | null;
  captures?: AnyObject[];
  agentEvents?: AgentEvent[];
}): string[] {
  const captureConstraints = (params.captures ?? []).flatMap((item) => {
    const content = item.kind === "note" ? normalizeText(item.content) : "";
    if (!content) return [];
    return expandConstraintLines(
      splitSentences(content).filter((line) => looksLikeDoNotDo(line) || looksLikeConstraint(line))
    );
  });
  const eventConstraints = (params.agentEvents ?? [])
    .filter((event) => isProductWorkReceipt(event))
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt)
    .flatMap((event) => expandConstraintLines(
      splitSentences(`${event.title}. ${event.body}`).filter((line) => looksLikeDoNotDo(line) || looksLikeConstraint(line))
    ));
  return uniqueConstraintLines([
    ...captureConstraints,
    ...eventConstraints,
    ...expandConstraintLines(params.memory?.constraints ?? []),
  ]);
}

export function selectCompiledDecisions(params: {
  memory?: ProjectMemory | null;
  captures?: AnyObject[];
  agentEvents?: AgentEvent[];
}): string[] {
  const captureDecisions = (params.captures ?? []).flatMap((item) => {
    const content = item.kind === "note" ? normalizeText(item.content) : "";
    if (!content) return [];
    return splitSentences(content).filter(looksLikeProductDecision);
  });
  const eventDecisions = (params.agentEvents ?? [])
    .filter((event) => isProductWorkReceipt(event))
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt)
    .flatMap((event) => splitSentences(`${event.title}. ${event.body}`).filter(looksLikeProductDecision));
  return uniqueConstraintLines([
    ...eventDecisions,
    ...captureDecisions,
    ...(params.memory?.importantDecisions ?? []),
  ]);
}

export function selectCompiledNextAction(params: {
  memory?: ProjectMemory | null;
  actions?: ProjectAction[];
  captures?: AnyObject[];
  agentEvents?: AgentEvent[];
  task?: string;
  generatedAt?: number;
}): ProjectNextAction | null {
  const dumpTexts = dumpTextsForBrief(params.memory, params.captures ?? []);
  const generatedAt = params.generatedAt ?? 0;
  const hasProductReceipts = (params.agentEvents ?? []).some((event) => isProductWorkReceipt(event));
  const constraints = selectCompiledConstraints({
    memory: params.memory,
    captures: params.captures,
    agentEvents: params.agentEvents,
  });
  const usableTitle = (title: string): boolean => {
    const text = normalizeText(title);
    if (!text) return false;
    if (isContinueDumpEcho(text, dumpTexts) || isDumpPrefixEcho(text, dumpTexts)) return false;
    if (hasProductReceipts && isDumpLabeledNextEcho(text, dumpTexts)) return false;
    if (actionBlockedByConstraints(text, constraints)) return false;
    return true;
  };
  const usableMemoryActions = (params.memory?.nextActions ?? []).filter((action) => (
    action.status !== "dismissed" && usableTitle(action.title)
  ));
  const latestEventAction = (params.agentEvents ?? [])
    .filter((event) => isProductWorkReceipt(event))
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt)
    .flatMap((event) => event.suggestedActions ?? [])
    .map((title) => normalizeText(title))
    .find((title) => usableTitle(title));
  const fromEvent = latestEventAction
    ? {
      id: "event-next-action",
      title: latestEventAction,
      rationale: nextMoveRationale(latestEventAction),
      status: "suggested" as const,
      createdAt: generatedAt,
      updatedAt: generatedAt,
    }
    : null;
  const fromTask = params.task && usableTitle(params.task)
    ? {
      id: "manual-next-action",
      title: normalizeText(params.task),
      rationale: "Hypher needs one concrete next action before handing this project to an agent.",
      status: "suggested" as const,
      createdAt: generatedAt,
      updatedAt: generatedAt,
    }
    : null;
  const queuedActions = (params.actions ?? []).filter((action) => usableTitle(action.title));
  const blockedTitles = [
    ...(params.memory?.nextActions ?? []).filter((action) => action.status !== "dismissed").map((action) => action.title),
    ...(params.agentEvents ?? [])
      .filter((event) => isProductWorkReceipt(event))
      .flatMap((event) => event.suggestedActions ?? []),
    ...(params.actions ?? []).map((action) => action.title),
    params.task ?? "",
  ].map((title) => normalizeText(title)).filter((title) => (
    title
    && !isContinueDumpEcho(title, dumpTexts)
    && !isDumpPrefixEcho(title, dumpTexts)
    && actionBlockedByConstraints(title, constraints)
  ));
  const honored = honorConstraintBlockedNext(blockedTitles, constraints);
  const fromLock = honored
    ? {
      id: "constraint-next-action",
      title: honored,
      rationale: nextMoveRationale(honored),
      status: "suggested" as const,
      createdAt: generatedAt,
      updatedAt: generatedAt,
    }
    : null;
  const acceptedStored = usableMemoryActions.filter((action) => action.status === "accepted");
  const selected =
    selectPrimaryNextAction(acceptedStored)
    ?? fromEvent
    ?? fromLock
    ?? selectPrimaryNextAction(usableMemoryActions)
    ?? actionFromQueue(queuedActions)
    ?? fromTask;
  if (!selected) return null;
  return {
    ...selected,
    rationale: nextMoveRationale(selected.title, selected.rationale),
  };
}

function sourceUpdatedAt(params: CompileProjectContextParams): number {
  const captureTimes = params.captures.map((item) => item.modifiedAt ?? 0);
  const actionTimes = params.actions.map((item) => item.updatedAt ?? 0);
  const eventTimes = params.agentEvents.map((item) => item.createdAt ?? 0);
  const handoffTimes = (params.handoffs ?? []).map((item) => item.generatedAt ?? 0);
  const activityTimes = (params.activity ?? []).map((item) => item.timestamp ?? 0);
  return Math.max(
    params.project.modifiedAt ?? 0,
    params.project.lastActivity ?? 0,
    ...captureTimes,
    ...actionTimes,
    ...eventTimes,
    ...handoffTimes,
    ...activityTimes,
    0
  );
}

function freshnessLabel(params: CompileProjectContextParams): string {
  if (!params.memory) return "No generated memory yet";
  const updatedAt = sourceUpdatedAt(params);
  if (updatedAt > params.memory.generatedAt) {
    return `Stale: sources changed after ${new Date(params.memory.generatedAt).toISOString()}`;
  }
  return `Fresh: memory reflects sources through ${new Date(params.memory.sourceUpdatedAt || params.memory.generatedAt).toISOString()}`;
}

function memoryFieldLabel(base: string, standing: UnsourcedStanding | null): string {
  return standing ? `${base}/${standing}` : base;
}

function withoutActiveAcceptedText(
  memory: ProjectMemory | null,
  kinds: AcceptedMemoryKind[],
  items: string[]
): string[] {
  const active = new Set(
    activeAcceptedMemoryTexts(memory, kinds).map((item) => normalizeText(item).toLowerCase())
  );
  if (!active.size) return items;
  return items.filter((item) => !active.has(normalizeText(item).toLowerCase()));
}

function briefVersionLines(memory: ProjectMemory | null): string[] {
  const standing = unsourcedStatementStanding(memory);
  const kind = projectMemoryIdentityKind(memory);
  return [
    `- Brief compiler: ${BUILDER_BRIEF_COMPILER_VERSION}`,
    `- Memory model: ${normalizeText(memory?.model) || "none"}`,
    `- Memory understanding: ${kind}`,
    `- Unsourced statement standing: ${standing ?? "none"}`,
    ...(standing === "inferred"
      ? ["- Heuristic extraction is not full project understanding."]
      : []),
    ...(standing === "unverified"
      ? ["- Hosted model output is unverified. It is not user approval or a captured test result."]
      : []),
    ...(standing === "agent-reported"
      ? ["- Agent-compiled lines without an accepted source are agent-reported."]
      : []),
  ];
}

function activeRecordIds(params: CompileProjectContextParams): {
  captures: Set<string>;
  inactiveCaptures: Set<string>;
  events: Set<string>;
  inactiveEvents: Set<string>;
} {
  const captureRows = params.captures
    .concat(params.sourceAuditCaptures ?? [])
    .filter((item) => item.kind !== "project")
    .filter((item): item is typeof item & { id: string } => Boolean(item.id));
  const captures = new Set(
    captureRows
      .filter((item) => item.captureStatus !== "archived" && !item.stale && !item.excludeFromPackets)
      .map((item) => item.id)
  );
  const inactiveCaptures = new Set(
    captureRows
      .filter((item) => item.captureStatus === "archived" || item.stale || item.excludeFromPackets)
      .map((item) => item.id)
  );
  const events = new Set(
    params.agentEvents
      .filter((event) => event.status !== "dismissed")
      .map((event) => event.id)
  );
  const inactiveEvents = new Set(
    params.agentEvents
      .filter((event) => event.status === "dismissed")
      .map((event) => event.id)
  );
  return { captures, inactiveCaptures, events, inactiveEvents };
}

function auditStructuredSources(proposal: HandoffProposalV1, params: CompileProjectContextParams): string[] {
  const active = activeRecordIds(params);
  const lines: string[] = [];
  for (const source of proposal.sources) {
    if (source.kind === "capture" && source.sourceId) {
      lines.push(active.captures.has(source.sourceId)
        ? `Active sourced record: capture ${source.sourceId}`
        : active.inactiveCaptures.has(source.sourceId)
          ? `Unverified source: ${source.ref} is inactive`
          : `Source not included in supplied records: ${source.ref}`);
      continue;
    }
    if (source.kind === "agent_event" && source.sourceId) {
      lines.push(active.events.has(source.sourceId)
        ? `Active sourced record: agent_event ${source.sourceId}`
        : active.inactiveEvents.has(source.sourceId)
          ? `Unverified source: ${source.ref} is dismissed`
          : `Source not included in supplied records: ${source.ref}`);
      continue;
    }
    lines.push(`Agent-reported source: ${source.ref} was not checked against an active record`);
  }
  return lines.slice(0, 8);
}

const REVISION_DIFF_MAX_LINES = 8;

/**
 * Interim continuity check: what the latest structured revision dropped or added
 * relative to the previous one, so a silently removed constraint stays visible.
 */
export function structuredRevisionDiff(previous: HandoffProposalV1, current: HandoffProposalV1): string[] {
  const key = (text: string) => normalizeText(text).toLowerCase();
  const lines: string[] = [];
  const prevConstraints = new Set(previous.constraints.map(key));
  const nextConstraints = new Set(current.constraints.map(key));
  for (const item of previous.constraints) {
    if (!nextConstraints.has(key(item))) lines.push(`- Removed constraint: ${item}`);
  }
  for (const item of current.constraints) {
    if (!prevConstraints.has(key(item))) lines.push(`- Added constraint: ${item}`);
  }
  const prevDecisions = new Set(previous.decisions.map((item) => key(item.decision)));
  const nextDecisions = new Set(current.decisions.map((item) => key(item.decision)));
  const superseded = new Set<string>();
  for (const item of current.decisions) {
    if (item.supersedes && prevDecisions.has(key(item.supersedes)) && !nextDecisions.has(key(item.supersedes))) {
      superseded.add(key(item.supersedes));
      if (!prevDecisions.has(key(item.decision))) lines.push(`- Superseded decision: ${item.supersedes} → ${item.decision}`);
    }
  }
  for (const item of previous.decisions) {
    if (!nextDecisions.has(key(item.decision)) && !superseded.has(key(item.decision))) {
      lines.push(`- Removed decision: ${item.decision}`);
    }
  }
  for (const item of current.decisions) {
    if (prevDecisions.has(key(item.decision))) continue;
    if (item.supersedes && superseded.has(key(item.supersedes))) continue;
    lines.push(`- Added decision: ${item.decision}`);
  }
  if (lines.length <= REVISION_DIFF_MAX_LINES) return lines;
  const kept = lines.slice(0, REVISION_DIFF_MAX_LINES - 1);
  return [...kept, `- … ${lines.length - kept.length} more changes`];
}

export function compileProjectContextWithMeta(incoming: CompileProjectContextParams): CompiledProjectContext {
  const params: CompileProjectContextParams = {
    ...incoming,
    agentEvents: hydratePacketAgentEvents(incoming.agentEvents, incoming.memory, incoming.captures),
  };
  const structuredRevisions = (params.handoffs ?? [])
    .filter((handoff) => handoff.proposal && typeof handoff.revision === "number")
    .sort((a, b) => (b.revision ?? 0) - (a.revision ?? 0));
  const structured = structuredRevisions[0];
  if (structured?.proposal) {
    // A project in ledger mode `on` (M2 slice 5): the note is the ledger's, budgeted. The saved row is only
    // the window of whoever wrote last, and the rows before it may be windows of other branches, so the
    // diff between rows would say things about branches, not about the ledger; it is left out.
    const ledgerNote = structured.ledgerNote;
    const previous = structuredRevisions.find((handoff) => (handoff.revision ?? 0) < (structured.revision ?? 0));
    const revisionDiff = !ledgerNote && previous?.proposal ? structuredRevisionDiff(previous.proposal, structured.proposal) : [];
    const newerWriteback = newerLegacyWriteback(structured, params.agentEvents);
    const reconciliationWarning = newerWriteback
      ? `Newer legacy agent writeback (${newerWriteback.title}) needs reconciliation into a structured revision. The snapshot below may be stale.`
      : null;
    // The writeback already has its own line above; list only what a person added.
    const newerHuman = newerContextSince(structured, {
      captures: params.captures.concat(params.sourceAuditCaptures ?? []),
      agentEvents: params.agentEvents,
    }).filter((item) => item.kind !== "writeback");
    const newerHumanLines = newerHuman.length
      ? [
        `Newer than revision ${structured.revision}, not in it yet (fold these into the next save):`,
        ...newerHuman.slice(0, NEWER_CONTEXT_PACKET_MAX).map((item) => `- ${NEWER_CONTEXT_LABELS[item.kind]}: ${item.text}`),
        ...(newerHuman.length > NEWER_CONTEXT_PACKET_MAX ? [`- … ${newerHuman.length - NEWER_CONTEXT_PACKET_MAX} more`] : []),
      ]
      : [];
    const sourceAudit = auditStructuredSources(structured.proposal, params);
    const active = activeRecordIds(params);
    const citedCaptureIds = structured.proposal.sources
      .filter((source) => source.kind === "capture" && source.sourceId)
      .map((source) => source.sourceId as string);
    const packet = [
      `# Builder Brief: ${normalizeText(params.project.name) || "Project"}`,
      `Brief compiler: ${BUILDER_BRIEF_COMPILER_VERSION}`,
      `Handoff schema: ${structured.proposal.schemaVersion}`,
      `Authoritative record: structured handoff revision ${structured.revision}`,
      `Current structured handoff revision: ${structured.revision}`,
      "This is the current snapshot. Earlier handoffs and legacy note entries remain in history; they are not additional active decisions.",
      ...(reconciliationWarning ? [reconciliationWarning] : []),
      ...newerHumanLines,
      ...(structured.ledgerProblem
        ? [
          `The decision ledger is on for this project and could not be read just now: ${structured.ledgerProblem}`,
          "What follows is the last saved window: at most 8 decisions and 8 constraints. It is not the whole ledger; do not treat it as complete.",
        ]
        : []),
      "",
      ledgerNote ?? renderHandoffPacket(structured.proposal),
      "",
      ...(revisionDiff.length ? [`Changed since revision ${previous?.revision}:`, ...revisionDiff, ""] : []),
      "Active source check:",
      ...(sourceAudit.length ? sourceAudit.map((line) => `- ${line}`) : ["- No source references on this revision."]),
      "",
      "A source labeled agent-reported is a claim, not independent approval or a captured test result.",
      "Unverified lines are claims, not captured test results.",
    ].join("\n");
    return {
      packet: `${packet}\n`,
      sourceCaptureIds: citedCaptureIds.filter((id) => active.captures.has(id)),
      excludedSourceCaptureIds: citedCaptureIds.filter((id) => active.inactiveCaptures.has(id)),
      requestedTask: structured.proposal.nextAction,
      targetTool: params.targetTool ?? "MCP tool",
      generatedAt: params.generatedAt ?? structured.generatedAt,
      freshness: `Structured handoff revision ${structured.revision}; repository state needs local inspection${newerWriteback ? "; newer legacy writeback needs reconciliation" : ""}${newerHuman.length ? "; newer human context needs folding in" : ""}`,
    };
  }
  const limits = { ...DEFAULT_LIMITS, ...params.limits };
  const memory = params.memory ?? null;
  const unsourcedStanding = unsourcedStatementStanding(memory);
  const generatedAt = params.generatedAt ?? sourceUpdatedAt(params);

  const captureCandidates = params.captures.filter((item) => item.kind !== "project");
  const excludedCaptures = captureCandidates.filter(
    (item) => item.captureStatus === "archived" || item.stale || item.excludeFromPackets
  );
  const liveCaptures = captureCandidates
    .filter((item) => !excludedCaptures.includes(item))
    .sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0));
  const includedCaptures = liveCaptures.slice(0, limits.captures);

  const dumpTexts = dumpTextsForBrief(memory, liveCaptures);
  const compiledConstraints = selectCompiledConstraints({
    memory,
    captures: liveCaptures,
    agentEvents: params.agentEvents,
  });
  const hasProductReceipts = params.agentEvents.some((event) => isProductWorkReceipt(event));
  const usableNextTitle = (title: string): boolean => {
    const text = normalizeText(title);
    if (!text) return false;
    if (isContinueDumpEcho(text, dumpTexts) || isDumpPrefixEcho(text, dumpTexts)) return false;
    if (hasProductReceipts && isDumpLabeledNextEcho(text, dumpTexts)) return false;
    return !actionBlockedByConstraints(text, compiledConstraints);
  };
  const activeActions = selectProjectActionQueue(params.actions)
    .filter((action) => action.status !== "dismissed" && action.status !== "completed")
    .filter((action) => usableNextTitle(action.title))
    .slice(0, limits.actions);

  const sourceCaptureIds = includedCaptures.map((item) => item.id);
  const excludedSourceCaptureIds = excludedCaptures.map((item) => item.id);

  const usableMemoryActions = (memory?.nextActions ?? []).filter((action) => (
    action.status !== "dismissed" && usableNextTitle(action.title)
  ));

  const primaryAction = selectCompiledNextAction({
    memory,
    actions: params.actions,
    captures: liveCaptures,
    agentEvents: params.agentEvents,
    task: params.task,
    generatedAt,
  });

  const requestedTask = normalizeText(primaryAction?.title) || "No current task captured yet.";
  const targetTool = params.targetTool ?? primaryAction?.suggestedTargetTool ?? inferTargetTool(requestedTask, params.role);
  const freshness = freshnessLabel(params);

  const pinnedDecisionLines = includedCaptures
    .filter((item) => item.pinnedAsDecision)
    .map((item) => labeledLine(captureSourceLabel(item), captureLine(item), PACKET_LINE_LIMIT));
  const recentHandoffLines = (params.handoffs ?? [])
    .slice()
    .sort((a, b) => b.generatedAt - a.generatedAt)
    .slice(0, limits.handoffs)
    .flatMap((handoff) => {
      const requested = normalizeText(handoff.requestedTask);
      const taskLabel = isContinueDumpEcho(requested) || isDumpPrefixEcho(requested, dumpTexts)
        ? `${handoff.status}`
        : `${handoff.status}: ${truncate(handoff.requestedTask, 140)}`;
      return [
        labeledLine(`handoff:${handoff.targetTool}/${handoff.status}`, `Previous ${handoff.targetTool} brief was ${taskLabel}.`, PACKET_LINE_LIMIT),
        ...summarizeHandoffResult(handoff).map((line) => labeledLine(`handoff:${handoff.targetTool}/result`, line, PACKET_LINE_LIMIT)),
      ];
    });

  const agentHandoffLines = dropBriefSelfTalkWhenProductStateExists(
    params.agentEvents
      .filter((event) => isProductWorkReceipt(event))
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt),
    (event) => event.title,
  )
    .slice(0, limits.agentEvents)
    .map((event) => {
      const title = headingLine(event.title);
      const next = normalizeText(event.suggestedActions?.[0]);
      const text = next && usableNextTitle(next) && !title.toLowerCase().includes(next.toLowerCase())
        ? `${title} Next: ${next}`
        : title;
      return labeledLine(`agent:${normalizeText(event.source)}/${event.kind}`, text, PACKET_LINE_LIMIT, false);
    });

  const projectName = normalizeText(params.project.name) || "Project";
  const identity = selectCompiledIdentity({
    memory,
    captures: liveCaptures,
    agentEvents: params.agentEvents,
    projectDescription: params.project.description,
  });
  const shortSummary = identity.summary || "No short summary captured yet.";
  const currentGoal = identity.currentGoal;
  const currentDirection = identity.currentDirection;
  const currentState = identity.summary
    || identity.currentDirection
    || params.project.status;
  const tryingToBecome = currentGoal || "No goal captured yet.";
  const productDirection = currentDirection
    || (normalizeText(params.project.description) && !isDumpPrefixEcho(params.project.description, dumpTexts)
      ? normalizeText(params.project.description)
      : "")
    || "No product direction captured yet.";
  const activeMilestone = findLabeledValue([
    ...(memory?.activeTasks ?? []),
    ...(memory?.recentChanges ?? []),
    currentGoal,
    currentDirection,
  ], ["active milestone", "milestone"]);
  const task = requestedTask || "No current task captured yet.";
  const activeMemoryActions = usableMemoryActions
    .map((action) => labeledLine(`next:${action.status}`, action.title, PACKET_LINE_LIMIT));
  const activeAcceptedActionLines = activeAcceptedSuggestions(memory)
    .filter((item) => item.kind === "current_task" || item.kind === "open_action")
    .filter((item) => usableNextTitle(item.text))
    .map((item) => labeledLine(acceptedMemorySourceLabel(item), item.text, PACKET_LINE_LIMIT));
  const activeTaskLines = uniqueByTaskStem([
    ...activeActions.map((action) => labeledLine(`action:${action.status}`, action.title, PACKET_LINE_LIMIT)),
    ...activeMemoryActions,
    ...activeAcceptedActionLines,
    ...(memory?.activeTasks ?? [])
      .filter((item) => !isMilestoneLine(item) && usableNextTitle(item))
      .map((item) => labeledLine(memoryFieldLabel("memory:task", unsourcedStanding), item, PACKET_LINE_LIMIT)),
    ...(primaryAction
      ? [labeledLine(`next:${primaryAction.status}`, primaryAction.title, PACKET_LINE_LIMIT)]
      : []),
  ]).slice(0, limits.actions);
  const compiledDecisions = selectCompiledDecisions({
    memory,
    captures: liveCaptures,
    agentEvents: params.agentEvents,
  });
  const sourcedDecisionKeys = new Set(
    [
      ...liveCaptures.flatMap((item) => {
        const content = item.kind === "note" ? normalizeText(item.content) : "";
        if (!content) return [];
        return splitSentences(content).filter(looksLikeProductDecision);
      }),
      ...params.agentEvents
        .filter((event) => isProductWorkReceipt(event))
        .flatMap((event) => splitSentences(`${event.title}. ${event.body}`).filter(looksLikeProductDecision)),
    ].map((item) => normalizeText(item).toLowerCase())
  );
  const memoryDecisionKeys = new Set(
    (memory?.importantDecisions ?? []).map((item) => normalizeText(item).toLowerCase())
  );
  const rawDecisionTexts = withoutActiveAcceptedText(
    memory,
    ["decision"],
    withoutInactiveAcceptedMemory(memory, ["decision"], uniqueLines(compiledDecisions))
  );
  const decisionLines = uniqueByUnlabeled([
    ...activeAcceptedMemoryItems(memory, ["decision"]).map((item) => labeledLine(acceptedMemorySourceLabel(item), item.text, PACKET_LINE_LIMIT)),
    ...pinnedDecisionLines,
    ...rawDecisionTexts.map((item) => {
      const key = normalizeText(item).toLowerCase();
      const memoryOnly = memoryDecisionKeys.has(key) && !sourcedDecisionKeys.has(key);
      return labeledLine(
        memoryOnly ? memoryFieldLabel("memory:decision", unsourcedStanding) : "memory:decision",
        item,
        PACKET_LINE_LIMIT
      );
    }),
  ]).slice(0, limits.decisions);
  const rawConstraintTexts = withoutActiveAcceptedText(
    memory,
    ["constraint", "do_not_do"],
    withoutInactiveAcceptedMemory(memory, ["constraint", "do_not_do"], uniqueLines(
      expandConstraintLines(memory?.constraints ?? [])
    ))
  );
  const captureConstraintLines = liveCaptures.flatMap((item) => {
    const content = item.kind === "note" ? normalizeText(item.content) : captureLine(item);
    return expandConstraintLines(splitSentences(content).filter((line) => looksLikeDoNotDo(line) || looksLikeConstraint(line)))
      .map((line) => constraintLabeledLine(captureSourceLabel(item), line));
  });
  const eventConstraintLines = params.agentEvents
    .filter((event) => isProductWorkReceipt(event))
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt)
    .flatMap((event) => expandConstraintLines(
      splitSentences(`${event.title}. ${event.body}`).filter((line) => looksLikeDoNotDo(line) || looksLikeConstraint(line))
    ).map((line) => constraintLabeledLine(`agent:${normalizeText(event.source)}/constraint`, line)));
  const constraintLines = uniqueByUnlabeled([
    ...captureConstraintLines,
    ...eventConstraintLines,
    ...rawConstraintTexts.map((item) => constraintLabeledLine(memoryFieldLabel("memory:constraint", unsourcedStanding), item)),
    ...activeAcceptedMemoryItems(memory, ["constraint", "do_not_do"]).map((item) => constraintLabeledLine(acceptedMemorySourceLabel(item), item.text)),
  ]).slice(0, limits.constraints);
  const doNotDoLines = uniqueByUnlabeled([
    ...captureConstraintLines,
    ...eventConstraintLines,
    ...rawConstraintTexts.filter(looksLikeDoNotDo).map((item) => constraintLabeledLine(memoryFieldLabel("memory:constraint", unsourcedStanding), item)),
    ...activeAcceptedMemoryItems(memory, ["do_not_do"]).map((item) => constraintLabeledLine(acceptedMemorySourceLabel(item), item.text)),
  ]).slice(0, limits.doNotDo);
  const identityDumpTexts = captureDumpTexts(liveCaptures);
  const hasProductHandoffs = params.agentEvents.some((event) => isProductWorkReceipt(event));
  const stickyDumpCorpus = [
    normalizeText(memory?.summary),
    ...(memory?.recentChanges ?? []),
    ...(memory?.handoffNotes ?? []),
  ].filter(Boolean);
  const dumpReprintCorpus = hasProductHandoffs ? identityDumpTexts : [];
  const recentProgressLines = withoutDumpEchoLines(
    uniqueLines((memory?.recentChanges ?? []).map(leadSentence))
      .map((item) => labeledLine(memoryFieldLabel("memory:recent_change", unsourcedStanding), item, PACKET_LINE_LIMIT, false)),
    dumpReprintCorpus,
  ).slice(0, limits.recentProgress);
  const recentActivityLines = (params.activity ?? [])
    .slice()
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, limits.recentActivity)
    .map((entry) => labeledLine(`activity:${entry.action}`, activityLine(entry), PACKET_LINE_LIMIT));
  const recentCaptureLines = includedCaptures
    .filter((item) => {
      if (!hasProductHandoffs || item.kind !== "note") return true;
      const content = normalizeText(item.content);
      if (!content) return true;
      return !isDumpReprintLine(content, stickyDumpCorpus) && !looksLikeIdentityDump(content);
    })
    .map((item) => labeledLine(captureSourceLabel(item), captureLine(item), PACKET_LINE_LIMIT))
    .slice(0, limits.captures);
  const recentAcceptedMemoryLines = withoutDumpEchoLines(
    activeAcceptedSuggestions(memory)
      .slice()
      .sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt))
      .slice(0, limits.recentChanges)
      .map((item) => labeledLine(acceptedMemorySourceLabel(item), item.text, PACKET_LINE_LIMIT)),
    dumpReprintCorpus,
  );
  const recentChangeLines = dropBriefSelfTalkWhenProductStateExists(
    uniqueByUnlabeledLead([
      ...agentHandoffLines,
      ...recentHandoffLines,
      ...recentProgressLines,
      ...recentActivityLines,
      ...recentCaptureLines,
      ...recentAcceptedMemoryLines,
    ]),
    unlabeledPacketLine,
  ).slice(0, limits.recentChanges + limits.captures + limits.agentEvents + limits.handoffs);
  const agentQuestionLines = params.agentEvents
    .filter((event) => (
      event.kind === "question"
      && event.status !== "accepted"
      && event.status !== "dismissed"
    ))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((event) => labeledLine(
      `agent:${normalizeText(event.source)}/question`,
      truncate(event.title, PACKET_LINE_LIMIT),
      PACKET_LINE_LIMIT
    ));
  const openQuestionLines = uniqueLines([
    ...(memory?.openQuestions ?? []).map((item) => labeledLine(memoryFieldLabel("memory:question", unsourcedStanding), item, PACKET_LINE_LIMIT)),
    ...agentQuestionLines,
  ]).slice(0, limits.openQuestions);
  const blockerLines = uniqueLines([
    ...(memory?.blockers ?? []).map((item) => labeledLine(memoryFieldLabel("memory:blocker", unsourcedStanding), item, PACKET_LINE_LIMIT)),
    ...splitLines(params.project.blockers).map((item) => labeledLine("project:blocker", item, PACKET_LINE_LIMIT)),
  ]).slice(0, limits.openQuestions);
  const needsReviewLines = params.agentEvents
    .filter((event) => (
      event.status === "new"
      && agentEventNeedsHumanAccept(event.kind, event.source)
    ))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, limits.agentEvents)
    .map((event) => labeledLine(
      `agent:${normalizeText(event.source)}/needs-review`,
      event.title,
      PACKET_LINE_LIMIT
    ));
  const ambiguityLines = uniqueLines([
    ...(memory?.staleAssumptions ?? []).map((item) => labeledLine(memoryFieldLabel("memory:stale_assumption", unsourcedStanding), `Do not assume: ${item}`, PACKET_LINE_LIMIT)),
  ]).slice(0, limits.agentWarnings);
  const warningLines = uniqueLines([
    ...activeAcceptedMemoryItems(memory, ["agent_warning"]).map((item) => labeledLine(acceptedMemorySourceLabel(item), item.text, PACKET_LINE_LIMIT)),
    ...withoutActiveAcceptedText(
      memory,
      ["agent_warning"],
      withoutInactiveAcceptedMemory(memory, ["agent_warning"], uniqueLines([
        ...(memory?.agentWarnings ?? []),
      ]))
    ).map((item) => labeledLine(memoryFieldLabel("memory:agent_warning", unsourcedStanding), item, PACKET_LINE_LIMIT)),
  ]).slice(0, limits.agentWarnings);
  const defaultAcceptanceLines = task === "No current task captured yet."
    ? []
    : [
        "Current Task is completed or clearly blocked with reasons.",
        "Project direction, active decisions, constraints, and Do Not Do items are followed.",
        "Relevant tests or checks are run and reported.",
        "Handoff Notes include changes, blockers, and the next move.",
      ];
  const rawAcceptanceTexts = withoutActiveAcceptedText(
    memory,
    ["acceptance_criterion"],
    withoutInactiveAcceptedMemory(memory, ["acceptance_criterion"], uniqueLines([
      ...(memory?.acceptanceCriteria ?? []),
    ]))
  );
  const acceptanceLines = uniqueLines([
    ...activeAcceptedMemoryItems(memory, ["acceptance_criterion"]).map((item) => labeledLine(acceptedMemorySourceLabel(item), item.text, PACKET_LINE_LIMIT)),
    ...rawAcceptanceTexts.map((item) => labeledLine(memoryFieldLabel("memory:acceptance_criterion", unsourcedStanding), item, PACKET_LINE_LIMIT)),
    ...defaultAcceptanceLines.map((item) => labeledLine("criteria", item, PACKET_LINE_LIMIT)),
  ]).slice(0, limits.acceptanceCriteria);
  const handoffLines = dropBriefSelfTalkWhenProductStateExists(
    uniqueByUnlabeledLead([
      ...agentHandoffLines,
      ...recentHandoffLines,
      ...withoutActiveAcceptedText(
        memory,
        ["handoff_note"],
        withoutInactiveAcceptedMemory(memory, ["handoff_note"], uniqueLines(
          memory?.handoffNotes ?? []
        ))
      ).map((item) => labeledLine(memoryFieldLabel("memory:handoff_note", unsourcedStanding), leadSentence(item), PACKET_LINE_LIMIT, false)),
      ...activeAcceptedMemoryItems(memory, ["handoff_note"]).map((item) => labeledLine(acceptedMemorySourceLabel(item), leadSentence(item.text), PACKET_LINE_LIMIT, false)),
    ]),
    unlabeledPacketLine,
  ).slice(0, limits.handoffNotes);
  const nextActionLine = primaryAction
    ? labeledLine(`next:${primaryAction.status}`, primaryAction.title, PACKET_LINE_LIMIT)
    : "No next action captured yet.";
  const suggestedNextMove = primaryAction
    ? nextMoveRationale(primaryAction.title, primaryAction.rationale)
    : "No suggested next move captured yet.";
  const compactMode = isCompactMode(limits) ? "on" : "off";
  const lines = [`# Builder Brief: ${projectName}`];

  pushSection(lines, "Project identity", [
    `- Project name: ${projectName}`,
    `- Short summary: ${shortSummary}`,
    `- Current state: ${currentState}`,
  ]);
  pushSection(lines, "Goal / direction", [
    `- Trying to become: ${tryingToBecome}`,
    `- Product direction: ${productDirection}`,
    `- Active milestone: ${activeMilestone || "No active milestone captured yet."}`,
  ]);
  pushSection(lines, "Recent changes", bulletList(recentChangeLines, "No recent changes captured yet."));
  pushSection(lines, "Active decisions", [
    ...(pinnedDecisionLines.length
      ? ["### Pinned decisions", ...bulletList(pinnedDecisionLines, "No pinned decisions captured yet."), ""]
      : []),
    "### Accepted memory",
    ...bulletList(decisionLines.filter((line) => !pinnedDecisionLines.includes(line)), "No accepted decisions captured yet."),
    "",
    "### Important constraints",
    ...bulletList(constraintLines, "No constraints recorded yet."),
  ]);
  pushSection(lines, "Open questions / blockers", [
    "### Unresolved questions",
    ...bulletList(openQuestionLines, "No unresolved questions captured yet."),
    "",
    "### Needs review",
    ...bulletList(needsReviewLines, "No needs-review agent items captured yet."),
    "",
    "### Blockers",
    ...bulletList(blockerLines, "No blockers captured yet."),
    "",
    "### Ambiguity the agent should not assume",
    ...bulletList(ambiguityLines, "No stale assumptions captured yet."),
    "",
    "### Agent warnings",
    ...bulletList(warningLines, "No agent warnings recorded yet."),
  ]);
  pushSection(lines, "Action queue", [
    `- Next action: ${nextActionLine}`,
    "",
    "### Active tasks",
    ...bulletList(activeTaskLines, "No active tasks recorded yet."),
    "",
    `- Suggested next move: ${suggestedNextMove}`,
  ]);
  pushSection(lines, "Agent instructions", [
    "### What to do",
    `- Work on: ${task}`,
    "- Use Project identity, Goal / direction, Active decisions, and Open questions / blockers as the project memory before acting.",
    "- If blocked, report the blocker and the missing context instead of guessing.",
    "",
    "### What not to do",
    "- Do not invent answers for unresolved questions, blockers, or missing milestones.",
    "- Do not use stale, archived, excluded, or packet-excluded memory as guidance.",
    ...bulletList(doNotDoLines, "No explicit Do Not Do items recorded yet."),
    "",
    "### Acceptance criteria",
    ...bulletList(acceptanceLines, "No task-specific acceptance criteria recorded yet."),
    "",
    "### Output format",
    "- Summary",
    "- Changes made",
    "- Verification run",
    "- Blockers or next action",
  ]);
  pushSection(lines, "Source/context hygiene", [
    ...briefVersionLines(memory),
    `- Freshness timestamp: ${new Date(generatedAt).toISOString()}`,
    `- Memory freshness: ${freshness}`,
    `- Compact mode: ${compactMode}`,
    `- Target tool: ${targetTool}`,
    `- Included source captures: ${sourceCaptureIds.length}`,
    `- Excluded stale/archived/packet-excluded captures: ${excludedSourceCaptureIds.length}`,
    "- Source labels: [memory:*], [memory:*/inferred], [memory:*/unverified], [memory:*/agent-reported], [accepted memory:*], [capture:*], [activity:*], [agent:*], [handoff:*], [action:*], [next:*].",
    "",
    "### Handoff notes",
    ...bulletList(handoffLines, "No handoff notes recorded yet."),
  ]);

  return {
    packet: `${lines.join("\n").trim()}\n`,
    sourceCaptureIds,
    excludedSourceCaptureIds,
    requestedTask,
    targetTool,
    generatedAt,
    freshness,
  };
}

export function compileProjectContext(params: CompileProjectContextParams): string {
  return compileProjectContextWithMeta(params).packet;
}

export function compileBuilderBrief(params: CompileBuilderBriefParams): string {
  return compileProjectContextWithMeta(params).packet;
}
