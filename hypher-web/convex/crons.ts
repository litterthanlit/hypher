import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

// typegen pending convex dev
const _internal = internal as any;

const crons = cronJobs();

crons.daily(
  "prune expired cli device grants",
  { hourUTC: 4, minuteUTC: 0 },
  _internal.cliDevice.pruneExpiredGrants,
  {}
);

crons.daily(
  "prune expired oauth consents, codes, and tokens",
  { hourUTC: 4, minuteUTC: 15 },
  _internal.oauth.pruneExpiredOAuth,
  {}
);

export default crons;
