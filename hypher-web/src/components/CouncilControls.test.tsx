import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useConvexAuth, useQueries } from "convex/react";
import { getFunctionName } from "convex/server";
import type { Id } from "../../convex/_generated/dataModel";
import { CouncilControls, requestStop } from "./CouncilControls";

vi.mock("convex/react", () => ({
  useConvexAuth: vi.fn(),
  useQueries: vi.fn(),
  useMutation: vi.fn(),
}));

const projectId = "project-a" as Id<"objects">;
const active = { requestId: "hidden-request", state: "active", started: 4, answered: 3, expires: 900_000 };

function render(status: unknown) {
  vi.mocked(useQueries).mockReturnValue({ status });
  return renderToStaticMarkup(<CouncilControls projectId={projectId} />);
}

describe("Council in Project Pulse", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(100);
    vi.mocked(useConvexAuth).mockReturnValue({ isAuthenticated: true, isLoading: false, isRefreshing: false });
  });
  afterEach(() => { vi.useRealTimers(); });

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
