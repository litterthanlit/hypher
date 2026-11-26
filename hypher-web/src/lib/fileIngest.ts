import { DEFAULT_MAX_CAPTURE_CONTENT } from "../../shared/capture";
import { findSecret } from "../../shared/secretScan";

export type LocalFileCapturePlan =
  | { kind: "note"; content: string }
  | { kind: "artifact" }
  | { kind: "refused"; reason: string };

const TEXT_CAPTURE_EXTENSIONS = new Set([
  "md",
  "markdown",
  "txt",
  "mdc",
  "rst",
  "csv",
  "tsv",
]);

const REFUSED_BASENAMES = new Set([
  ".env",
  ".npmrc",
  ".netrc",
  "id_rsa",
  "id_ed25519",
  "credentials.json",
  "service-account.json",
]);

const REFUSED_EXTENSIONS = new Set(["pem", "key", "p12", "pfx", "kdbx"]);

export function isSensitiveLocalFilename(filename: string): boolean {
  const base = filename.split(/[\\/]/).pop()?.trim().toLowerCase() ?? "";
  if (!base) return false;
  if (REFUSED_BASENAMES.has(base) || base.startsWith(".env.")) return true;
  const ext = base.includes(".") ? base.split(".").pop() ?? "" : "";
  return REFUSED_EXTENSIONS.has(ext);
}

/**
 * Inspects a local file dropped or chosen by the builder:
 * - Refuses secret-bearing filenames (.env*, .pem, .key, id_rsa) and secret-shaped file text locally.
 * - Reads non-code prose/spec/rule files (.md, .txt, .mdc, .rst, .csv) into bounded note content
 *   so agents actually receive the text in the project brief.
 * - Never uploads source code files (.ts, .js, .py, etc.), keeping them as lightweight file references.
 */
export async function extractLocalFileCapture(file: {
  name: string;
  size: number;
  text: () => Promise<string>;
}): Promise<LocalFileCapturePlan> {
  if (isSensitiveLocalFilename(file.name)) {
    return {
      kind: "refused",
      reason: `Skipped ${file.name}: credential files are never uploaded to Hypher.`,
    };
  }
  const secretName = findSecret(file.name);
  if (secretName) {
    return {
      kind: "refused",
      reason: `Skipped file: filename looks like ${secretName.name}. Hypher never stores secrets.`,
    };
  }

  const base = file.name.split(/[\\/]/).pop() ?? file.name;
  const ext = base.includes(".") ? base.split(".").pop()?.toLowerCase() ?? "" : "";
  const isCursorRulesFile = base.toLowerCase() === ".cursorrules";

  if (!TEXT_CAPTURE_EXTENSIONS.has(ext) && !isCursorRulesFile) {
    return { kind: "artifact" };
  }

  const raw = (await file.text()).replace(/\u0000/g, "").trim();
  if (!raw) {
    return { kind: "artifact" };
  }

  const header = `# ${base}\n\n`;
  const budget = Math.max(200, DEFAULT_MAX_CAPTURE_CONTENT - header.length);
  const body =
    raw.length <= budget
      ? raw
      : `${raw.slice(0, budget - 24).trimEnd()}\n\n… [truncated]`;

  const secret = findSecret(body);
  if (secret) {
    return {
      kind: "refused",
      reason: `Skipped ${base}: content looks like ${secret.name}. Remove it; Hypher never stores secrets.`,
    };
  }

  return {
    kind: "note",
    content: `${header}${body}`,
  };
}

/**
 * Merges staged text extracted from dropped/selected files into the dump box draft so the builder
 * can review or trim excerpts before anything is uploaded.
 */
export function mergeCaptureDraft(existing: string, incoming: string[]): string {
  const parts = [existing.trim(), ...incoming.map((part) => part.trim())].filter(Boolean);
  if (parts.length === 0) return "";
  const combined = parts.join("\n\n");
  if (combined.length <= DEFAULT_MAX_CAPTURE_CONTENT) return combined;
  const suffix = "\n\n… [truncated]";
  return `${combined.slice(0, DEFAULT_MAX_CAPTURE_CONTENT - suffix.length).trimEnd()}${suffix}`;
}
