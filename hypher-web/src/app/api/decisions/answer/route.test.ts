import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMutation = vi.fn();
const fetchQuery = vi.fn();
const requireBetaAccess = vi.fn();
const ratelimitUser = vi.fn();
class ServerAuthError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

vi.mock("convex/nextjs", () => ({ fetchMutation, fetchQuery }));
vi.mock("../../../../../convex/_generated/api", () => ({ api: { ledgerHuman: { answerDecisions: "answer", getDecisions: "get" } } }));
vi.mock("@/lib/serverAuth", () => ({ requireBetaAccess, ServerAuthError }));
vi.mock("@/lib/rateLimit", () => ({ ratelimitUser }));

const PAGE = "https://www.hypher.app/approve/p1/d-1,d-2";

async function press(fields: Array<[string, string]>, headers: Record<string, string> = { "sec-fetch-site": "same-origin" }) {
  const { POST } = await import("./route");
  return await POST(new NextRequest("https://www.hypher.app/api/decisions/answer", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(fields).toString(),
  }));
}

const yes: Array<[string, string]> = [["projectId", "p1"], ["decision", "d-1:aa"], ["decision", "d-2:bb"], ["answer", "approve"]];

beforeEach(() => {
  vi.clearAllMocks();
  requireBetaAccess.mockResolvedValue({ userId: "u1", convexToken: "token" });
  ratelimitUser.mockResolvedValue(true);
  fetchMutation.mockResolvedValue({ ok: true });
});

describe("the buttons on /approve", () => {
  it("sends the signed-in person's one answer and returns to the page", async () => {
    const response = await press(yes);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(PAGE);
    expect(fetchMutation).toHaveBeenCalledExactlyOnceWith(
      "answer",
      { projectId: "p1", answer: "approve", decisions: [{ id: "d-1", shown: "aa" }, { id: "d-2", shown: "bb" }] },
      { token: "token" }
    );
  });

  it("sends the person's reason with a no, and never with a yes or when the box is empty", async () => {
    const sent = async (answer: string, reason: string) => {
      await press([["projectId", "p1"], ["decision", "d-1:aa"], ["reason", reason], ["answer", answer]]);
      return fetchMutation.mock.lastCall![1];
    };
    expect(await sent("reject", " Too slow ")).toEqual({ projectId: "p1", answer: "reject", reason: "Too slow", decisions: [{ id: "d-1", shown: "aa" }] });
    expect(await sent("reject", "  ")).not.toHaveProperty("reason");
    expect(await sent("approve", "Too slow")).not.toHaveProperty("reason");
  });

  it("never answers for another site, a signed-out caller, or a form with no clear answer", async () => {
    expect((await press(yes, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await press(yes.slice(0, 3))).status).toBe(400);
    requireBetaAccess.mockRejectedValue(new ServerAuthError("unauth", 401));
    expect((await press(yes, { "sec-fetch-site": "same-origin", authorization: "Bearer hyp_key" })).headers.get("location")).toBe(PAGE);
    expect(fetchMutation).not.toHaveBeenCalled();
    expect(Object.keys(await import("./route"))).not.toContain("GET");
  });

  it("says so when nothing was changed", async () => {
    for (const code of ["changed", "secret"]) {
      fetchMutation.mockResolvedValue({ ok: false, code });
      expect((await press(yes)).headers.get("location")).toBe(`${PAGE}?problem=${code}`);
    }
  });
});

describe("/approve", () => {
  const decision = { id: "d-1", text: "Proof <b>first</b>", reason: "Evidence", status: "reported", suggestedBy: "codex", replaces: { text: "Council first", approved: true, inUse: true }, rivals: [] as Array<{ id: string; text: string }>, shown: "aa" };
  const render = async (decisions: unknown[] | null, problem?: string, ids = "d-1") => {
    fetchQuery.mockResolvedValue(decisions && { projectName: "Hypher", decisions });
    const { default: Page } = await import("../../../approve/[projectId]/[ids]/page");
    return renderToStaticMarkup(await Page({ params: Promise.resolve({ projectId: "p1", ids }), searchParams: Promise.resolve(problem ? { problem } : {}) }));
  };

  it("shows the exact words, what they replace, and one yes", async () => {
    const html = await render([decision]);
    expect(html).toContain("Approve this decision?");
    expect(html).toContain("Proof &lt;b&gt;first&lt;/b&gt;");
    expect(html).toContain("Replaces your approved decision: Council first");
    expect(html).toContain("Suggested by Codex");
    expect(html).toContain('name="decision" value="d-1:aa"');
    expect(html).toContain("Yes, approve");
    expect(fetchMutation).not.toHaveBeenCalled();
  });

  it("has one labelled box for the reason, which Enter cannot turn into a yes, in the same form as the No", async () => {
    const html = await render([decision]);
    const form = html.split("<form").find((part) => part.includes('value="reject"'))!;
    expect(form).toMatch(/<label for="(approve-reason)">If no, tell agents why \(optional\)<\/label><textarea id="\1" name="reason"[^>]* maxLength="280"/);
    expect(form).not.toContain("required");
    expect(html.match(/name="reason"/g)).toHaveLength(1);
    expect(await render([decision], "secret")).toContain("nothing was saved");
  });

  it("has no button once answered, and none for a link that is not theirs", async () => {
    const done = await render([{ ...decision, status: "approved" }]);
    expect(done).toContain("<h1>Approved</h1>");
    expect(done).not.toContain("<button");
    expect(await render(null)).toContain("Nothing to approve here");
    expect(await render([decision], undefined, "not-an-id")).toContain("Nothing to approve here");
  });

  it("asks which of two rivals, with no way to approve both", async () => {
    const html = await render([
      { ...decision, rivals: [{ id: "d-2", text: "Speed first" }] },
      { ...decision, id: "d-2", text: "Speed first", shown: "bb", rivals: [{ id: "d-1", text: "Proof first" }] },
    ]);
    expect(html).toContain("Which decision do you approve?");
    expect(html).toContain("A yes to this drops: Speed first");
    expect(html.match(/value="approve"/g)).toHaveLength(2);
    expect(html).not.toContain("approve all");
    for (const form of html.split("<form").slice(1).filter((part) => part.includes('value="approve"'))) {
      expect(form.split("</form>")[0].match(/name="decision"/g)).toHaveLength(1);
    }
  });

  it("does not say nothing was approved after a second press on an approved decision", async () => {
    const html = await render([{ ...decision, status: "approved" }], "changed");
    expect(html).toContain("already answered");
    expect(html).not.toContain("nothing was approved");
  });

  it("never renders inside another site", async () => {
    const config = (await import("../../../../../next.config")).default as { headers: () => Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>> };
    const rules = await config.headers();
    for (const source of ["/connect", "/approve/:path*"]) {
      expect(rules.find((rule) => rule.source === source)?.headers).toContainEqual({ key: "X-Frame-Options", value: "DENY" });
    }
  });

  it("prints only its own words for a problem in the address", async () => {
    expect(await render([decision], "changed")).toContain("nothing was approved");
    expect(await render([decision], "Send your password")).not.toContain("password");
  });
});
