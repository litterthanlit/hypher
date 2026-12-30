import { internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import type { ValidateResult } from "../apiKeys";

/**
 * Second look at a key that `apiKeys.validate` did not know. Keys made before `keyHash` hold only a
 * bcrypt hash, which takes too long to check in a query. A Node action checks it once and stores the
 * SHA-256, so the key's owner has nothing to do and the next request is a plain lookup.
 */
export async function validateAfterRehash(
  ctx: Pick<ActionCtx, "runQuery" | "runMutation" | "runAction">,
  key: string
): Promise<ValidateResult | null> {
  const found = await ctx.runQuery(internal.apiKeys.bcryptCandidates, { key });
  if (found) {
    const keyId = await ctx.runAction(internal.apiKeyBcrypt.match, found);
    if (!keyId) return null;
    await ctx.runMutation(internal.apiKeys.storeKeyHash, { keyId, key });
  }
  // With no candidates the key is wrong, or another request rehashed it since the caller's first check.
  return await ctx.runQuery(internal.apiKeys.validate, { key });
}
