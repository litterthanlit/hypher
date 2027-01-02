// Generated from hypher-web/shared/ledgerOps.ts by script/sync-hypher-shared.mjs. Do not edit.
/**
 * Ops of the decision ledger (M2 slice 2): the shapes an agent sends, how they are checked, and the
 * pure helpers around one call. Pure TypeScript with no database, network, Node, Convex, or Next.js,
 * so the CLI can vendor it later. Nothing calls this yet.
 *
 * `type` is a string checked here, never a closed database literal. An op type this code does not
 * know is kept as unsupported and not applied (the log can replay it once the fold learns it). A
 * malformed known op refuses the whole call. Text limits match v1: 280 characters.
 */
import { findSecretInValue } from "./secretScan.mjs";
import { canonicalJson, defaultIdempotencyKey, parseRepoSnapshot, sha256Hex } from "./structuredHandoff.mjs";
/** Decision, reason, constraint, task, blocker, and next action text. `MAX_SHORT` in structuredHandoff. */
export const LEDGER_MAX_TEXT = 280;
/** `MAX_GOAL` in structuredHandoff. */
export const LEDGER_MAX_GOAL = 600;
/** `MAX_COMMAND` in structuredHandoff. */
export const LEDGER_MAX_COMMAND = 300;
export const LEDGER_MAX_OPS_PER_CALL = 50;
export const LEDGER_MAX_SOURCE_REFS = 8;
const MAX_KEY = 200;
const MAX_TYPE = 80;
/** An op this code does not know is logged as it came, so its size is bounded. */
const MAX_UNSUPPORTED_JSON = 4_000;
export const LEDGER_OP_TYPES = [
    "decision.add",
    "decision.supersede",
    "decision.retire",
    "decision.amend",
    "decision.approve",
    "decision.unapprove",
    "constraint.add",
    "constraint.retire",
    "task.upsert",
    "task.drop",
    "blocker.add",
    "blocker.resolve",
    "evidence.record",
    "dispute.dismiss",
    "workstream.close",
    "seal",
];
function fail(error) {
    return { ok: false, error };
}
function isObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function unknownKey(value, allowed) {
    for (const key of Object.keys(value)) {
        if (!allowed.includes(key))
            return key;
    }
    return null;
}
function shortText(value, field, max = LEDGER_MAX_TEXT) {
    if (typeof value !== "string")
        return fail(`${field} must be a string`);
    // Control characters are never words. Line breaks and tabs stay, and so do the bell and escape that
    // mark a terminal sequence: `noteText` needs both to remove the whole sequence.
    const cleaned = value.replace(/[\u0000-\u0006\u0008\u000b\u000c\u000e-\u001a\u001c-\u001f\u007f]/g, "").trim();
    if (!cleaned)
        return fail(`${field} is required`);
    if (cleaned.length > max)
        return fail(`${field} is too long`);
    return { ok: true, value: cleaned };
}
function optionalRefs(value, field) {
    if (value === undefined)
        return { ok: true, value: undefined };
    if (!Array.isArray(value))
        return fail(`${field} must be an array`);
    if (value.length < 1)
        return fail(`${field} is required`);
    if (value.length > LEDGER_MAX_SOURCE_REFS)
        return fail(`${field} has too many items`);
    const refs = [];
    for (const item of value) {
        const parsed = shortText(item, field);
        if (!parsed.ok)
            return parsed;
        if (!refs.includes(parsed.value))
            refs.push(parsed.value);
    }
    return { ok: true, value: refs };
}
const ID_PATTERNS = {
    d: /^d-[1-9]\d{0,8}$/,
    c: /^c-[1-9]\d{0,8}$/,
    t: /^t-[1-9]\d{0,8}$/,
    b: /^b-[1-9]\d{0,8}$/,
};
// The first save in a project can hold as many steps as the log, `LEDGER_MAX_LOG_ENTRIES`.
const CALL_REF = /^\$(0|[1-9]\d{0,3})$/;
const TREE_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
function idField(value, field, kind, allowCallRef = false) {
    if (typeof value !== "string")
        return fail(`${field} must be a string`);
    const cleaned = value.trim();
    if (ID_PATTERNS[kind].test(cleaned))
        return { ok: true, value: cleaned };
    if (allowCallRef && CALL_REF.test(cleaned))
        return { ok: true, value: cleaned };
    return fail(`${field} must look like ${kind}-7`);
}
/** The call-local index in `$n`, or null for a display ID. */
export function callRefIndex(id) {
    const match = CALL_REF.exec(id);
    return match ? Number(match[1]) : null;
}
const PLACEHOLDER_PREFIX = "FILL:";
function findPlaceholderIn(value, path) {
    if (typeof value === "string")
        return value.trim().startsWith(PLACEHOLDER_PREFIX) ? path : null;
    if (Array.isArray(value)) {
        for (let index = 0; index < value.length; index += 1) {
            const found = findPlaceholderIn(value[index], `${path}[${index}]`);
            if (found)
                return found;
        }
        return null;
    }
    if (isObject(value)) {
        for (const [key, item] of Object.entries(value)) {
            const found = findPlaceholderIn(item, `${path}.${key}`);
            if (found)
                return found;
        }
    }
    return null;
}
function parseKnown(type, value, field) {
    const noExtra = (allowed) => {
        const extra = unknownKey(value, allowed);
        return extra ? `${field}.${extra} is not allowed` : null;
    };
    switch (type) {
        case "decision.add": {
            const extra = noExtra(["type", "text", "reason", "sourceRefs"]);
            if (extra)
                return fail(extra);
            const text = shortText(value.text, `${field}.text`);
            if (!text.ok)
                return text;
            const reason = shortText(value.reason, `${field}.reason`);
            if (!reason.ok)
                return reason;
            const refs = optionalRefs(value.sourceRefs, `${field}.sourceRefs`);
            if (!refs.ok)
                return refs;
            return { ok: true, value: { type, text: text.value, reason: reason.value, ...(refs.value ? { sourceRefs: refs.value } : {}) } };
        }
        case "decision.supersede": {
            const extra = noExtra(["type", "id", "text", "reason", "sourceRefs"]);
            if (extra)
                return fail(extra);
            const id = idField(value.id, `${field}.id`, "d");
            if (!id.ok)
                return id;
            const text = shortText(value.text, `${field}.text`);
            if (!text.ok)
                return text;
            const reason = shortText(value.reason, `${field}.reason`);
            if (!reason.ok)
                return reason;
            const refs = optionalRefs(value.sourceRefs, `${field}.sourceRefs`);
            if (!refs.ok)
                return refs;
            return { ok: true, value: { type, id: id.value, text: text.value, reason: reason.value, ...(refs.value ? { sourceRefs: refs.value } : {}) } };
        }
        case "decision.retire":
        case "constraint.retire": {
            const extra = noExtra(["type", "id", "reason"]);
            if (extra)
                return fail(extra);
            const id = idField(value.id, `${field}.id`, type === "decision.retire" ? "d" : "c");
            if (!id.ok)
                return id;
            const reason = shortText(value.reason, `${field}.reason`);
            if (!reason.ok)
                return reason;
            return { ok: true, value: { type, id: id.value, reason: reason.value } };
        }
        case "decision.amend": {
            const extra = noExtra(["type", "id", "reason"]);
            if (extra)
                return fail(extra);
            const id = idField(value.id, `${field}.id`, "d");
            if (!id.ok)
                return id;
            const reason = shortText(value.reason, `${field}.reason`);
            if (!reason.ok)
                return reason;
            return { ok: true, value: { type, id: id.value, reason: reason.value } };
        }
        case "decision.unapprove": {
            const extra = noExtra(["type", "id"]);
            if (extra)
                return fail(extra);
            const id = idField(value.id, `${field}.id`, "d");
            if (!id.ok)
                return id;
            return { ok: true, value: { type, id: id.value } };
        }
        case "decision.approve": {
            const extra = noExtra(["type", "id", "captureRef"]);
            if (extra)
                return fail(extra);
            const id = idField(value.id, `${field}.id`, "d", true);
            if (!id.ok)
                return id;
            const captureRef = shortText(value.captureRef, `${field}.captureRef`);
            if (!captureRef.ok)
                return captureRef;
            return { ok: true, value: { type, id: id.value, captureRef: captureRef.value } };
        }
        case "constraint.add": {
            const extra = noExtra(["type", "text", "sourceRefs"]);
            if (extra)
                return fail(extra);
            const text = shortText(value.text, `${field}.text`);
            if (!text.ok)
                return text;
            const refs = optionalRefs(value.sourceRefs, `${field}.sourceRefs`);
            if (!refs.ok)
                return refs;
            return { ok: true, value: { type, text: text.value, ...(refs.value ? { sourceRefs: refs.value } : {}) } };
        }
        case "task.upsert": {
            const extra = noExtra(["type", "id", "text", "status"]);
            if (extra)
                return fail(extra);
            let id;
            if (value.id !== undefined) {
                const parsedId = idField(value.id, `${field}.id`, "t");
                if (!parsedId.ok)
                    return parsedId;
                id = parsedId.value;
            }
            const text = shortText(value.text, `${field}.text`);
            if (!text.ok)
                return text;
            if (value.status !== "open" && value.status !== "unverified" && value.status !== "done") {
                return fail(`${field}.status must be open, unverified, or done`);
            }
            return { ok: true, value: { type, ...(id ? { id } : {}), text: text.value, status: value.status } };
        }
        case "task.drop":
        case "blocker.resolve": {
            const extra = noExtra(["type", "id"]);
            if (extra)
                return fail(extra);
            const id = idField(value.id, `${field}.id`, type === "task.drop" ? "t" : "b");
            if (!id.ok)
                return id;
            return { ok: true, value: { type, id: id.value } };
        }
        case "blocker.add": {
            const extra = noExtra(["type", "text"]);
            if (extra)
                return fail(extra);
            const text = shortText(value.text, `${field}.text`);
            if (!text.ok)
                return text;
            return { ok: true, value: { type, text: text.value } };
        }
        case "evidence.record": {
            const extra = noExtra(["type", "command", "exitCode", "tree", "capturedAt", "capturedBy"]);
            if (extra)
                return fail(extra);
            const command = shortText(value.command, `${field}.command`, LEDGER_MAX_COMMAND);
            if (!command.ok)
                return command;
            if (/[\r\n\u2028\u2029]/.test(command.value))
                return fail(`${field}.command must be one line`);
            if (typeof value.exitCode !== "number" || !Number.isInteger(value.exitCode) || value.exitCode < 0 || value.exitCode > 255) {
                return fail(`${field}.exitCode must be a whole number from 0 to 255`);
            }
            if (typeof value.tree !== "string" || !TREE_HASH.test(value.tree)) {
                return fail(`${field}.tree must be a 40 or 64 character lowercase hex hash`);
            }
            if (typeof value.capturedAt !== "number" || !Number.isInteger(value.capturedAt) || value.capturedAt < 1) {
                return fail(`${field}.capturedAt must be a positive whole number of milliseconds`);
            }
            if (value.capturedBy !== undefined && value.capturedBy !== "agent" && value.capturedBy !== "hook") {
                return fail(`${field}.capturedBy must be agent or hook`);
            }
            return {
                ok: true,
                value: {
                    type,
                    command: command.value,
                    exitCode: value.exitCode,
                    tree: value.tree,
                    capturedAt: value.capturedAt,
                    ...(value.capturedBy === "hook" ? { capturedBy: "hook" } : {}),
                },
            };
        }
        case "dispute.dismiss": {
            const extra = noExtra(["type", "id", "reason"]);
            if (extra)
                return fail(extra);
            if (typeof value.id !== "string")
                return fail(`${field}.id must be a string`);
            const cleanedId = value.id.trim();
            if (!ID_PATTERNS.d.test(cleanedId) && !ID_PATTERNS.c.test(cleanedId)) {
                return fail(`${field}.id must look like d-7 or c-7`);
            }
            let reason;
            if (value.reason !== undefined) {
                const parsedReason = shortText(value.reason, `${field}.reason`);
                if (!parsedReason.ok)
                    return parsedReason;
                reason = parsedReason.value;
            }
            return { ok: true, value: { type, id: cleanedId, ...(reason ? { reason } : {}) } };
        }
        case "workstream.close": {
            const extra = noExtra(["type"]);
            return extra ? fail(extra) : { ok: true, value: { type } };
        }
        case "seal": {
            const extra = noExtra(["type", "goal", "nextAction"]);
            if (extra)
                return fail(extra);
            let goal;
            if (value.goal !== undefined) {
                const parsedGoal = shortText(value.goal, `${field}.goal`, LEDGER_MAX_GOAL);
                if (!parsedGoal.ok)
                    return parsedGoal;
                goal = parsedGoal.value;
            }
            const nextAction = shortText(value.nextAction, `${field}.nextAction`);
            if (!nextAction.ok)
                return nextAction;
            return { ok: true, value: { type, ...(goal !== undefined ? { goal } : {}), nextAction: nextAction.value } };
        }
        default:
            return null;
    }
}
/**
 * Check one op. A known type is checked field by field and rebuilt from its named fields, so a typo
 * or a smuggled field is refused by name. An unknown type is kept as sent (`unsupported`, bounded in
 * size). Every op, known or not, goes through the secret scan and the `FILL:` guard.
 */
export function parseLedgerOp(value, field = "op") {
    if (!isObject(value))
        return fail(`${field} must be an object`);
    const type = value.type;
    if (typeof type !== "string" || !type.trim() || type.length > MAX_TYPE)
        return fail(`${field}.type is required`);
    const known = parseKnown(type, value, field);
    let result;
    if (known) {
        if (!known.ok)
            return known;
        result = { kind: "known", op: known.value };
    }
    else {
        let size;
        try {
            size = JSON.stringify(value).length;
        }
        catch {
            return fail(`${field} must be plain JSON`);
        }
        if (size > MAX_UNSUPPORTED_JSON)
            return fail(`${field} is too large`);
        result = { kind: "unsupported", op: value };
    }
    const placeholder = findPlaceholderIn(result.op, field);
    if (placeholder)
        return fail(`${placeholder} still contains a FILL: placeholder`);
    // Saved text reaches every later session, so a secret is refused, never stored.
    const secret = findSecretInValue(result.op, field);
    if (secret)
        return fail(`${secret.field} looks like ${secret.shape}. Remove it; Hypher never stores secrets.`);
    return { ok: true, value: result };
}
/**
 * Check a whole call. One malformed known op refuses the call; nothing is partly applied. Known ops
 * come back rebuilt from their named fields, unknown ones as sent. `maxOps` is for a call the server made itself.
 */
export function parseLedgerCall(value, maxOps = LEDGER_MAX_OPS_PER_CALL) {
    if (!isObject(value))
        return fail("call must be an object");
    const extra = unknownKey(value, ["baseRevision", "idempotencyKey", "repo", "ops"]);
    if (extra)
        return fail(`call.${extra} is not allowed`);
    const base = value.baseRevision;
    if (typeof base !== "number" || !Number.isInteger(base) || base < 0 || base > 1_000_000) {
        return fail("baseRevision must be a non-negative integer");
    }
    let idempotencyKey;
    if (value.idempotencyKey !== undefined) {
        const key = shortText(value.idempotencyKey, "idempotencyKey", MAX_KEY);
        if (!key.ok)
            return key;
        idempotencyKey = key.value;
    }
    const repo = parseRepoSnapshot(value.repo);
    if (!repo.ok)
        return repo;
    const repoSecret = findSecretInValue(repo.value, "repo");
    if (repoSecret)
        return fail(`${repoSecret.field} looks like ${repoSecret.shape}. Remove it; Hypher never stores secrets.`);
    if (!Array.isArray(value.ops))
        return fail("ops must be an array");
    if (value.ops.length === 0)
        return fail("ops is required");
    if (value.ops.length > maxOps) {
        return fail(`A call carries at most ${maxOps} ops; this one has ${value.ops.length}.`);
    }
    const ops = [];
    for (let index = 0; index < value.ops.length; index += 1) {
        const parsed = parseLedgerOp(value.ops[index], `ops[${index}]`);
        if (!parsed.ok)
            return parsed;
        ops.push(parsed.value.op);
    }
    return { ok: true, value: { baseRevision: base, ...(idempotencyKey ? { idempotencyKey } : {}), repo: repo.value, ops } };
}
/**
 * A hash of the body of a call: the revision it rebases from, the branch, and the ops. The same key
 * with a different hash is refused; the same key with the same hash is a retry.
 */
export function ledgerCallContentHash(call) {
    return sha256Hex(canonicalJson({ baseRevision: call.baseRevision, branch: call.repo.branch, ops: call.ops }));
}
/** The key for a call that did not name one: a hash of the base revision and the ops, as the CLI does for v1. */
export function ledgerCallKey(call) {
    return call.idempotencyKey ?? defaultIdempotencyKey(call.baseRevision, { branch: call.repo.branch, ops: call.ops });
}
