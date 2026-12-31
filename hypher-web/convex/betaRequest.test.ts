import { convexTest } from "convex-test";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import { ratelimitConvex } from "./lib/rateLimit";
import schema from "./schema";

vi.mock("./lib/rateLimit", () => ({ ratelimitConvex: vi.fn() }));

const form = {
  name: "Ada", email: " Ada@Example.com ", role: "Engineer", work: "A checkout", pain: "Lost context",
  howFound: "A friend", website: "",
};

beforeEach(() => {
  vi.mocked(ratelimitConvex).mockReset().mockResolvedValue(true);
});

function setup() {
  return convexTest(schema, {
    "./_generated/api.js": () => import("./_generated/api"),
    "./beta.ts": () => import("./beta"),
  });
}

const saved = (t: ReturnType<typeof setup>) => t.run(({ db }) => db.query("betaRequests").collect());

// Convex refuses fetch in a mutation, so the limiter needs an action. `t.action` throws on anything else.
it("saves a signed-out request once, and says so when the same email asks again", async () => {
  const t = setup();
  const first = await t.action(api.beta.submitRequest, form);
  expect(first).toMatchObject({ ok: true, duplicate: false, status: "pending" });
  expect(await t.action(api.beta.submitRequest, { ...form, email: "ada@example.com" })).toMatchObject({ ok: true, duplicate: true });
  expect(await saved(t)).toMatchObject([{ email: "Ada@Example.com", emailNorm: "ada@example.com", status: "pending" }]);
});

it("saves nothing when the limiter, the validation or the bot field says no", async () => {
  const t = setup();
  vi.mocked(ratelimitConvex).mockResolvedValueOnce(false);
  expect(await t.action(api.beta.submitRequest, form)).toEqual({ ok: false, error: "rate-limited" });
  expect(await t.action(api.beta.submitRequest, { ...form, email: "nope" })).toEqual({ ok: false, error: "email-invalid" });
  expect(await t.action(api.beta.submitRequest, { ...form, website: "x" })).toEqual({ ok: false, error: "bot-field" });
  expect(await saved(t)).toEqual([]);
});
