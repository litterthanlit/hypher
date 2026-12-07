import type { ErrorEvent, EventHint } from "@sentry/core";
import { SECRET_SHAPES } from "./shared/secretScan";

const GLOBAL_SECRET_PATTERNS = SECRET_SHAPES.map(
  ({ pattern }) => new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`)
);

const PEM_FULL_BLOCK_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const PEM_TRUNCATED_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*$/g;

const SENSITIVE_KEYS = new Set([
  "token",
  "pat",
  "password",
  "authorization",
  "access_token",
  "refresh_token",
  "github_token",
  "secret",
  "apikey",
  "api_key",
  "cookie",
  "set-cookie",
  // User-authored project memory and capture fields must never leave in error telemetry.
  "content",
  "proposal",
  "body",
  "goal",
  "nextaction",
  "decisions",
  "constraints",
  "packetcontent",
  "completed",
  "unverified",
  "blockers",
  "reason",
  "summary",
]);

function scrubQuerySecrets(value: string): string {
  return value.replace(
    /([?&]|^)(token|code|secret|key|api_key|apikey|access_token|refresh_token)=([^&\s#]+)/gi,
    "$1$2=[redacted]"
  );
}

function scrubValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    let text = scrubQuerySecrets(
      value
        .replace(PEM_FULL_BLOCK_RE, "[redacted]")
        .replace(PEM_TRUNCATED_RE, "[redacted]")
        .replace(/Bearer\s+[\w.-]+/gi, "Bearer [redacted]")
        .replace(/\bhyp_[a-zA-Z0-9]+\b/g, "hyp_[redacted]")
        .replace(/\bhct_[a-zA-Z0-9._-]+\b/g, "hct_[redacted]")
        .replace(/\bhya_[a-zA-Z0-9._-]+\b/g, "hya_[redacted]")
        .replace(/\bhyc_[a-zA-Z0-9._-]+\b/g, "hyc_[redacted]")
        .replace(/\bhdc_[a-zA-Z0-9._-]+\b/g, "hdc_[redacted]")
        .replace(/\bhpk_[a-zA-Z0-9]+\b/g, "hpk_[redacted]")
        .replace(/\bghp_[a-zA-Z0-9]+\b/g, "ghp_[redacted]")
        .replace(/\bgithub_pat_[a-zA-Z0-9_]+\b/g, "github_pat_[redacted]")
    );
    for (const pattern of GLOBAL_SECRET_PATTERNS) {
      text = text.replace(pattern, "[redacted]");
    }
    return text;
  }
  if (Array.isArray(value)) return value.map(scrubValue);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const kl = k.toLowerCase();
      if (
        SENSITIVE_KEYS.has(kl) ||
        kl.includes("token") ||
        kl.includes("secret") ||
        kl === "pat"
      ) {
        out[k] = "[redacted]";
      } else {
        out[k] = scrubValue(v);
      }
    }
    return out;
  }
  return value;
}

export function sentryBeforeSend(
  event: ErrorEvent,
  _hint: EventHint
): ErrorEvent | null {
  if (typeof event.message === "string") {
    event.message = scrubValue(event.message) as string;
  }
  if (event.exception?.values) {
    event.exception.values = event.exception.values.map((ex) => ({
      ...ex,
      value: typeof ex.value === "string" ? (scrubValue(ex.value) as string) : ex.value,
    }));
  }
  if (event.request) {
    if (typeof event.request.url === "string") {
      event.request.url = scrubValue(event.request.url) as string;
    }
    if (event.request.query_string !== undefined) {
      event.request.query_string = scrubValue(event.request.query_string) as typeof event.request.query_string;
    }
    if (event.request.data) event.request.data = scrubValue(event.request.data);
    if (event.request.headers) {
      event.request.headers = scrubValue(event.request.headers) as Record<
        string,
        string
      >;
    }
  }
  if (event.extra) event.extra = scrubValue(event.extra) as typeof event.extra;
  if (event.contexts) event.contexts = scrubValue(event.contexts) as typeof event.contexts;
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map((b) => ({
      ...b,
      data: b.data ? (scrubValue(b.data) as typeof b.data) : b.data,
      message: typeof b.message === "string" ? (scrubValue(b.message) as string) : b.message,
    }));
  }
  return event;
}
