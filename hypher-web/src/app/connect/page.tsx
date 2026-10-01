import type { ReactNode } from "react";
import Link from "next/link";
import { SignOutButton } from "@clerk/nextjs";
import { fetchQuery } from "convex/nextjs";
import { api } from "../../../convex/_generated/api";
import { NEW_PROJECT_CHOICE, keyNameFor, normalizeUserCode, suggestedProjectName } from "../../../shared/cliDevice";
import { requireBetaAccess } from "@/lib/serverAuth";
import { approvedSummary, connectProblem } from "@/lib/connectRecovery";

export const metadata = { title: "Connect this computer · Hypher" };

type Params = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function asked(requestedAt: number, now: number, ip: string | null): string {
  const minutes = Math.max(0, Math.round((now - requestedAt) / 60_000));
  const when = minutes < 1 ? "just now" : `${minutes} min ago`;
  return ip ? `Asked ${when} from ${ip}.` : `Asked ${when}.`;
}

function ApiKeysLink({ children = "Settings → API keys" }: { children?: ReactNode }) {
  return (
    <Link href="/app/settings/api-keys" className="integrations-docs-link">
      {children}
    </Link>
  );
}

/** The code field: the first screen, and the recovery for a code that does not match. */
function CodeForm({ error, value }: { error?: string; value?: string }) {
  return (
    <form method="get" action="/connect" className="connect-form">
      {error ? <p role="alert" id="connect-code-error">{error}</p> : null}
      <label htmlFor="connect-code-input">Code shown in your terminal</label>
      <input
        id="connect-code-input"
        name="code"
        autoComplete="off"
        spellCheck={false}
        placeholder="KQ7-M2P"
        defaultValue={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "connect-code-error" : undefined}
        className="connect-code-input"
      />
      <button type="submit" className="btn-secondary">Continue</button>
    </form>
  );
}

/** Approved: say what was authorized and what the terminal still does, from the request itself. */
async function ApprovedPanel({ code }: { code: string | null }) {
  let summary: ReturnType<typeof approvedSummary> | null = null;
  if (code) {
    try {
      const session = await requireBetaAccess();
      const request = await fetchQuery(api.cliDevice.getForApproval, { userCode: code, now: Date.now() }, { token: session.convexToken });
      if (request.found && !request.otherAccount && (request.status === "approved" || request.status === "consumed")) {
        summary = approvedSummary({
          purpose: request.purpose,
          machineName: request.machineName,
          repository: request.repository,
          projectName: request.linkedProject?.name ?? null,
          keyName: keyNameFor(request.machineName),
        });
      }
    } catch {
      summary = null;
    }
  }
  return (
    <section className="oauth-consent-panel" aria-live="polite">
      <h1>Approved</h1>
      {summary ? (
        <>
          <dl className="connect-summary">
            {summary.authorized.map((row) => (
              <div key={row.label}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
          <p className="connect-summary-head">Next, in your terminal</p>
          <ul className="connect-next">
            {summary.next.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      ) : (
        <p>Go back to your terminal; it finishes on its own.</p>
      )}
      <p className="connect-links">
        <Link href="/app/settings/integrations" className="integrations-docs-link">
          Where your setup stands
        </Link>
        <span aria-hidden> · </span>
        <ApiKeysLink>Revoke this computer in Settings → API keys</ApiKeysLink>
      </p>
    </section>
  );
}

/**
 * Approve one Hypher CLI on one computer. One heading, the machine name, the
 * code to compare, Approve and Cancel. Approve is never focused for you, and
 * status is always written out, never shown by color alone. Every dead end
 * names one way forward.
 */
export default async function ConnectPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const typed = first(params.code);
  const code = normalizeUserCode(typed);
  const done = first(params.done);
  const error = first(params.error);

  if (done === "approved") {
    return (
      <main className="oauth-consent-page">
        <ApprovedPanel code={code} />
      </main>
    );
  }

  if (done === "cancelled") {
    return (
      <main className="oauth-consent-page">
        <section className="oauth-consent-panel" aria-live="polite">
          <h1>Cancelled</h1>
          <p>Nothing was connected. You can close this tab.</p>
          <p className="connect-note">Meant to approve? Run the same command again in your terminal for a new code.</p>
        </section>
      </main>
    );
  }

  if (!code) {
    return (
      <main className="oauth-consent-page">
        <section className="oauth-consent-panel">
          <h1>Connect this computer</h1>
          <CodeForm
            error={error || (typed ? "That does not look like a code. It is six letters and numbers, like KQ7-M2P." : undefined)}
            value={typed || undefined}
          />
        </section>
      </main>
    );
  }

  const session = await requireBetaAccess();
  const now = Date.now();
  const request = await fetchQuery(api.cliDevice.getForApproval, { userCode: code, now }, { token: session.convexToken });
  const problem = connectProblem(request);

  if (!request.found || problem) {
    return (
      <main className="oauth-consent-page">
        <section className="oauth-consent-panel">
          <h1>Connect this computer</h1>
          {problem?.kind === "invalid" ? (
            <CodeForm error={problem?.message} value={code} />
          ) : (
            <>
              <p role="alert">{problem?.message}</p>
              {problem && "rerun" in problem ? <p className="connect-recovery">{problem.rerun}</p> : null}
              {problem?.kind === "used" ? (
                <p className="connect-links">
                  <ApiKeysLink>See approved computers in Settings → API keys</ApiKeysLink>
                </p>
              ) : null}
              {problem?.kind === "other-account" ? (
                <div className="connect-actions">
                  <SignOutButton redirectUrl={`/sign-in?redirect_url=${encodeURIComponent(`/connect?code=${code}`)}`}>
                    <button type="button" className="settings-github-connect">Switch account</button>
                  </SignOutButton>
                </div>
              ) : null}
            </>
          )}
        </section>
      </main>
    );
  }

  const linking = request.purpose === "link";
  // No free project to pick: creating one is the only choice, so there is no picker to show.
  const onlyNew = request.needsProject && request.projects.length === 0;
  return (
    <main className="oauth-consent-page">
      <section className="oauth-consent-panel">
        <h1>{linking ? "Link a repository" : "Connect this computer"}</h1>
        <p className="connect-machine">{request.machineName}</p>
        <p>
          {asked(request.requestedAt, now, request.requestIp)} Approve only if you just ran{" "}
          <code>{linking ? "hypher link" : "hypher init"}</code> there.
          {linking ? "" : " It gets its own API key, named for this computer, for its hooks. Hypher never reads your code."}
        </p>
        <p>Check that this code matches your terminal:</p>
        <p className="connect-code" aria-label={`Code ${code.split("").join(" ")}`}>{code}</p>
        {error ? <p role="alert">{error}</p> : null}
        <form method="post" action="/api/cli/device/approve" className="connect-form">
          <input type="hidden" name="code" value={code} />
          {request.repository && request.linkedProject ? (
            <p>
              {request.repository} → project “{request.linkedProject.name}”
            </p>
          ) : null}
          {request.needsProject && !onlyNew ? (
            <>
              <label htmlFor="connect-project">Project for <span className="connect-repo">{request.repository}</span></label>
              <select id="connect-project" name="projectId" required defaultValue="" className="connect-select">
                <option value="" disabled>Pick a project</option>
                {request.projects.map((project) => (
                  <option key={project.id} value={project.id}>{project.name}</option>
                ))}
                <option value={NEW_PROJECT_CHOICE}>A new project…</option>
              </select>
            </>
          ) : null}
          {onlyNew ? (
            <>
              <p>No project is linked to {request.repository} yet. Approving creates one for it.</p>
              <input type="hidden" name="projectId" value={NEW_PROJECT_CHOICE} />
            </>
          ) : null}
          {request.needsProject ? (
            // Shown only while "A new project" is picked (CSS :has); older browsers show it always, and the server ignores it otherwise.
            <div className="connect-new-project" data-only={onlyNew ? "true" : undefined}>
              <label htmlFor="connect-new-project-name">New project name</label>
              <input
                id="connect-new-project-name"
                name="newProjectName"
                defaultValue={suggestedProjectName(request.repository)}
                maxLength={80}
                required={onlyNew}
                autoComplete="off"
                className="connect-code-input"
              />
            </div>
          ) : null}
          <div className="connect-actions">
            <button type="submit" name="action" value="approve" className="settings-github-connect">Approve</button>
            <button type="submit" name="action" value="cancel" className="btn-secondary" formNoValidate>Cancel</button>
          </div>
        </form>
        <p className="connect-note">
          Pilot · not yet recorded. Revoke this computer any time in <ApiKeysLink />.
        </p>
      </section>
    </main>
  );
}
