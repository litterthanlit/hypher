import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hasOAuthServerSecret } from "./oauthServerSecret";

describe("hasOAuthServerSecret", () => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env.HYPHER_OAUTH_CONSENT_SECRET;
    process.env.HYPHER_OAUTH_CONSENT_SECRET = "server-secret";
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.HYPHER_OAUTH_CONSENT_SECRET;
    else process.env.HYPHER_OAUTH_CONSENT_SECRET = saved;
  });

  it("accepts the deployment's own secret", () => {
    expect(hasOAuthServerSecret("server-secret")).toBe(true);
  });

  it("refuses a wrong, empty, missing, or non-string secret", () => {
    for (const value of ["guess", "", undefined, null, 7, { secret: "server-secret" }]) {
      expect(hasOAuthServerSecret(value)).toBe(false);
    }
  });

  it("refuses every caller when the deployment has no secret, including an empty one", () => {
    delete process.env.HYPHER_OAUTH_CONSENT_SECRET;
    expect(hasOAuthServerSecret("")).toBe(false);
    expect(hasOAuthServerSecret("server-secret")).toBe(false);
  });
});
