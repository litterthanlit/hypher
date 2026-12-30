"use node";

import bcrypt from "bcryptjs";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalAction } from "./_generated/server";

/** Which stored bcrypt hash this key's remainder matches. In Node because a query may compute for one second only. */
export const match = internalAction({
  args: {
    remainder: v.string(),
    candidates: v.array(v.object({ keyId: v.id("apiKeys"), remainderBcrypt: v.string() })),
  },
  handler: async (_ctx, { remainder, candidates }): Promise<Id<"apiKeys"> | null> => {
    for (const row of candidates) {
      if (await bcrypt.compare(remainder, row.remainderBcrypt)) return row.keyId;
    }
    return null;
  },
});
