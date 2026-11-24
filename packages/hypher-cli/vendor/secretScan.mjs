// Generated from hypher-web/shared/secretScan.ts by script/sync-hypher-shared.mjs. Do not edit.
/**
 * Common secret shapes, refused in agent-written handoff text. The CLI scans
 * before upload and the server scans again on every structured save, because
 * saved text reaches every later session. The match itself is never echoed.
 */
// Word boundary that also fires immediately after URL-encoded delimiters (%20, %3D, %3A, %22)
// where \b would fail because hex digits [0-9A-Fa-f] are \w characters.
const PREFIX_BOUNDARY = "(?:(?<![A-Za-z0-9_])|(?<=%[0-9A-Fa-f]{2}))";
function prefixed(body, flags = "") {
    return new RegExp(`${PREFIX_BOUNDARY}${body}`, flags);
}
export const SECRET_SHAPES = [
    { name: "a Hypher API key (hyp_…)", pattern: prefixed("hyp_[A-Za-z0-9]{16,}") },
    { name: "an API secret key (sk-…)", pattern: prefixed("sk-(?:[A-Za-z]+-)?[A-Za-z0-9_-]{16,}") },
    { name: "a GitHub token (ghp_…)", pattern: prefixed("gh[pousr]_[A-Za-z0-9]{20,}") },
    { name: "an AWS access key", pattern: prefixed("(?:AKIA|ASIA)[0-9A-Z]{16}\\b") },
    { name: "a private key (PEM)", pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
    { name: "a Stripe key (sk_live_…)", pattern: prefixed("[sr]k_(?:live|test)_[A-Za-z0-9]{16,}") },
    { name: "a GitHub token (github_pat_…)", pattern: prefixed("github_pat_[A-Za-z0-9_]{22,}") },
    { name: "a Hypher token (hct_, hya_, hyc_, hyh_, hdc_…)", pattern: prefixed("h(?:ct|ya|yc|yh|dc)_[A-Za-z0-9_-]{16,}") },
    { name: "a Slack token (xox…)", pattern: prefixed("xox[abprs]-[A-Za-z0-9-]{10,}") },
    { name: "a Google API key (AIza…)", pattern: prefixed("AIza[0-9A-Za-z_-]{35}\\b") },
    { name: "a JSON web token", pattern: prefixed("eyJ[A-Za-z0-9_-]{10,}\\.eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}") },
    { name: "an npm token (npm_…)", pattern: prefixed("npm_[A-Za-z0-9]{30,}") },
    { name: "a GitLab token (glpat-…)", pattern: prefixed("glpat-[A-Za-z0-9_-]{20,}") },
    { name: "a Hugging Face token (hf_…)", pattern: prefixed("hf_[A-Za-z0-9]{30,}") },
    { name: "a Linear API key (lin_api_…)", pattern: prefixed("lin_api_[A-Za-z0-9]{30,}") },
    {
        name: "an Authorization header credential",
        pattern: /Authorization:\s*(?:Bearer|Basic)\s+(?![<$*\[\.])(?!(?:your_|example|placeholder|redacted|test_token|dummy))[A-Za-z0-9._~+/=-]{20,}/i,
    },
    {
        name: "a database or broker URL with a password",
        pattern: /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^/\s:@]*:(?!(?:<[^>]*>|\$\{?[^}@\s]+\}?|\*+|\.+|…|\[redacted\]|(?:password|pass|changeme|secret|xxxx+)@))[^/\s@]{4,}@[^/\s]+/i,
    },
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
