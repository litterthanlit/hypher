import Link from "next/link";
import { SETTINGS_API_KEYS_SUMMARY, SETTINGS_INTEGRATIONS_SUMMARY } from "@/lib/agentCliSetup";

/** The two ways into Settings, in the order a builder needs them. Shared by the Settings hub and the Overview. */
export function SettingsHubLinks() {
  return (
    <div className="settings-hub-list">
      <Link href="/app/settings/integrations" className="settings-hub-row">
        <span>
          <strong>Integrations</strong>
          <small>{SETTINGS_INTEGRATIONS_SUMMARY}</small>
        </span>
      </Link>
      <Link href="/app/settings/api-keys" className="settings-hub-row">
        <span>
          <strong>API keys</strong>
          <small>{SETTINGS_API_KEYS_SUMMARY}</small>
        </span>
      </Link>
    </div>
  );
}
