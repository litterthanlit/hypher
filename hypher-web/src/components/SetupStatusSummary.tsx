import type { SetupStatusRow } from "@/lib/agentCliSetup";

const STATE_WORDS: Record<SetupStatusRow["state"], string> = {
  on: "yes",
  unverified: "unverified",
  off: "no",
};

/**
 * Where setup stands, one row per state the builder has to tell apart. The
 * word carries the state; the dot only repeats it. `rows` undefined means the
 * server has not answered yet.
 */
export function SetupStatusSummary({ rows }: { rows: SetupStatusRow[] | undefined }) {
  return (
    <section className="integrations-section" aria-labelledby="setup-status-heading">
      <h4 id="setup-status-heading" className="integrations-section-title">
        Where you stand
      </h4>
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
                  <span className="setup-status-detail">{row.detail}</span>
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
    </section>
  );
}
