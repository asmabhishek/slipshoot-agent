export const money = (n: number) => `₹${n.toLocaleString("en-IN")}`;
export const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "");

/** "just now", "12 min ago", "3 h ago", "2 days ago". */
export function ago(iso: string): string {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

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

/** A short, human reason for a policy or delivery result; unknown codes are shown as they are. */
export function explain(result: string | null): string | null {
  if (!result) return null;
  if (result.startsWith("message:")) return "reminder sent";
  if (result.startsWith("kill_switch:")) return `kill switch is on (${result.slice("kill_switch:".length)})`;
  return REASONS[result] ?? result;
}
