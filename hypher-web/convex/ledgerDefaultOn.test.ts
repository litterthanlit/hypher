/**
 * A new project's first save starts it on the decision ledger when the deployment says new projects do
 * (HYPHER_NEW_PROJECT_LEDGER_MODE=on). Through the real handlers on the in-memory Convex.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proposal, world } from "../shared/ledgerWorld";

let saved: string | undefined;
beforeEach(() => {
  saved = process.env.HYPHER_NEW_PROJECT_LEDGER_MODE;
  delete process.env.HYPHER_NEW_PROJECT_LEDGER_MODE;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  if (saved === undefined) delete process.env.HYPHER_NEW_PROJECT_LEDGER_MODE;
  else process.env.HYPHER_NEW_PROJECT_LEDGER_MODE = saved;
  vi.restoreAllMocks();
});

describe("a project set to on before its first save (what the default relies on)", () => {
  it("takes its first save through the ledger and serves it back with a ledger note", async () => {
    const w = await world();
    expect(await w.setMode("on")).toMatchObject({ ok: true, mode: "on" });
    const first = await w.save(proposal({ constraints: ["No new payment provider"] }), { source: "codex", base: 0, key: "k-1" });
    expect(first).toMatchObject({ ok: true, revision: 1 });
    const resumed = await w.resume({ destination: "claude-code" });
    expect(resumed).toMatchObject({ ok: true, revision: 1 });
    expect(typeof resumed.ledgerNote).toBe("string");
    expect(resumed.ledgerNote).toContain("No new payment provider");
    expect((await w.status()).mode).toBe("on");
  });
});

describe("new projects start on the ledger when the deployment says so", () => {
  const first = () => proposal({ constraints: ["No new payment provider"] });

  it("does nothing while the setting is unset: the first save is stored as it always was", async () => {
    const w = await world();
    expect(await w.save(first(), { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true, revision: 1 });
    expect(w.ledgerRow()).toBeUndefined();
    expect((await w.status()).mode).toBe("off");
  });

  it("does nothing for any value other than on", async () => {
    for (const value of ["off", "shadow", "ON", "true", "1", ""]) {
      process.env.HYPHER_NEW_PROJECT_LEDGER_MODE = value;
      const w = await world();
      expect(await w.save(first(), { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true, revision: 1 });
      expect(w.ledgerRow(), `value ${JSON.stringify(value)}`).toBeUndefined();
    }
  });

  it("starts a project with no saved handoff on the ledger at its first save", async () => {
    process.env.HYPHER_NEW_PROJECT_LEDGER_MODE = "on";
    const w = await world();
    expect(await w.save(first(), { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true, revision: 1 });
    expect((await w.status()).mode).toBe("on");
    const resumed = await w.resume({ destination: "claude-code" });
    expect(resumed).toMatchObject({ ok: true, revision: 1 });
    expect(resumed.ledgerNote).toContain("No new payment provider");
  });

  it("names the decisions a save added, so the person can be asked for a yes from the very first one", async () => {
    process.env.HYPHER_NEW_PROJECT_LEDGER_MODE = "on";
    const w = await world();
    const args = [first(), { source: "codex", base: 0, key: "k-1" }] as const;
    expect(await w.save(...args)).toMatchObject({ ok: true, awaitingApproval: ["d-1"] });
    expect(await w.save(...args), "a retry asks again: the first answer may have been lost").toMatchObject({ code: "already-saved", awaitingApproval: ["d-1"] });

    const kept = first().decisions[0];
    const second = await w.save(proposal({ decisions: [kept, { decision: "Email the receipt", reason: "People ask for it" }] }), { source: "codex", base: 1, key: "k-2" });
    expect(second, "only the new one is asked about").toMatchObject({ ok: true, awaitingApproval: ["d-2"] });
    const third = await w.save(proposal({ decisions: [kept, { decision: "Email the receipt", reason: "People ask for it" }], nextAction: "Ship it" }), { source: "codex", base: 2, key: "k-3" });
    expect(third).toMatchObject({ ok: true });
    expect(third).not.toHaveProperty("awaitingApproval");
  });

  it("asks nothing in a project whose ledger is off, where the link would have nothing to open", async () => {
    const w = await world();
    expect(await w.save(first(), { source: "codex", base: 0, key: "k-1" })).not.toHaveProperty("awaitingApproval");
  });

  it.each(["shadow", "off"] as const)("asks nothing on a retry once the ledger is filled but set to %s", async (mode) => {
    const w = await world();
    await w.setMode("shadow");
    const args = [first(), { source: "codex", base: 0, key: "k-1" }] as const;
    await w.save(...args);
    await w.drain();
    expect(w.fake.rows("ledgerItems").some((row) => row.kind === "decision"), "the follow-up filled the ledger").toBe(true);
    if (mode === "off") await w.setMode("off");
    const retry = await w.save(...args);
    expect(retry).toMatchObject({ ok: true, code: "already-saved" });
    expect(retry).not.toHaveProperty("awaitingApproval");
  });

  it("keeps a constraint that a later save leaves out, which is what the ledger is for", async () => {
    process.env.HYPHER_NEW_PROJECT_LEDGER_MODE = "on";
    const w = await world();
    await w.save(first(), { source: "codex", base: 0, key: "k-1" });
    const second = await w.save(proposal({ constraints: [], nextAction: "Ship it" }), { source: "codex", base: 1, key: "k-2" });
    expect(second).toMatchObject({ ok: true, revision: 2 });
    const resumed = await w.resume({ destination: "claude-code" });
    expect(resumed.ledgerNote).toContain("No new payment provider");
  });

  it("leaves a project that already has a saved handoff exactly as it was", async () => {
    const w = await world();
    await w.save(first(), { source: "codex", base: 0, key: "k-1" });
    process.env.HYPHER_NEW_PROJECT_LEDGER_MODE = "on";
    expect(await w.save(proposal({ nextAction: "Ship it" }), { source: "codex", base: 1, key: "k-2" })).toMatchObject({ ok: true, revision: 2 });
    expect(w.ledgerRow()).toBeUndefined();
    expect((await w.status()).mode).toBe("off");
  });

  it("leaves a project the owner set to off or shadow as the owner set it", async () => {
    process.env.HYPHER_NEW_PROJECT_LEDGER_MODE = "on";
    for (const mode of ["off", "shadow"] as const) {
      const w = await world();
      await w.setMode(mode);
      expect(await w.save(first(), { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true, revision: 1 });
      expect((await w.status()).mode).toBe(mode);
    }
  });

  it("a retry of the first save returns the same revision and creates no second row", async () => {
    process.env.HYPHER_NEW_PROJECT_LEDGER_MODE = "on";
    const w = await world();
    const args = [first(), { source: "codex", base: 0, key: "k-1" }] as const;
    expect(await w.save(...args)).toMatchObject({ ok: true, revision: 1 });
    expect(await w.save(...args)).toMatchObject({ ok: true, revision: 1 });
    expect(w.fake.rows("projectLedger").length).toBe(1);
  });
});
