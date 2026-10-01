import Link from "next/link";
import type { SetupStatusRow } from "@/lib/agentCliSetup";

const STATE_WORDS: Record<SetupStatusRow["state"], string> = {
  on: "yes",
  unverified: "unverified",
  off: "no",
};

/**
 * Where setup stands, one row per state the builder has to tell apart. The
 * word carries the state; the dot only repeats it. `rows` undefined means the
 * server has not answered yet. The overview variant is the compact one on the
 * app's landing page: values only, with a way into Settings → Integrations.
 */
export function SetupStatusSummary({
  rows,
  variant = "full",
}: {
  rows: SetupStatusRow[] | undefined;
  variant?: "full" | "overview";
}) {
  const overview = variant === "overview";
  const Heading = overview ? "h3" : "h4";
  return (
    <section
      className={overview ? "overview-section" : "integrations-section"}
      aria-labelledby={overview ? "overview-setup-heading" : "setup-status-heading"}
    >
      <Heading id={overview ? "overview-setup-heading" : "setup-status-heading"} className="integrations-section-title">
        {overview ? "Setup" : "Where you stand"}
      </Heading>
      {rows === undefined ? (
        <p className="api-keys-desc" role="status">Checking…</p>
      ) : (
        <>
          <dl className="setup-status">
            {rows.map((row) => (
              <div key={row.id} className="setup-status-row" data-state={row.state}>
                <dt>
                  {row.label}
                  <span className="sr-only">: {STATE_WORDS[row.state]}</span>
                </dt>
                <dd>
                  <span className="setup-status-value">{row.value}</span>
                  {overview ? null : <span className="setup-status-detail">{row.detail}</span>}
                </dd>
              </div>
            ))}
          </dl>
          <p className="api-keys-desc setup-status-note">
            Set up is not the same as handed off. None of these rows says a handoff reached the next agent; a
            project&apos;s Pulse shows what each agent saved.
          </p>
        </>
      )}
      {overview ? (
        <p className="api-keys-desc overview-link">
          <Link href="/app/settings/integrations" className="integrations-docs-link">
            Open Integrations
          </Link>
        </p>
      ) : null}
    </section>
  );
}
