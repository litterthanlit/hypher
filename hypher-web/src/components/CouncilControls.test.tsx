import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useConvexAuth, useQueries } from "convex/react";
import { getFunctionName } from "convex/server";
import type { Id } from "../../convex/_generated/dataModel";
import { CouncilControls, practiceButtonText, requestPractice, requestStop } from "./CouncilControls";

vi.mock("convex/react", () => ({
  useConvexAuth: vi.fn(),
  useQueries: vi.fn(),
  useMutation: vi.fn(),
}));

const projectId = "project-a" as Id<"objects">;
const active = { requestId: "hidden-request", state: "active", started: 4, answered: 3, expires: 900_000 };

function render(status: unknown, practiceAvailable?: unknown) {
  vi.mocked(useQueries).mockReturnValue({ status, practiceAvailable });
  return renderToStaticMarkup(<CouncilControls projectId={projectId} />);
}

describe("Council in Project Pulse", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(100);
    vi.mocked(useConvexAuth).mockReturnValue({ isAuthenticated: true, isLoading: false, isRefreshing: false });
  });
  afterEach(() => { vi.useRealTimers(); });

  it("offers a one-off rehearsal only on explicit availability and confirmed empty status", () => {
    expect(render(undefined, true)).toBe("");
    expect(render(null, false)).toBe("");
    expect(render(null, new Error("private"))).toBe("");
    expect(render(active, new Error("private"))).toContain("Stop Council");
    expect(render(active, true)).not.toContain("Start rehearsal");
    const html = render(null, true);
    const watch = vi.mocked(useQueries).mock.lastCall![0].practiceAvailable;
    expect(getFunctionName(watch.query)).toBe("council:practiceAvailable");
    expect(watch.args).toEqual({ projectId });
    expect(html).toContain("Start rehearsal");
    expect(html).toContain("aria-describedby");
    expect(html).toMatch(/guest access/i);
    expect(html).toContain("whole workspace");
    expect(html).toContain("Wait for");
    expect(html).toContain("Tap Stop now");
    expect(html).toMatch(/no real agents/i);
    expect(html).toContain("2 simulated turns");
    expect(html).toContain("15 minutes");
    expect(html).toContain("2 minutes");
    expect(html).toMatch(/counts, IDs, timing, hashes and the result until you delete this project/);
  });

  it.each(["accepted", "declined", "unknown"] as const)("sends consent just once when the start is %s", async outcome => {
    const begin = vi.fn(async () => {
      if (outcome === "unknown") throw new Error("private");
      return outcome === "accepted";
    });
    const lock = { current: false };
    const set = vi.fn();
    const pending = requestPractice(lock, projectId, begin, set);
    await requestPractice(lock, projectId, begin, set);
    await pending;
    await requestPractice(lock, projectId, begin, set);
    expect(begin).toHaveBeenCalledTimes(1);
    expect(begin).toHaveBeenCalledWith({ projectId, consent: "council-stop-v1" });
    expect(set.mock.calls.flat()).toEqual(["pending", outcome]);
    expect(practiceButtonText.pending).toBe("Starting…");
    expect(practiceButtonText[outcome]).toBe({
      accepted: "Started", declined: "Unavailable", unknown: "Start unconfirmed",
    }[outcome]);
  });

  const checkAt = 120_100;
  const practice = (phase: string, state = "active") => render({
    ...active, state, started: phase === "missed" ? 2 : 1, answered: 1, rehearsal: { phase, checkAt },
  });

  it("keeps Stop throughout the race and restart, then shows when to stop and wait", () => {
    expect(practice("racing")).toContain("Two scheduled jobs");
    expect(practice("restart")).toContain("restart");
    for (const phase of ["racing", "restart", "waiting"]) {
      const html = practice(phase);
      expect(html).toContain("1 of 2 simulated turns");
      expect(html).toContain("Stop rehearsal");
      expect(html).toContain("aria-describedby");
      expect(html).not.toContain("Stop Council");
    }
    const localTime = new Date(checkAt).toLocaleTimeString();
    expect(practice("waiting")).toContain("Tap Stop");
    expect(practice("waiting")).toContain(localTime);
    const stopped = practice("waiting", "stopped");
    expect(stopped).toContain(localTime);
    expect(stopped).toContain("Wait");
    expect(stopped).not.toMatch(/<button|Tap Stop|blocked/i);
  });

  it("distinguishes confirmed denial from early stops, expiry and a missed window", () => {
    expect(practice("blocked", "stopped")).toContain("Stop blocked the second simulated turn");
    expect(practice("missed", "stopped")).toContain("second simulated turn started");
    for (const state of ["stopped", "expired", "revoked", "uncertain"]) {
      for (const phase of ["racing", "restart", "inconclusive"]) {
        const html = practice(phase, state);
        expect(html).toContain("Inconclusive");
        expect(html).not.toMatch(/<button|Tap Stop|blocked/i);
      }
    }
  });

  it("withdraws the tap instruction at the scheduled check time, before grant expiry", () => {
    vi.setSystemTime(checkAt);
    const html = practice("waiting");
    expect(html).not.toContain("Tap Stop now");
    expect(html).toContain("Stop rehearsal");
    expect(html).toContain("Reload");
    expect(practice("waiting", "stopped")).not.toContain("Wait for the check");
  });

  it("warns about a stale pending check without ever disabling Stop on the device clock", () => {
    vi.setSystemTime(active.expires);
    expect(practice("waiting")).toContain("Stop rehearsal");
    for (const state of ["active", "stopped"]) {
      const html = practice("waiting", state);
      expect(html).toContain("Reload");
      expect(html).not.toMatch(/Tap Stop now|blocked|Wait for the check/);
    }
  });

  it("subscribes only to the selected project, with no control for missing records or signed-out builders", () => {
    expect(render(undefined)).toBe("");
    expect(render(null)).toBe("");
    const watch = vi.mocked(useQueries).mock.lastCall![0].status;
    expect(getFunctionName(watch.query)).toBe("council:status");
    expect(watch.args).toEqual({ projectId });
    vi.mocked(useConvexAuth).mockReturnValue({ isAuthenticated: false, isLoading: false, isRefreshing: false });
    expect(render(active)).toBe("");
    expect(useQueries).toHaveBeenLastCalledWith({});
  });

  it("shows a single stop action and what can still be running, without identifiers", () => {
    const html = render(active);
    expect(html).toContain("4 of 6 turns started");
    expect(html).toContain("3 answers");
    expect(html).toContain("already started");
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain("Stop Council");
    expect(html).not.toContain(active.requestId);
  });

  it.each(["complete", "stopped", "revoked", "uncertain", "expired"])("presents %s without a new action", state => {
    const html = render({ ...active, state });
    expect(html.toLowerCase()).toContain(state);
    expect(html).not.toContain("<button");
  });

  it("gives focus a status target and describes unanswered turns historically after Stop", () => {
    const html = render({ ...active, state: "stopped" });
    expect(html).toMatch(/role="status"[^>]*tabindex="-1"/i);
    expect(html).toContain("One turn started without a recorded answer.");
    expect(html).not.toContain("may still finish");
  });

  it("a device clock alone cannot disable Stop", () => {
    vi.setSystemTime(active.expires);
    expect(render(active)).toContain("Stop Council");
    expect(render(active)).toContain("deadline");
  });

  it("keeps status errors local and does not display raw errors", () => {
    const html = render(new Error("private details"));
    expect(html).toContain("unavailable");
    expect(html).not.toMatch(/private details|<button/);
  });

  it("binds a double tap to one request and waits for confirmation", async () => {
    const lock = { current: false };
    const stop = vi.fn(async () => true);
    const set = vi.fn();
    const args = { projectId, requestId: active.requestId };
    const pending = requestStop(lock, args, stop, set);
    expect(set).toHaveBeenLastCalledWith("pending");
    await requestStop(lock, args, stop, set);
    await pending;
    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledWith(args);
    expect(set).toHaveBeenLastCalledWith("stopped");
  });

  it("a stale stop or lost reply never claims success and permits retry", async () => {
    const lock = { current: false };
    const stop = vi.fn().mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("private"));
    const set = vi.fn();
    const args = { projectId, requestId: active.requestId };
    await requestStop(lock, args, stop, set);
    await requestStop(lock, args, stop, set);
    expect(stop).toHaveBeenCalledTimes(2);
    expect(set.mock.calls.flat()).toEqual(["pending", "failed", "pending", "failed"]);
  });
});
