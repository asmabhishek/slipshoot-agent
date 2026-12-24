import type { ConversationDetail } from "../lib/api";
import { time } from "../lib/format";

export function Transcript({ chat }: { chat: ConversationDetail }) {
  return (
    <>
      {/* Scrollable, so it must be reachable by keyboard. */}
      <div className="chat" tabIndex={0} role="region" aria-label="Chat messages">
        {chat.messages.map((m, i) => (
          <div key={i} className={`bubble ${m.direction}${m.purpose === "staff" ? " staff" : ""}`}>
            {m.body}
            <small>{m.direction === "in" ? "customer"
              : m.purpose === "staff" ? `${m.author ?? "salesperson"} (salesperson)`
              : m.purpose === "followup" ? "agent reminder" : "agent"} · {m.status}{m.error ? ` (${m.error})` : ""} · {time(m.created_at)}</small>
          </div>
        ))}
      </div>
      <h3 style={{ marginTop: ".75rem" }}>Consent evidence</h3>
      {chat.consent.length === 0 ? <p className="muted">None recorded.</p> : (
        <ul className="muted" style={{ paddingLeft: "1.1rem", margin: 0 }}>
          {chat.consent.map((c, i) => (
            <li key={i}>{c.purpose}: <b>{c.status}</b> via {c.source} ({c.evidence}) · {time(c.at)}</li>
          ))}
        </ul>
      )}
    </>
  );
}
