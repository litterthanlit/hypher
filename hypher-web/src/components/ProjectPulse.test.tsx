import { renderToStaticMarkup } from "react-dom/server";
import { Children, isValidElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { StructuredNoteView } from "@/lib/projectPulse";
import {
  ColdStartBriefForm,
  LedgerBriefView,
  PulseWritebackStatus,
  StructuredNote,
  type PulseLedgerData,
} from "./ProjectPulse";

const note: StructuredNoteView = {
  revision: 3,
  savedBy: "claude-code",
  savedAt: Date.now() - 5 * 60_000,
  goal: "Ship guest checkout",
  constraints: ["Do not widen OAuth"],
  decisions: [
    { decision: "Guest checkout only", reason: "Accounts slow v1", approved: true, supersedes: "Accounts in v1" },
    { decision: "Round totals at the end", reason: "Matches Stripe", approved: false },
  ],
  completed: ["Cart form"],
  unverified: ["npm test -- cart passes"],
  blockers: [],
  nextAction: "Fix rounding in totals.ts",
  sources: [{ label: "session notes", kind: "agent_report" }],
  repo: { repository: "acme/shop", branch: "guest-checkout", commit: "0123456", dirty: true, fingerprinted: true },
  previousRevision: 2,
  changes: ["Superseded decision: Accounts in v1 → Guest checkout only"],
  newerContext: [],
};

describe("StructuredNote", () => {
  it("renders the handoff shape, constraints first and next action last", () => {
    const html = renderToStaticMarkup(<StructuredNote note={note} />);
    const order = ["Goal", "Constraints", "Decisions", "Done · reported", "Unverified", "Changed since revision 2", "Next action"]
      .map((label) => html.indexOf(`<dt>${label}</dt>`));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).not.toContain("<dt>Blockers</dt>");
    expect(html).toContain("Revision 3");
    expect(html).toContain("saved by claude-code");
  });

  it("labels decision status in words, not color alone", () => {
    const html = renderToStaticMarkup(<StructuredNote note={note} />);
    expect(html).toContain(">Approved</span>");
    expect(html).toContain(">Agent report</span>");
    expect(html).toContain("Replaces: Accounts in v1");
  });

  it("shows tree identity and never claims code moved", () => {
    const html = renderToStaticMarkup(<StructuredNote note={note} />);
    expect(html).toContain("acme/shop");
    expect(html).toContain("guest-checkout");
    expect(html).toContain("uncommitted edits, fingerprinted");
    expect(html).toContain("Memory does not carry code or uncommitted files.");
    expect(html).not.toContain("May be stale");
    const stale = renderToStaticMarkup(<StructuredNote note={{
      ...note,
      newerContext: [
        { kind: "decision", text: "Totals must round once" },
        { kind: "writeback", text: "Stopped mid fix" },
      ],
    }} />);
    expect(stale).toContain("May be stale.");
    expect(stale).toContain("Pinned decision</span> Totals must round once");
    expect(stale).toContain("Writeback</span> Stopped mid fix");
  });
});

describe("ProjectPulse WS-3.3 upgrades", () => {
  it("explains closing before the owner confirms and offers new work beside the remaining decisions", () => {
    const onCloseBranch = vi.fn();
    const props = {
      selectedBranch: null, onSelectBranch: vi.fn(), onCloseBranch, busyId: null,
      onApprove: vi.fn(), onRetire: vi.fn(), onResolveDispute: vi.fn(),
      newWork: { busy: false, onSubmit: vi.fn(async () => true) },
    };
    const ledger: PulseLedgerData = {
      mode: "on", revision: 3, disputes: [], latestDelivery: null, latestCheckpoint: null,
      items: [{
        id: "d-1", kind: "decision", text: "Keep guest checkout", reason: "Faster", status: "approved",
        origin: "human", sourceRefs: [], supersedes: null, supersededBy: [], retiredReason: null,
        approvedVia: null, disputedWith: [], branch: "main", revision: 2,
      }],
      workstreams: [{
        branch: "main", goal: "Complete checkout", nextActions: [], tasks: [], blockers: [], evidence: [],
        repo: { repository: "acme/app", branch: "main", commit: "abc123", dirty: false },
        lastRevision: 3, lastSealAt: null,
      }],
    };
    const before = LedgerBriefView({ ...props, ledger });
    const after = renderToStaticMarkup(<LedgerBriefView {...props} ledger={{ ...ledger, workstreams: [] }} />);
    expect(after).toContain("Keep guest checkout");
    expect.soft(after).toContain("No active branch");
    expect.soft(after).toContain("Start new work");
    expect.soft(after).toContain("Next action");
    expect(after).not.toContain("No brief yet");
    expect(renderToStaticMarkup(before)).not.toContain("Start new work");
    const clickClose = (node: ReactNode) => Children.forEach(node, child => {
      if (!isValidElement<{ children: ReactNode; onClick: () => void }>(child)) return;
      if (child.type === "button" && child.props.children === "Close branch") child.props.onClick();
      else clickClose(child.props.children);
    });
    const confirm = vi.fn(() => false);
    vi.stubGlobal("window", { confirm });
    try {
      clickClose(before);
      expect.soft(confirm).toHaveBeenCalledWith(expect.stringMatching(/main[\s\S]*goal.*decisions.*history.*Git/i));
      expect.soft(onCloseBranch).not.toHaveBeenCalled();
      confirm.mockReturnValue(true);
      clickClose(before);
      expect(onCloseBranch).toHaveBeenCalledExactlyOnceWith("main");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps Pulse strictly to three panels and makes Copy brief read-only", () => {
    const source = readFileSync(new URL("./ProjectPulse.tsx", import.meta.url), "utf8");
    const panelMatches = source.match(/<section className="project-pulse-panel/g) ?? [];
    expect(panelMatches).toHaveLength(3);
    expect(source).not.toContain("handoffs.create");
    expect(source).not.toContain("latestPacket");
  });

  it("renders LedgerBriefView with branch tabs, disputes, Approve/Promote/Retire controls, and hook evidence", () => {
    const ledger: PulseLedgerData = {
      mode: "on",
      revision: 5,
      items: [
        {
          id: "c-1",
          kind: "constraint",
          text: "Keep Pulse to three panels",
          reason: null,
          status: "active",
          origin: "agent",
          sourceRefs: [],
          supersedes: null,
          supersededBy: [],
          retiredReason: null,
          approvedVia: null,
          disputedWith: [],
          branch: "main",
          revision: 1,
        },
        {
          id: "d-1",
          kind: "decision",
          text: "Use Postgres for queue",
          reason: "Fewer moving parts",
          status: "reported",
          origin: "agent",
          sourceRefs: [],
          supersedes: null,
          supersededBy: [],
          retiredReason: null,
          approvedVia: null,
          disputedWith: [],
          branch: "main",
          revision: 2,
        },
      ],
      workstreams: [
        {
          branch: "main",
          goal: "Ship queue",
          nextActions: [{ text: "Run worker tests" }],
          tasks: [{ id: "t-1", text: "Add retry loop", status: "open" }],
          blockers: [],
          evidence: [
            { command: "npm test", exitCode: 0, tree: "t1", capturedBy: "hook", capturedAt: Date.now() - 30_000 },
          ],
          repo: { repository: "acme/app", branch: "main", commit: "abcdef1234", dirty: false },
          lastRevision: 5,
          lastSealAt: Date.now() - 60_000,
        },
        {
          branch: "feat/auth",
          goal: "Tighten PKCE",
          nextActions: [{ text: "Verify refresh" }],
          tasks: [],
          blockers: [],
          evidence: [],
          repo: null,
          lastRevision: 4,
          lastSealAt: null,
        },
      ],
      disputes: [
        {
          id: "x:d-1",
          subject: "d-1",
          cause: "precedence",
          claims: [{ kind: "supersede", origin: "agent", reason: "Try Redis", itemId: "d-2", text: "Use Redis", by: "codex" }],
        },
      ],
      latestDelivery: null,
      latestCheckpoint: null,
    };

    const html = renderToStaticMarkup(
      <LedgerBriefView
        ledger={ledger}
        selectedBranch={null}
        onSelectBranch={vi.fn()}
        busyId={null}
        onApprove={vi.fn()}
        onRetire={vi.fn()}
        onResolveDispute={vi.fn()}
      />
    );
    expect(html).toContain("Ledger revision 5");
    expect(html).toContain("feat/auth");
    expect(html).toContain("1 open dispute");
    expect(html).toContain("Approve d-2");
    expect(html).toContain("Reject proposal");
    expect(html).toContain("Promote");
    expect(html).toContain("Approve");
    expect(html).toContain("Retire");
    expect(html).toContain("npm test");
    expect(html).toContain("exit 0");
    expect(html).toContain(">hook</span>");
  });

  it("renders ColdStartBriefForm and PulseWritebackStatus for verdict and unsealed crash checkpoint", () => {
    const coldHtml = renderToStaticMarkup(<ColdStartBriefForm busy={false} onSubmit={vi.fn(async () => true)} />);
    expect(coldHtml).toContain("Seed brief");
    expect(coldHtml).toContain("Key constraint");
    expect(coldHtml).toContain("First decision");

    const now = Date.now();
    const statusHtml = renderToStaticMarkup(
      <PulseWritebackStatus
        latestDelivery={{
          revision: 4,
          destination: "claude-code",
          result: "acknowledged",
          verdict: "edited-since",
          createdAt: now - 120_000,
          acknowledgedAt: now - 110_000,
        }}
        latestCheckpoint={{
          branch: "main",
          commit: "abc1234",
          dirty: true,
          changedFilesCount: 2,
          evidence: [{ command: "npm test", exitCode: 1, tree: "t2", capturedBy: "hook", capturedAt: now - 10_000 }],
          capturedAt: now - 3 * 3_600_000,
          receivedAt: now - 5_000,
          event: "PostToolUseFailure",
          source: "claude-code",
        }}
        latestHandoffAt={now - 60_000}
      />
    );
    expect(statusHtml).toContain("Last resume: r4 (claude-code)");
    expect(statusHtml).toContain("edited-since");
    expect(statusHtml).toContain("Unsealed checkpoint");
    expect(statusHtml).toContain("2 files");
    expect(statusHtml).toContain("1 check");
    expect(statusHtml, "dated by when the files were left, not by a later session that only looked").toContain("3h ago");
  });

  it("renders Retire on approved decisions and Reject proposal on non-item retire/amend disputes", () => {
    const ledger: PulseLedgerData = {
      mode: "on",
      revision: 3,
      items: [
        {
          id: "d-1",
          kind: "decision",
          text: "Keep three panels",
          reason: "Focus",
          status: "approved",
          origin: "human",
          sourceRefs: ["cap-1"],
          supersedes: null,
          supersededBy: [],
          retiredReason: null,
          approvedVia: "cap-1",
          disputedWith: [],
          branch: "main",
          revision: 1,
        },
      ],
      workstreams: [],
      disputes: [
        {
          id: "x:d-1",
          subject: "d-1",
          cause: "precedence",
          claims: [{ kind: "retire", origin: "agent", reason: "Add a fourth panel", itemId: null, text: null, by: "codex" }],
        },
      ],
      latestDelivery: null,
      latestCheckpoint: null,
    };

    const html = renderToStaticMarkup(
      <LedgerBriefView
        ledger={ledger}
        selectedBranch={null}
        onSelectBranch={vi.fn()}
        busyId={null}
        onApprove={vi.fn()}
        onRetire={vi.fn()}
        onResolveDispute={vi.fn()}
      />
    );
    expect(html).toContain("Reject proposal");
    expect(html).toContain("Retire d-1");
    expect(html).toContain(">Retire</button>");
  });
});

it("shows no Git baseline for web-only notes and workstreams", () => {
  const repo = { branch: "unobserved", commit: "unobserved", dirty: false, repository: "acme/shop" };
  const ledger: PulseLedgerData = {
    mode: "on", revision: 1, items: [], disputes: [], latestDelivery: null, latestCheckpoint: null,
    workstreams: [{
      branch: repo.branch, repo, goal: "Ship", nextActions: [], tasks: [], blockers: [], evidence: [],
      lastRevision: 1, lastSealAt: null,
    }],
  };
  const html = renderToStaticMarkup(
    <LedgerBriefView ledger={ledger} selectedBranch={null} onSelectBranch={vi.fn()} busyId={null}
      onApprove={vi.fn()} onRetire={vi.fn()} onResolveDispute={vi.fn()} />
  );
  const structured = renderToStaticMarkup(<StructuredNote note={{ ...note, repo: { ...repo, fingerprinted: false } }} />);
  for (const view of [html, structured]) {
    expect(view).toContain("No Git baseline yet");
    expect(view).not.toContain("clean tree");
    expect(view).not.toContain("unobser");
  }
});
