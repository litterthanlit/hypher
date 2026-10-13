// Generated from hypher-web/shared/secretScan.ts by script/sync-hypher-shared.mjs. Do not edit.
/**
 * Common secret shapes, refused in agent-written handoff text. The CLI scans
 * before upload and the server scans again on every structured save, because
 * saved text reaches every later session. The match itself is never echoed.
 */
export const SECRET_SHAPES = [
    { name: "a Hypher API key (hyp_…)", pattern: /\bhyp_[A-Za-z0-9]{16,}/ },
    { name: "an API secret key (sk-…)", pattern: /\bsk-(?:[A-Za-z]+-)?[A-Za-z0-9_-]{16,}/ },
    { name: "a GitHub token (ghp_…)", pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}/ },
    { name: "an AWS access key", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
    { name: "a private key (PEM)", pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
];
/** The first secret shape in text, or null. */
export function findSecret(text) {
    for (const shape of SECRET_SHAPES) {
        if (shape.pattern.test(text))
            return shape;
    }
    return null;
}
/**
 * Walk any JSON-like value and report the first string that holds a secret,
 * with its field path (for example "decisions[1].reason").
 */
export function findSecretInValue(value, field = "text") {
    if (typeof value === "string") {
        const shape = findSecret(value);
        return shape ? { field, shape: shape.name } : null;
    }
    if (Array.isArray(value)) {
        for (let index = 0; index < value.length; index += 1) {
            const found = findSecretInValue(value[index], `${field}[${index}]`);
            if (found)
                return found;
        }
        return null;
    }
    if (value && typeof value === "object") {
        for (const [key, item] of Object.entries(value)) {
            const found = findSecretInValue(item, field === "text" ? key : `${field}.${key}`);
            if (found)
                return found;
        }
    }
    return null;
}
