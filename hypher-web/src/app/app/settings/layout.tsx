import Link from "next/link";
import { redirect } from "next/navigation";
import { requireBetaAccess, ServerAuthError } from "@/lib/serverAuth";
import { isBetaAdmin } from "@/lib/beta";
import { HypherMark } from "@/components/HypherMark";
import { ArrowLeftIcon } from "@/components/Icons";
import { SettingsRailNav } from "./SettingsRailNav";

export default async function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let showBetaAdmin = false;
  try {
    const session = await requireBetaAccess();
    showBetaAdmin = isBetaAdmin(session.userId, process.env.BETA_ADMIN_USER_IDS);
  } catch (error) {
    if (error instanceof ServerAuthError && error.status === 401) {
      redirect("/sign-in?redirect_url=/app/settings");
    }
    redirect("/app");
  }

  return (
    <div className="settings-shell">
      <aside className="settings-rail" aria-label="Settings navigation">
        <div className="settings-rail__top">
          <Link href="/app" className="settings-rail__brand">
            <HypherMark className="hypher-signal-mark--sidebar" />
            <span>hypher</span>
          </Link>
          <Link href="/app" className="settings-rail__back">
            <ArrowLeftIcon />
            Back to app
          </Link>
        </div>
        <div className="settings-rail__section">
          <p className="settings-rail__label">Settings</p>
          <SettingsRailNav showBetaAdmin={showBetaAdmin} />
        </div>
      </aside>
      <div className="settings-shell__main">{children}</div>
    </div>
  );
}
