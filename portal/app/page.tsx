"use client";

import { useCallback, useEffect, useState } from "react";
import {
  api,
  loadSnapshot,
  type ConversationDetail,
  type Snapshot,
  type Switch,
} from "../lib/api";

const money = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "");
const SCOPES = ["global", "channel:whatsapp"];

export default function Home() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const refresh = useCallback(async () => {
    try {
      setSnapshot(await loadSnapshot());
      if (selected !== null) setDetail(await api<ConversationDetail>(`conversations/${selected}`));
      setMessage((current) => (current?.error && current.text.startsWith("Cannot reach") ? null : current));
    } catch (error) {
      setMessage({ text: `Cannot reach the backend: ${(error as Error).message}`, error: true });
    }
  }, [selected]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  // Runs an admin action, reports the outcome, and reloads so the screen matches the backend.
  async function act(label: string, run: () => Promise<unknown>) {
    try {
      await run();
      setMessage({ text: `${label}: done`, error: false });
    } catch (error) {
      setMessage({ text: `${label} failed: ${(error as Error).message}`, error: true });
    }
    await refresh();
  }

  if (!snapshot) {
    return <main><p>{message?.text ?? "Loading..."}</p></main>;
  }
  const { armed, switches } = snapshot.switches;
  const dead = snapshot.dead;

  return (
    <main>
      <p className="eyebrow">LOCAL DEVELOPMENT / NO SIGN-IN YET</p>
      <h1>Sales agent portal</h1>
      <p className="muted">Phone numbers are masked. Refreshes every 3 seconds.</p>
      {message && <p className={`notice${message.error ? " error" : ""}`} role="status">{message.text}</p>}

      <div className="grid">
        <section className="wide" aria-labelledby="switches">
          <h2 id="switches">Kill switches</h2>
          <p className="muted">
            Configuration allows outbound: <b>{armed.outbound_enabled ? "yes" : "no"}</b>
            {" · "}channels: {Object.entries(armed.channels).map(([c, on]) => `${c} ${on ? "on" : "off"}`).join(", ") || "none"}.
            A switch can only stop sending, never enable what configuration forbids. Inbound messages are still captured.
          </p>
          {SCOPES.map((scope) => (
            <SwitchRow
              key={scope}
              scope={scope}
              current={switches.find((s) => s.scope === scope)}
              onChange={(engaged, reason) =>
                act(engaged ? `Stop ${scope}` : `Resume ${scope}`, () =>
                  api(`switches/${scope}`, { method: "POST", body: { engaged, reason } }))}
            />
          ))}
        </section>

        <section aria-labelledby="conversations">
          <h2 id="conversations">Conversations ({snapshot.conversations.length})</h2>
          <table>
            <thead><tr><th>Customer</th><th>Step</th><th>Last message</th></tr></thead>
            <tbody>
              {snapshot.conversations.map((c) => (
                <tr key={c.id} className={c.id === selected ? "selected" : undefined}>
                  <td>
                    <button className="link" onClick={() => { setSelected(c.id); setDetail(null); }}>
                      {c.name ?? c.phone}
                    </button>
                    <div className="muted">{c.phone} · {c.channel}</div>
                  </td>
                  <td>{c.step}</td>
                  <td>{c.last_message}<div className="muted">{c.last_status} · {time(c.last_at)}</div></td>
                </tr>
              ))}
              {snapshot.conversations.length === 0 && <tr><td colSpan={3} className="muted">No conversations yet.</td></tr>}
            </tbody>
          </table>
        </section>

        <section aria-labelledby="transcript">
          <h2 id="transcript">Transcript</h2>
          {detail ? (
            <>
              <p className="muted">{detail.name ?? detail.phone} · step: {detail.step}</p>
              <div className="chat">
                {detail.messages.map((m, i) => (
                  <div key={i} className={`bubble ${m.direction}`}>
                    {m.body}
                    <small>{m.direction === "in" ? "customer" : m.purpose === "followup" ? "agent reminder" : "agent"} · {m.status}{m.error ? ` (${m.error})` : ""} · {time(m.created_at)}</small>
                  </div>
                ))}
              </div>
              <h3 style={{ marginTop: ".75rem" }}>Consent evidence</h3>
              {detail.consent.length === 0 ? <p className="muted">None recorded.</p> : (
                <ul className="muted" style={{ paddingLeft: "1.1rem", margin: 0 }}>
                  {detail.consent.map((c, i) => (
                    <li key={i}>{c.purpose}: <b>{c.status}</b> via {c.source} ({c.evidence}) · {time(c.at)}</li>
                  ))}
                </ul>
              )}
            </>
          ) : <p className="muted">Choose a conversation.</p>}
        </section>

        <section aria-labelledby="orders">
          <h2 id="orders">Confirmed orders ({snapshot.orders.length})</h2>
          <table>
            <thead><tr><th>Order</th><th>Items</th><th>Total</th></tr></thead>
            <tbody>
              {snapshot.orders.map((o) => (
                <tr key={o.number}>
                  <td>{o.number}<div className="muted">{o.customer_name} · {o.phone}</div><div className="muted">{time(o.confirmed_at)}</div></td>
                  <td>{o.lines.map((l) => <div key={l.variant_id + l.product_id}>{l.quantity} × {l.name} ({l.variant_label})</div>)}
                    <div className="muted">{o.pincode && !o.address.includes(o.pincode) ? `${o.address}, ${o.pincode}` : o.address}</div></td>
                  <td>{money(o.total)}<div className="muted">incl. delivery {money(o.shipping)}; pay on delivery</div></td>
                </tr>
              ))}
              {snapshot.orders.length === 0 && <tr><td colSpan={3} className="muted">No confirmed orders yet.</td></tr>}
            </tbody>
          </table>
        </section>

        <section aria-labelledby="health">
          <h2 id="health">Queue and failures</h2>
          <p>
            {Object.keys(snapshot.queue).length === 0 ? <span className="muted">Queue empty.</span> :
              Object.entries(snapshot.queue).map(([status, n]) => (
                <span key={status} className={`pill ${status === "dead" ? "bad" : status === "pending" || status === "running" ? "warn" : ""}`} style={{ marginRight: ".4rem" }}>
                  {status}: {n}
                </span>
              ))}
          </p>
          <h3>Dead letters ({dead.length})</h3>
          {dead.length > 0 && (
            <>
              <table>
                <thead><tr><th>Job</th><th>Error</th><th /></tr></thead>
                <tbody>
                  {dead.map((j) => (
                    <tr key={j.id}>
                      <td>#{j.id} {j.kind}<div className="muted">{j.attempts} attempts · {time(j.created_at)}</div></td>
                      <td>{j.last_error}</td>
                      <td><button onClick={() => act(`Replay job ${j.id}`, () => api("jobs/dead/replay", { method: "POST", body: { id: j.id } }))}>Replay</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p><button onClick={() => act("Replay all dead jobs", () => api("jobs/dead/replay", { method: "POST", body: {} }))}>Replay all</button></p>
            </>
          )}
          <h3>Quarantined events ({snapshot.quarantine.length})</h3>
          {snapshot.quarantine.length > 0 && (
            <table>
              <thead><tr><th>Event</th><th>Reason</th><th /></tr></thead>
              <tbody>
                {snapshot.quarantine.map((q) => (
                  <tr key={q.id}>
                    <td>#{q.id}<div className="muted">{q.size} bytes · {time(q.received_at)}</div></td>
                    <td>{q.reason}</td>
                    <td>{q.replayable
                      ? <button onClick={() => act(`Replay event ${q.id}`, () => api(`quarantine/${q.id}/replay`, { method: "POST", body: {} }))}>Replay</button>
                      : <span className="muted">not replayable</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="muted">Events with a bad signature are never stored, so they cannot be replayed.</p>
        </section>

        <section aria-labelledby="followups">
          <h2 id="followups">Cart follow-ups</h2>
          {snapshot.followups.enabled ? (
            <p className="muted">
              On. Reminders {snapshot.followups.delays_minutes.join(", ")} min after the customer's last message,
              {" "}{snapshot.followups.contact_hours}, at most {snapshot.followups.max_per_day} per day.
              Any customer message replaces the plan; STOP ends reminders.
              {snapshot.followups.approved_by
                ? <> Rules approved by <b>{snapshot.followups.approved_by}</b>.</>
                : <> <b>Not approved</b>: no reminder will be sent until a named approver is set.</>}
            </p>
          ) : <p className="muted">Off. Follow-ups are proactive contact and need to be enabled in configuration.</p>}
          <table>
            <thead><tr><th>Due</th><th>Stage</th><th>Status</th></tr></thead>
            <tbody>
              {snapshot.followups.entries.map((f) => (
                <tr key={f.id}>
                  <td>{time(f.due_at)}<div className="muted">{f.subject}</div></td>
                  <td>{f.stage}</td>
                  <td><span className={`pill ${f.status === "skipped" ? "warn" : f.status === "done" ? "" : ""}`}>{f.status}</span>
                    {f.result && <div className="muted">{f.result}</div>}</td>
                </tr>
              ))}
              {snapshot.followups.entries.length === 0 && <tr><td colSpan={3} className="muted">Nothing scheduled.</td></tr>}
            </tbody>
          </table>
        </section>

        <section className="wide" aria-labelledby="audit">
          <h2 id="audit">Audit trail (latest 20)</h2>
          <table>
            <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Subject</th><th>Detail</th></tr></thead>
            <tbody>
              {snapshot.audit.map((a, i) => (
                <tr key={i}><td>{time(a.at)}</td><td>{a.actor}</td><td>{a.action}</td><td>{a.subject}</td><td>{a.detail}</td></tr>
              ))}
              {snapshot.audit.length === 0 && <tr><td colSpan={5} className="muted">Nothing recorded yet.</td></tr>}
            </tbody>
          </table>
        </section>
      </div>
    </main>
  );
}

function SwitchRow({ scope, current, onChange }: {
  scope: string;
  current: Switch | undefined;
  onChange: (engaged: boolean, reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const engaged = current?.engaged ?? false;
  return (
    <div className="row" style={{ marginBottom: ".5rem" }}>
      <b style={{ minWidth: "11rem" }}>{scope}</b>
      <span className={`pill ${engaged ? "bad" : ""}`}>{engaged ? "STOPPED" : "sending allowed"}</span>
      {engaged ? (
        <>
          <span className="muted">since {time(current?.changed_at ?? null)}: {current?.reason}</span>
          <button onClick={() => onChange(false, "")}>Resume</button>
        </>
      ) : (
        <>
          <input aria-label={`Reason to stop ${scope}`} placeholder="Reason (required)" value={reason}
            maxLength={200} onChange={(e) => setReason(e.target.value)} />
          <button className="danger" disabled={!reason.trim()} onClick={() => { onChange(true, reason); setReason(""); }}>
            Stop sending
          </button>
        </>
      )}
    </div>
  );
}
