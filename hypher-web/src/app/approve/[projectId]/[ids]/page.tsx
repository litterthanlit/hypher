import type { ReactNode } from "react";
import { fetchQuery } from "convex/nextjs";
import { api } from "../../../../../convex/_generated/api";
import { parseApprovalIds } from "../../../../../shared/decisionApproval";
import { LEDGER_MAX_TEXT } from "../../../../../shared/ledgerOps";
import { requireBetaAccess, ServerAuthError } from "@/lib/serverAuth";

export const metadata = { title: "Approve a decision · Hypher", robots: { index: false } };

const PROBLEMS: Record<string, string> = {
  answered: "This was already answered, so your last press changed nothing.",
  changed: "This changed after you opened it, so nothing was approved. Read it again below.",
  secret: "Your reason looks like it holds a password or a key, so nothing was saved. Leave it out and answer again.",
  busy: "Too many answers in a few minutes. Wait a little, then try again.",
  failed: "That did not go through, and nothing changed. Try again.",
};

const AGENTS: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", cursor: "Cursor" };

function Panel({ children }: { children: ReactNode }) {
  return (
    <main className="oauth-consent-page">
      <section className="oauth-consent-panel">{children}</section>
    </main>
  );
}

/** The one yes: the exact words an agent suggested, and a button only the signed-in person can press. Opening the page changes nothing. */
export default async function ApprovePage({ params, searchParams }: {
  params: Promise<{ projectId: string; ids: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { projectId, ids: rawIds } = await params;
  const { problem } = await searchParams;
  const ids = parseApprovalIds(decodeURIComponent(rawIds));

  let session: Awaited<ReturnType<typeof requireBetaAccess>>;
  try {
    session = await requireBetaAccess();
  } catch (error) {
    if (!(error instanceof ServerAuthError) || error.status !== 403) throw error;
    return (
      <Panel>
        <h1>Private beta access required</h1>
        <p role="alert">Your account does not have Hypher beta access yet. Open <a href="/app">Hypher</a> to request it.</p>
      </Panel>
    );
  }

  const found = ids && await fetchQuery(api.ledgerHuman.getDecisions, { projectId, ids }, { token: session.convexToken });
  if (!found) {
    return (
      <Panel>
        <h1>Nothing to approve here</h1>
        <p>This link does not match a decision in your account. Check that you are signed in to the right one.</p>
      </Panel>
    );
  }

  const { projectName, decisions } = found;
  const open = decisions.filter((item) => item.status !== "approved" && item.status !== "retired");
  const approved = decisions.filter((item) => item.status === "approved");
  // A yes to one of two rivals drops the other, so they cannot be approved together.
  const pickOne = open.some((item) => item.rivals.some((rival) => open.some((other) => other.id === rival.id)));
  const heading = open.length
    ? pickOne ? "Which decision do you approve?" : open.length === 1 ? "Approve this decision?" : `Approve these ${open.length} decisions?`
    : approved.length === decisions.length ? "Approved" : approved.length ? "Answered" : "Not approved";
  const problemNow = problem === "changed" && !open.length ? "answered" : problem;
  const message = typeof problemNow === "string" && Object.hasOwn(PROBLEMS, problemNow) ? PROBLEMS[problemNow] : null;

  return (
    <Panel>
      <p className="approve-project">{projectName}</p>
      <h1>{heading}</h1>
      {message ? <p role="alert">{message}</p> : null}
      <ul className="approve-list">
        {decisions.map((item) => (
          <li key={item.id}>
            <p className="approve-text">{item.text}</p>
            {item.reason ? <p>Why: {item.reason}</p> : null}
            {item.replaces ? (
              <p>
                {item.replaces.approved ? "Replaces your approved decision" : item.replaces.inUse ? "Replaces" : "Took the place of an earlier suggestion"}: {item.replaces.text}
              </p>
            ) : null}
            {item.rivals.length ? <p>A yes to this drops: {item.rivals.map((rival) => rival.text).join("; ")}</p> : null}
            {item.suggestedBy ? <p className="approve-meta">Suggested by {AGENTS[item.suggestedBy] ?? item.suggestedBy}</p> : null}
            {decisions.length > 1 && open.length < decisions.length ? (
              <p className="approve-meta">{item.status === "approved" ? "Approved" : item.status === "retired" ? "Not in use" : "Waiting for you"}</p>
            ) : null}
            {pickOne && open.includes(item) ? (
              <form method="post" action="/api/decisions/answer">
                <input type="hidden" name="projectId" value={projectId} />
                <input type="hidden" name="decision" value={`${item.id}:${item.shown}`} />
                <button type="submit" name="answer" value="approve" className="settings-github-connect" aria-label={`Yes, approve: ${item.text}`}>Yes, approve this</button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
      {open.length ? (
        <form method="post" action="/api/decisions/answer">
          <input type="hidden" name="projectId" value={projectId} />
          {open.map((item) => <input key={item.id} type="hidden" name="decision" value={`${item.id}:${item.shown}`} />)}
          {/* Enter in a one-line field would press the first button, which is the yes. */}
          <p className="approve-reason">
            <label htmlFor="approve-reason">If no, tell agents why (optional)</label>
            <textarea id="approve-reason" name="reason" rows={2} maxLength={LEDGER_MAX_TEXT} className="connect-code-input" />
          </p>
          <div className="connect-actions">
            {pickOne ? null : (
              <button type="submit" name="answer" value="approve" className="settings-github-connect">
                {open.length === 1 ? "Yes, approve" : `Yes, approve all ${open.length}`}
              </button>
            )}
            <button type="submit" name="answer" value="reject" className="btn-secondary">{open.length === 1 ? "No" : "No to all"}</button>
          </div>
        </form>
      ) : (
        <p role="status">
          {approved.length
            ? "Agents see this the next time they load the project. You can close this page."
            : "Agents will not treat this as a current decision. You can close this page."}
        </p>
      )}
    </Panel>
  );
}
