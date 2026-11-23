"use client";

import { useId, useState } from "react";
import { useAction } from "convex/react";
import { toast } from "sonner";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { normalizeGitHubRepo } from "../../shared/githubRepo";
import { RepoIcon } from "./Icons";

const LINK_COMMAND = "hypher link";
const INVALID = "Enter a repo as owner/name or paste its GitHub URL.";

type LinkResult = { ok: true; repo: string } | { ok: false; error: string };

/** Same normalisation the server applies, so a typo is caught before the round trip. */
export function planRepoLink(input: string): LinkResult {
  const repo = normalizeGitHubRepo(input);
  return repo ? { ok: true, repo } : { ok: false, error: INVALID };
}

type ViewProps = {
  repo: string | null | undefined;
  onLink: (repo: string) => Promise<LinkResult>;
  /** Test and first-run hook: render with the form already open. */
  initialOpen?: boolean;
};

/**
 * The project's repository binding, in the Pulse header. A person binds it here
 * or with `hypher link` in a terminal; Hypher never guesses one.
 */
export function RepoLinkView({ repo, onLink, initialOpen = false }: ViewProps) {
  const [open, setOpen] = useState(initialOpen);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const hintId = useId();

  if (!open) {
    return repo ? (
      <p className="repo-link repo-link--linked">
        <RepoIcon />
        <span className="repo-link__name">{repo}</span>
        <button type="button" className="repo-link__text-btn" onClick={() => { setValue(repo); setOpen(true); }}>
          Change
        </button>
      </p>
    ) : (
      <p className="repo-link repo-link--empty">
        <button type="button" className="repo-link__cta" onClick={() => setOpen(true)}>
          <RepoIcon />
          Link a repo
        </button>
        <span className="repo-link__why">Agents in that repo load this note on their own.</span>
      </p>
    );
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const plan = planRepoLink(value);
    if (!plan.ok) {
      setError(plan.error);
      return;
    }
    setBusy(true);
    setError(null);
    const result = await onLink(plan.repo);
    setBusy(false);
    if (result.ok) {
      setOpen(false);
      setValue("");
    } else {
      setError(result.error);
    }
  };

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(LINK_COMMAND);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <form className="repo-link-form" onSubmit={(e) => void submit(e)} noValidate>
      <label htmlFor="repo-link-input" className="repo-link-form__label">GitHub repository</label>
      <div className="repo-link-form__row">
        <span className="repo-link-form__field">
          <RepoIcon />
          <input
            id="repo-link-input"
            type="text"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            value={value}
            onChange={(e) => { setValue(e.target.value); if (error) setError(null); }}
            placeholder="owner/name or https://github.com/owner/name"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${hintId}-error` : hintId}
            disabled={busy}
          />
        </span>
        <button type="submit" className="project-pulse-btn project-pulse-btn--primary" disabled={busy}>
          {busy ? "Linking…" : "Link"}
        </button>
        <button type="button" className="project-pulse-btn" onClick={() => { setOpen(false); setError(null); }} disabled={busy}>
          Cancel
        </button>
      </div>
      {error ? (
        <p id={`${hintId}-error`} className="repo-link-form__error" role="alert">{error}</p>
      ) : (
        <p id={hintId} className="repo-link-form__hint">
          Or, from inside the repo, run{" "}
          <button type="button" className="repo-link-form__cmd" onClick={() => void copyCommand()} aria-label={`Copy ${LINK_COMMAND}`}>
            <code>{LINK_COMMAND}</code>
            <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
          </button>
          {" "}and approve once in the browser.
        </p>
      )}
    </form>
  );
}

export function RepoLink({ projectId, repo }: { projectId: string; repo: string | null | undefined }) {
  const connectRepo = useAction(api.githubIntegrations.connectRepoToProject);
  const onLink = async (input: string): Promise<LinkResult> => {
    try {
      const result = await connectRepo({ projectId: projectId as Id<"objects">, repoInput: input });
      if (result.ok) {
        toast.success(`Linked ${result.repo}`);
        return { ok: true, repo: result.repo };
      }
      return { ok: false, error: result.error };
    } catch (err) {
      console.error("[RepoLink] connect", err);
      return { ok: false, error: "Could not link the repo. Try again in a moment." };
    }
  };
  return <RepoLinkView repo={repo} onLink={onLink} />;
}
