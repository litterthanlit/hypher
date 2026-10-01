"use client";

import { useMemo } from "react";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { HYPHER_CLI_PUBLISHED, serverSetupStatusRows, type SetupStatusRow } from "./agentCliSetup";

/**
 * Where setup stands, for Settings → Integrations and the Overview. Both
 * queries read their whole table on the server, so pass `enabled` only while
 * the rows are on screen. `undefined` until everything has loaded.
 */
export function useSetupStatusRows(
  projects: { githubRepo?: string | null }[] | undefined,
  enabled: boolean
): SetupStatusRow[] | undefined {
  const oauthConnections = useQuery(api.oauth.listConnections, enabled ? {} : "skip");
  const apiKeys = useQuery(api.apiKeys.list, enabled ? {} : "skip");
  return useMemo(() => {
    if (!enabled || oauthConnections === undefined || apiKeys === undefined || projects === undefined) return undefined;
    return serverSetupStatusRows({
      published: HYPHER_CLI_PUBLISHED,
      oauthConnections,
      apiKeys,
      projects,
      now: Date.now(),
    });
  }, [enabled, oauthConnections, apiKeys, projects]);
}
