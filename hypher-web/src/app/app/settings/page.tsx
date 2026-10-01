import Link from "next/link";
import { SettingsHubLinks } from "@/components/SettingsHubLinks";

export default function SettingsPage() {
  return (
    <div className="settings-api-keys-page">
      <div className="modal api-keys-panel api-keys-panel--page settings-hub">
        <div className="project-settings-header">
          <h3>Settings</h3>
          <Link href="/app" className="api-keys-back-link">
            Back to app
          </Link>
        </div>
        <SettingsHubLinks />
      </div>
    </div>
  );
}
