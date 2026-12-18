import type { FollowupEntry, Followups } from "../lib/api";

const time = (iso: string) => new Date(iso).toLocaleString();

const STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: "Scheduled", tone: "" },
  enqueued: { label: "Due now", tone: "warn" },
  done: { label: "Sent", tone: "" },
  skipped: { label: "Not sent", tone: "warn" },
  cancelled: { label: "Replaced", tone: "quiet" },
};

const REASONS: Record<string, string> = {
  customer_active: "the customer wrote again",
  customer_replied: "the customer replied first",
  no_open_cart: "the cart is no longer open",
  no_conversation: "the conversation no longer exists",
  stale: "it was found long after it was due (for example after an outage)",
  outside_contact_hours: "outside contact hours",
  frequency_cap: "the daily reminder limit was reached",
  suppressed: "the customer opted out",
  followups_disabled: "follow-ups are switched off in configuration",
  rules_not_approved: "no named approver for the contact rules",
  outbound_disabled: "sending is switched off in configuration",
  session_window_closed: "the 24-hour window is closed and no template applies",
  template_not_approved: "the template is not approved",
  unknown_kind: "unknown kind of scheduled work",
};

/** A short, human reason for what happened to an entry; unknown codes are shown as they are. */
export function explain(result: string | null): string | null {
  if (!result) return null;
  if (result.startsWith("message:")) return "reminder sent";
  if (result.startsWith("kill_switch:")) return `kill switch is on (${result.slice("kill_switch:".length)})`;
  return REASONS[result] ?? result;
}

function Row({ entry, customer }: { entry: FollowupEntry; customer: string }) {
  const status = STATUS[entry.status] ?? { label: entry.status, tone: "" };
  const waiting = entry.status === "pending" || entry.status === "enqueued";
  const reason = explain(entry.result);
  return (
    <tr>
      <td>{customer}<div className="muted">Reminder {entry.stage}</div></td>
      <td>{time(waiting ? entry.due_at : entry.updated_at)}<div className="muted">{waiting ? "due" : entry.status === "done" ? "sent" : "decided"}</div></td>
      <td>
        <span className={`pill ${status.tone}`}>{status.label}</span>
        {reason && <div className="muted">{reason}</div>}
      </td>
    </tr>
  );
}

export function FollowupsPanel({ followups, customers, showReplaced, onShowReplaced }: {
  followups: Followups;
  customers: Map<string, string>;
  showReplaced: boolean;
  onShowReplaced: (show: boolean) => void;
}) {
  const { counts, entries } = followups;
  const waiting = (counts.pending ?? 0) + (counts.enqueued ?? 0);
  const replaced = counts.cancelled ?? 0;
  return (
    <section aria-labelledby="followups">
      <h2 id="followups">Cart follow-ups</h2>
      {followups.enabled ? (
        <p className="muted">
          On. Reminders {followups.delays_minutes.join(", ")} min after the customer's last message,
          {" "}{followups.contact_hours}, at most {followups.max_per_day} per day.
          Any customer message replaces the plan; STOP ends reminders.
          {followups.approved_by
            ? <> Rules approved by <b>{followups.approved_by}</b>.</>
            : <> <b>Not approved</b>: no reminder will be sent until a named approver is set.</>}
        </p>
      ) : <p className="muted">Off. Follow-ups are proactive contact and need to be enabled in configuration.</p>}
      <div className="row" style={{ marginBottom: ".5rem" }}>
        <span className="pill">{waiting} scheduled</span>
        <span className="pill">{counts.done ?? 0} sent</span>
        <span className={`pill ${(counts.skipped ?? 0) > 0 ? "warn" : ""}`}>{counts.skipped ?? 0} not sent</span>
        {replaced > 0 && (
          <label className="muted">
            <input type="checkbox" checked={showReplaced} onChange={(e) => onShowReplaced(e.target.checked)} />
            {" "}Show {replaced} replaced
          </label>
        )}
      </div>
      <table>
        <thead><tr><th>Customer</th><th>When</th><th>Outcome</th></tr></thead>
        <tbody>
          {entries.map((f) => <Row key={f.id} entry={f} customer={customers.get(f.subject) ?? f.subject} />)}
          {entries.length === 0 && (
            <tr><td colSpan={3} className="muted">
              {replaced > 0 ? "Nothing scheduled or sent. Replaced plans are hidden." : "Nothing scheduled yet."}
            </td></tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
