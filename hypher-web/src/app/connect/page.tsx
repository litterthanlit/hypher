import { fetchQuery } from "convex/nextjs";
import { api } from "../../../convex/_generated/api";
import { NEW_PROJECT_CHOICE, normalizeUserCode, suggestedProjectName } from "../../../shared/cliDevice";
import { requireBetaAccess, ServerAuthError } from "@/lib/serverAuth";
import { HypherMark } from "@/components/HypherMark";

// One title for both requests the page approves: connecting a computer and linking a repository.
export const metadata = { title: "Approve in Hypher" };

type Params = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function asked(requestedAt: number, now: number, ip: string | null): string {
  const minutes = Math.max(0, Math.round((now - requestedAt) / 60_000));
  const when = minutes < 1 ? "just now" : `${minutes} min ago`;
  return ip ? `Asked ${when} from ${ip}.` : `Asked ${when}.`;
}

function ConnectBrand({ label = "CLI Device Approval" }: { label?: string }) {
  return (
    <div className="oauth-consent-brand">
      <span className="oauth-consent-lockup">
        <HypherMark />
        <span>hypher</span>
      </span>
      <span className="oauth-consent-tag">{label}</span>
    </div>
  );
}

/**
 * Approve one Hypher CLI on one computer. One heading, the machine name, the
 * code to compare, Approve and Cancel. Approve is never focused for you, and
 * status is always written out, never shown by color alone.
 */
export default async function ConnectPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const code = normalizeUserCode(first(params.code));
  const done = first(params.done);
  const error = first(params.error);

  if (done === "approved" || done === "cancelled") {
    return (
      <main className="oauth-consent-page">
        <section className="oauth-consent-panel" aria-live="polite">
          <ConnectBrand />
          <h1>{done === "approved" ? "Approved" : "Cancelled"}</h1>
          <p>
            {done === "approved"
              ? "Go back to your terminal; it finishes on its own. You can revoke this key any time in Settings → API keys."
              : "Nothing was connected. You can close this tab."}
          </p>
        </section>
      </main>
    );
  }

  if (!code) {
    return (
      <main className="oauth-consent-page">
        <section className="oauth-consent-panel">
          <ConnectBrand />
          <h1>Connect this computer</h1>
          {error ? <p role="alert">{error}</p> : null}
          <form method="get" action="/connect" className="connect-form">
            <label htmlFor="connect-code-input">Code shown in your terminal</label>
            <input id="connect-code-input" name="code" autoComplete="off" spellCheck={false} placeholder="KQ7-M2P" className="connect-code-input" />
            <div className="connect-actions">
              <button type="submit" className="settings-github-connect">Continue</button>
            </div>
          </form>
        </section>
      </main>
    );
  }

  let session: Awaited<ReturnType<typeof requireBetaAccess>>;
  try {
    session = await requireBetaAccess();
  } catch (err) {
    if (err instanceof ServerAuthError && err.status === 403) {
      return (
        <main className="oauth-consent-page">
          <section className="oauth-consent-panel">
            <ConnectBrand />
            <h1>Private beta access required</h1>
            <p role="alert">
              Your account does not have Hypher beta access yet. Open <a href="/app">/app</a> to request access, then run the command again.
            </p>
          </section>
        </main>
      );
    }
    throw err;
  }
  const now = Date.now();
  const request = await fetchQuery(api.cliDevice.getForApproval, { userCode: code, now }, { token: session.convexToken });
  const unusable = !request.found
    ? "That code is not valid. Check it against your terminal."
    : request.expired
      ? "That code expired. Run the command again for a new one."
      : request.status !== "pending"
        ? "That code was already used."
        : request.otherAccount
          ? "This request came from a computer connected to another Hypher account."
          : null;

  if (!request.found || unusable) {
    return (
      <main className="oauth-consent-page">
        <section className="oauth-consent-panel">
          <ConnectBrand />
          <h1>Connect this computer</h1>
          <p role="alert">{unusable}</p>
        </section>
      </main>
    );
  }

  const linking = request.purpose === "link";
  const approvingItem = request.purpose === "approve";
  const retiringItem = request.purpose === "retire";
  const isLedgerAction = approvingItem || retiringItem;
  // No free project to pick: creating one is the only choice, so there is no picker to show.
  const onlyNew = request.needsProject && request.projects.length === 0;
  const heading = approvingItem
    ? `Approve ${request.itemId ?? "item"}`
    : retiringItem
      ? `Retire ${request.itemId ?? "item"}`
      : linking
        ? "Link a repository"
        : "Connect this computer";
  const commandName = approvingItem
    ? `hypher approve ${request.itemId ?? ""}`.trim()
    : retiringItem
      ? `hypher retire ${request.itemId ?? ""}`.trim()
      : linking
        ? "hypher link"
        : "hypher init";
  return (
    <main className="oauth-consent-page">
      <section className="oauth-consent-panel">
        <ConnectBrand />
        <h1>{heading}</h1>
        <p className="connect-machine">{request.machineName}</p>
        <p>
          {asked(request.requestedAt, now, request.requestIp)} Approve only if you just ran{" "}
          <code>{commandName}</code> there.
          {isLedgerAction || linking ? "" : " It gets its own API key, named for this computer, for its hooks. Hypher never reads your code."}
        </p>
        {isLedgerAction ? (
          <div className="connect-ledger-preview">
            {request.projectName ? <p>Project: <strong>{request.projectName}</strong></p> : null}
            {request.itemText ? <p>{request.itemId}: {request.itemText}</p> : null}
            {retiringItem && request.reason ? <p>Reason: {request.reason}</p> : null}
          </div>
        ) : null}
        <p>Check that this code matches your terminal:</p>
        <p className="connect-code" aria-label={`Code ${code.split("").join(" ")}`}>{code}</p>
        {error ? <p role="alert">{error}</p> : null}
        <form method="post" action="/api/cli/device/approve" className="connect-form">
          <input type="hidden" name="code" value={code} />
          {!isLedgerAction && request.repository && request.linkedProject ? (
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
        <p className="connect-note">Pilot · M0 switch &amp; M2 ledger recorded; Pull the plug not yet recorded. Revoke this computer any time in Settings → API keys.</p>
      </section>
    </main>
  );
}
