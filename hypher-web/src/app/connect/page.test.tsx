import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import ConnectPage from "./page";

vi.mock("@/lib/serverAuth", () => {
  class ServerAuthError extends Error {
    constructor(message: string, public readonly status: number) {
      super(message);
    }
  }
  return {
    ServerAuthError,
    requireBetaAccess: async () => {
      throw new ServerAuthError("beta_access_required", 403);
    },
  };
});

it("sends a person without beta access to the request form, and to the app only for an invite code", async () => {
  const html = renderToStaticMarkup(await ConnectPage({ searchParams: Promise.resolve({ code: "KQ7-M2P" }) }));
  expect(html).toContain('<a href="/beta/request">Request access</a>');
  expect(html).toContain('<a href="/app">enter your invite code</a>');
});
