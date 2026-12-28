"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useConvexAuth, useMutation, useQueries, type RequestForQueries } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

type Status = NonNullable<FunctionReturnType<typeof api.council.status>>;
type Target = FunctionArgs<typeof api.council.stop>;
type StopState = "idle" | "pending" | "failed" | "stopped";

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
  const ready = isAuthenticated && !isLoading;
  // useQueries keeps a failed status subscription from taking down Project Pulse.
  const queries = useMemo(() => {
    const watch: RequestForQueries = {};
    if (ready) watch.status = { query: api.council.status, args: { projectId } };
    return watch;
  }, [ready, projectId]);
  const status: Status | Error | null | undefined = useQueries(queries).status;
  if (!ready || !status) return null;
  if (status instanceof Error) {
    return <p role="alert">Council status unavailable. Reload to check this project.</p>;
  }
  return <CouncilNotice key={status.requestId} projectId={projectId} status={status} />;
}

function CouncilNotice({ projectId, status }: { projectId: Id<"objects">; status: Status }) {
  const stop = useMutation(api.council.stop);
  const lock = useRef(false);
  const notice = useRef<HTMLDivElement>(null);
  const returnFocus = useRef(false);
  const [action, setAction] = useState<StopState>("idle");
  const state = action === "stopped" && status.state === "active" ? "stopped" : status.state;
  const [elapsed, setElapsed] = useState(() => Date.now() >= status.expires);

  useEffect(() => {
    if (state !== "active" && returnFocus.current) {
      returnFocus.current = false;
      notice.current?.focus();
    }
  }, [state]);

  // The device clock is advisory. Only the server can expire a request.
  useEffect(() => {
    if (state !== "active" || elapsed) return;
    const timeout = setTimeout(() => setElapsed(true), Math.max(0, status.expires - Date.now()));
    return () => clearTimeout(timeout);
  }, [elapsed, state, status.expires]);

  return (
    <aside className="project-pulse-needs-you council-controls" aria-label="Council">
      <div>
        <div ref={notice} role="status" tabIndex={-1}>
          <p><strong>Council · {state === "active" && elapsed ? "Check deadline" : state}</strong>
            {" · "}{status.started} of 6 turns started · {status.answered} {status.answered === 1 ? "answer" : "answers"}</p>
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
          onBlur={() => { returnFocus.current = false; }}
          onClick={() => {
            returnFocus.current = true;
            void requestStop(lock, { projectId, requestId: status.requestId }, stop, setAction);
          }}
        >
          {action === "pending" ? "Stopping…" : "Stop Council"}
        </button>
      )}
    </aside>
  );
}
