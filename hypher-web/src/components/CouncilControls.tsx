"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useConvexAuth, useMutation, useQueries, type RequestForQueries } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

type Status = NonNullable<FunctionReturnType<typeof api.council.status>>;
type Target = FunctionArgs<typeof api.council.stop>;
type StopState = "idle" | "pending" | "failed" | "stopped";
export const practiceButtonText = {
  idle: "Start rehearsal", pending: "Starting…", accepted: "Started",
  declined: "Unavailable", unknown: "Start unconfirmed",
};
type PracticeState = keyof typeof practiceButtonText;
type StartFocus = { current: boolean };

// Unlike Stop, starting is one-shot even if the response goes missing.
export async function requestPractice(
  lock: { current: boolean },
  projectId: Id<"objects">,
  begin: (args: FunctionArgs<typeof api.council.beginPractice>) => Promise<boolean>,
  setState: (state: PracticeState) => void,
) {
  if (lock.current) return;
  lock.current = true;
  setState("pending");
  try {
    const accepted = await begin({ projectId, consent: "council-stop-v1" });
    setState(accepted ? "accepted" : "declined");
  } catch {
    setState("unknown");
  }
}

// The lock belongs to a single mounted project and request. Never retry a
// stale stop against whatever discussion happens to replace it.
export async function requestStop(
  lock: { current: boolean },
  target: Target,
  stop: (args: Target) => Promise<boolean>,
  setState: (state: StopState) => void,
) {
  if (lock.current) return;
  lock.current = true;
  setState("pending");
  try {
    if (await stop(target)) {
      setState("stopped");
      return;
    }
  } catch {
    // Don't expose the server error or assume a lost response means success.
  }
  lock.current = false;
  setState("failed");
}

export function CouncilControls({ projectId }: { projectId: Id<"objects"> }) {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const startFocus = useRef(false);
  const ready = isAuthenticated && !isLoading;
  // useQueries keeps a failed status subscription from taking down Project Pulse.
  const queries = useMemo(() => {
    const watch: RequestForQueries = {};
    if (ready) {
      watch.status = { query: api.council.status, args: { projectId } };
      watch.practiceAvailable = { query: api.council.practiceAvailable, args: { projectId } };
    }
    return watch;
  }, [ready, projectId]);
  const results = useQueries(queries);
  const status: Status | Error | null | undefined = results.status;
  if (!ready || status === undefined) return null;
  if (status === null) {
    return results.practiceAvailable === true ? <PracticeConsent key={projectId} projectId={projectId} startFocus={startFocus} /> : null;
  }
  if (status instanceof Error) {
    return <p role="alert">Council status unavailable. Reload to check this project.</p>;
  }
  return <CouncilNotice key={status.requestId} projectId={projectId} status={status} startFocus={startFocus} />;
}

function PracticeConsent({ projectId, startFocus }: { projectId: Id<"objects">; startFocus: StartFocus }) {
  const begin = useMutation(api.council.beginPractice);
  const lock = useRef(false);
  const [action, setAction] = useState<PracticeState>("idle");
  const description = useId();
  return (
    <aside className="project-pulse-needs-you council-controls" aria-label="Council rehearsal">
      <div>
        <p><strong>Rehearse Stop once for this project</strong></p>
        <div id={description}>
          <p>Test shared state with a fictional guest access question. Should guests see one project
            or the whole workspace? No real agents. Up to 2 simulated turns, 15 minutes maximum.</p>
          <p>Two scheduled jobs compete for the first turn. A simulated restart checks for repeats.
            Wait for “Tap Stop now” before stopping. You have 2 minutes from that signal.
            Stopping early ends the rehearsal without a result.</p>
          <p>Hypher stores counts, IDs, timing, hashes and the result until you delete this project.</p>
        </div>
        <p role="status">
          {action === "pending" && "Starting rehearsal…"}
          {action === "accepted" && "Rehearsal started. Waiting for status…"}
          {action === "declined" && "Rehearsal unavailable. Reload to check this project."}
          {action === "unknown" && "Start unconfirmed. Check project status. Do not start again."}
        </p>
      </div>
      <button type="button" className="project-pulse-btn" aria-describedby={description}
        aria-disabled={action !== "idle"}
        onBlur={() => { startFocus.current = false; }}
        onClick={event => {
          startFocus.current = event.currentTarget === event.currentTarget.ownerDocument.activeElement;
          void requestPractice(lock, projectId, begin, setAction);
        }}>
        {practiceButtonText[action]}
      </button>
    </aside>
  );
}

function practiceProgress({ phase, checkAt }: NonNullable<Status["rehearsal"]>, state: Status["state"], elapsed: boolean) {
  if (phase === "blocked" && state === "stopped") return "Stop blocked the second simulated turn.";
  if (phase === "missed") return "Window missed. The second simulated turn started before Stop.";
  if (elapsed && (phase === "waiting" || state === "active"))
    return "Check due on this device. Reload if the result does not appear.";
  if (phase === "waiting") {
    const time = new Date(checkAt).toLocaleTimeString();
    if (state === "stopped") return `Wait for the check at ${time} local time to confirm the result.`;
    if (state === "active") return `Tap Stop now, then wait for the check at ${time} local time.`;
  }
  if (state === "active" && phase === "racing") return "Two scheduled jobs are racing for the first turn. Wait for the Stop prompt.";
  if (state === "active" && phase === "restart") return "A simulated restart is checking for a repeated turn.";
  return "Inconclusive. No confirmed check of the next turn.";
}

function CouncilNotice({ projectId, status, startFocus }: {
  projectId: Id<"objects">; status: Status; startFocus: StartFocus;
}) {
  const stop = useMutation(api.council.stop);
  const lock = useRef(false);
  const notice = useRef<HTMLDivElement>(null);
  const description = useId();
  const returnFocus = useRef(false);
  const [action, setAction] = useState<StopState>("idle");
  const state = action === "stopped" && status.state === "active" ? "stopped" : status.state;
  const waiting = status.rehearsal?.phase === "waiting";
  const deadline = status.rehearsal?.phase === "waiting" ? status.rehearsal.checkAt : status.expires;
  const [elapsed, setElapsed] = useState(() => Date.now() >= deadline);

  useEffect(() => {
    if (!startFocus.current) return;
    startFocus.current = false;
    const doc = notice.current?.ownerDocument;
    if (doc && doc.activeElement === doc.body) notice.current?.focus();
  }, [startFocus]);

  useEffect(() => {
    if (state !== "active" && returnFocus.current) {
      returnFocus.current = false;
      notice.current?.focus();
    }
  }, [state]);

  // The device clock is advisory. Only the server can expire a request.
  useEffect(() => {
    if (state !== "active" && !waiting) return;
    const remaining = deadline - Date.now();
    setElapsed(remaining <= 0);
    if (remaining <= 0) return;
    const timeout = setTimeout(() => setElapsed(true), remaining);
    return () => clearTimeout(timeout);
  }, [state, deadline, waiting]);

  return (
    <aside className="project-pulse-needs-you council-controls" aria-label="Council">
      <div>
        <div ref={notice} role="status" tabIndex={-1} id={description}>
          <p>
            <strong>{status.rehearsal ? "Council rehearsal" : "Council"} · {state === "active" && elapsed ? "Check deadline" : state}</strong>
            {" · "}{status.started} of {status.rehearsal ? "2 simulated" : "6"} turns started
            {" · "}{status.answered} {status.answered === 1 ? "answer" : "answers"}
          </p>
          {status.rehearsal && <p>{practiceProgress(status.rehearsal, state, elapsed)}</p>}
          {state === "active" && (
            <p>Stop prevents new turns. Turns already started may still finish.</p>
          )}
          {state !== "active" && state !== "complete" && status.started > status.answered && (
            <p>One turn started without a recorded answer.</p>
          )}
        </div>
        {state === "active" && action === "failed" && (
          <p role="alert">Stop unconfirmed. Check your connection and try again.</p>
        )}
      </div>
      {state === "active" && (
        <button
          type="button"
          className="project-pulse-btn"
          aria-disabled={action === "pending"}
          aria-describedby={description}
          onBlur={() => { returnFocus.current = false; }}
          onClick={() => {
            returnFocus.current = true;
            void requestStop(lock, { projectId, requestId: status.requestId }, stop, setAction);
          }}
        >
          {action === "pending" ? "Stopping…" : status.rehearsal ? "Stop rehearsal" : "Stop Council"}
        </button>
      )}
    </aside>
  );
}
