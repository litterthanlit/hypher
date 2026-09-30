import { describe, expect, it } from "vitest";
import { approvedSummary, connectProblem, rerunCommand } from "./connectRecovery";

describe("/connect recovery", () => {
  it("lets a mistyped code be typed again", () => {
    expect(connectProblem({ found: false })).toEqual({
      kind: "invalid",
      message: "That code is not valid. Check it against your terminal and type it again.",
    });
  });

  it("names the command to run again for an expired or cancelled code, by what asked for it", () => {
    const expired = connectProblem({ found: true, purpose: "connect", status: "pending", expired: true });
    expect(expired).toMatchObject({ kind: "expired", message: "That code expired. Codes last 10 minutes." });
    expect(expired && "rerun" in expired ? expired.rerun : "").toMatch(/^Run hypher init again .*npx @litterthanlit\/hypher-cli init/);
    const cancelled = connectProblem({ found: true, purpose: "link", status: "denied", expired: false });
    expect(cancelled).toMatchObject({ kind: "cancelled", rerun: "Run hypher link again in that repository for a new code." });
  });

  it("an approved code is already used, not expired, and points at the approved computers", () => {
    for (const status of ["approved", "consumed"] as const) {
      const problem = connectProblem({ found: true, purpose: "connect", status, expired: true });
      expect(problem?.kind).toBe("used");
      expect(problem && "rerun" in problem ? problem.rerun : "").toMatch(/^If it stopped without connecting, run hypher init/);
    }
  });

  it("asks for the other account instead of a dead end", () => {
    const problem = connectProblem({ found: true, purpose: "link", status: "pending", expired: false, otherAccount: true });
    expect(problem).toMatchObject({ kind: "other-account" });
    expect(problem?.message).toMatch(/Sign in with that account/);
  });

  it("a pending code in time has no problem", () => {
    expect(connectProblem({ found: true, purpose: "connect", status: "pending", expired: false, otherAccount: false })).toBeNull();
  });

  it("rerun names only commands that exist", () => {
    expect(rerunCommand("link")).toMatch(/^run hypher link/);
    expect(rerunCommand("connect")).toMatch(/^run hypher init/);
    expect(rerunCommand(undefined)).toMatch(/^run hypher init/);
  });

  it("after Approve, says what was authorized and that hooks are not checked yet", () => {
    const connect = approvedSummary({
      purpose: "connect",
      machineName: "studio-mbp",
      repository: "acme/shop",
      projectName: "Shop",
      keyName: "Hypher CLI · studio-mbp",
    });
    expect(connect.authorized).toEqual([
      { label: "Computer", value: "studio-mbp" },
      { label: "API key", value: "Hypher CLI · studio-mbp" },
      { label: "Repository", value: "acme/shop → project “Shop”" },
    ]);
    expect(connect.next.join(" ")).toMatch(/\/hooks in Codex/);
    expect(connect.next.join(" ")).toMatch(/does not check that the hooks run; hypher doctor/);
    expect(connect.next.join(" ").toLowerCase()).not.toMatch(/proven|recorded|works/);

    const link = approvedSummary({ purpose: "link", machineName: "studio-mbp", repository: "acme/api", projectName: null, keyName: "x" });
    expect(link.authorized).toEqual([
      { label: "Computer", value: "studio-mbp" },
      { label: "Repository", value: "acme/api" },
    ]);
    expect(link.next).toEqual(["Your terminal finishes linking on its own. Nothing else is installed."]);
  });
});
