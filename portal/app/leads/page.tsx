"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  api, ApiError, type ConversationDetail, type LeadDetail, type LeadList, type LeadStatus,
} from "../../lib/api";
import { money, time } from "../../lib/format";
import { useUser } from "../../lib/user";
import { Transcript } from "../transcript";

const OPEN: LeadStatus[] = ["new", "contacted", "interested", "waiting", "not_reachable"];
const TABS: { id: string; label: string; statuses: LeadStatus[] }[] = [
  { id: "all", label: "All", statuses: [] },
  { id: "open", label: "Open", statuses: OPEN },
  { id: "confirmed", label: "Confirmed", statuses: ["confirmed"] },
  { id: "rejected", label: "Rejected", statuses: ["rejected"] },
  { id: "opted_out", label: "Opted out", statuses: ["opted_out"] },
];
const UNASSIGNED = "__none__";
const TONE: Record<LeadStatus, string> = {
  new: "quiet", contacted: "", interested: "", waiting: "warn",
  confirmed: "", rejected: "bad", not_reachable: "warn", opted_out: "quiet",
};

type Filters = { status: string; source: string; channel: string; assigned: string; from: string; to: string; q: string };
const EMPTY: Filters = { status: "", source: "", channel: "", assigned: "", from: "", to: "", q: "" };

function query(tab: string, f: Filters): string {
  const params = new URLSearchParams();
  const statuses = f.status ? [f.status] : TABS.find((t) => t.id === tab)?.statuses ?? [];
  if (statuses.length > 0) params.set("status", statuses.join(","));
  if (f.source) params.set("source", f.source);
  if (f.channel) params.set("channel", f.channel);
  if (f.assigned) params.set("assigned", f.assigned);
  if (f.from) params.set("created_from", f.from);
  if (f.to) params.set("created_to", f.to);
  if (f.q.trim()) params.set("q", f.q.trim());
  const text = params.toString();
  return text ? `leads?${text}` : "leads";
}

export default function LeadsPage() {
  return <Suspense><Leads /></Suspense>;
}

function Leads() {
  const { user, users } = useUser();
  const sales = user.role === "sales";
  const linked = Number(useSearchParams().get("lead")) || null; // set by the links on My Day
  const [tab, setTab] = useState("open");
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [list, setList] = useState<LeadList | null>(null);
  const [selected, setSelected] = useState<number | null>(linked);
  const [detail, setDetail] = useState<LeadDetail | null>(null);
  const [chat, setChat] = useState<ConversationDetail | null>(null);
  const wanted = useRef(selected); // answers for a lead that is no longer selected are dropped
  const panel = useRef<HTMLElement>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const select = useCallback((id: number | null) => {
    wanted.current = id;
    setSelected(id);
    setDetail(null);
    setChat(null);
  }, []);

  // On a phone the lead opens below the list, so bring it into view.
  const shown = detail?.id;
  useEffect(() => {
    if (shown !== undefined && window.matchMedia("(max-width: 76rem)").matches) panel.current?.scrollIntoView();
  }, [shown]);

  const refresh = useCallback(async () => {
    try {
      setList(await api<LeadList>(query(tab, filters)));
      if (selected !== null) {
        const lead = await api<LeadDetail>(`leads/${selected}`);
        const talk = lead.conversation_id === null ? null
          : await api<ConversationDetail>(`conversations/${lead.conversation_id}`);
        if (wanted.current === selected) {
          setDetail(lead);
          setChat(talk);
        }
      }
      setMessage((current) => (current?.error && current.text.startsWith("Cannot reach") ? null : current));
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        if (wanted.current === selected) select(null);
        setMessage({ text: "That lead is not available to you. It may have been assigned to someone else.", error: true });
        return;
      }
      setMessage({ text: `Cannot reach the backend: ${(error as Error).message}`, error: true });
    }
  }, [tab, filters, selected, select]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  const set = (key: keyof Filters) => (value: string) => setFilters((f) => ({ ...f, [key]: value }));
  const tabCount = (statuses: LeadStatus[]) => {
    if (!list) return 0;
    const ids = statuses.length > 0 ? statuses : (Object.keys(list.counts) as LeadStatus[]);
    return ids.reduce((sum, s) => sum + (list.counts[s] ?? 0), 0);
  };

  async function act(label: string, run: () => Promise<unknown>) {
    try {
      await run();
      setMessage({ text: `${label}: done`, error: false });
    } catch (error) {
      setMessage({ text: `${label} failed: ${(error as Error).message}`, error: true });
    }
    await refresh();
  }

  return (
    <main>
      <h1>Leads</h1>
      <p className="muted">
        {sales ? "Your leads, and customers no salesperson has yet." : "Every lead in one list."} The agent sets the
        status as the chat goes; you can change it. Phone numbers are masked. Refreshes every 3 seconds.
        {!sales && <>{" "}<Link href="/leads/review">Review possible identity matches</Link></>}
      </p>
      {message && <p className={`notice${message.error ? " error" : ""}`} role="status">{message.text}</p>}

      <div className="row" style={{ margin: ".75rem 0" }}>
        <div className="tabs" role="tablist" aria-label="Lead status group">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "active" : undefined}
              onClick={() => { setTab(t.id); set("status")(""); }}>
              {t.label} ({tabCount(t.statuses)})
            </button>
          ))}
        </div>
      </div>

      <section aria-label="Filters">
        <div className="row filters">
          <label className="field">Status
            <select value={filters.status} onChange={(e) => set("status")(e.target.value)}>
              <option value="">Any in this tab</option>
              {list?.statuses.map((s) => <option key={s.id} value={s.id}>{s.label} ({list.counts[s.id] ?? 0})</option>)}
            </select>
          </label>
          <label className="field">Came from
            <select value={filters.source} onChange={(e) => set("source")(e.target.value)}>
              <option value="">Any</option>
              {list?.options.sources.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="field">Talking on
            <select value={filters.channel} onChange={(e) => set("channel")(e.target.value)}>
              <option value="">Any</option>
              {list?.options.channels.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="field">Salesperson
            <select value={filters.assigned} onChange={(e) => set("assigned")(e.target.value)}>
              <option value="">Anyone</option>
              <option value={UNASSIGNED}>Not assigned</option>
              {(sales ? [user.name] : list?.options.assignees ?? []).map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="field">From<input type="date" value={filters.from} onChange={(e) => set("from")(e.target.value)} /></label>
          <label className="field">To<input type="date" value={filters.to} onChange={(e) => set("to")(e.target.value)} /></label>
          <label className="field">Search<input placeholder="Name or phone digits" value={filters.q}
            onChange={(e) => set("q")(e.target.value)} /></label>
          <button className="secondary" onClick={() => setFilters(EMPTY)}>Clear</button>
        </div>
      </section>

      <div className="grid leads">
        <section aria-labelledby="lead-list">
          <h2 id="lead-list">{list ? `${list.items.length} lead(s)` : "Loading..."}</h2>
          <table className="stack">
            <thead><tr><th>Customer</th><th>Status</th><th>Came from / talking on</th><th>Salesperson</th><th>Last activity</th><th>Orders</th></tr></thead>
            <tbody>
              {list?.items.map((l) => (
                <tr key={l.id} className={l.id === selected ? "selected" : undefined}>
                  <td>
                    <button className="link" onClick={() => select(l.id)}>{l.name ?? l.phone}</button>
                    <div className="muted">{l.phone}</div>
                  </td>
                  <td data-label="Status">
                    <span className={`pill ${TONE[l.status]}`}>{l.status_label}</span>
                    {l.new_message && <div><span className="pill warn">new message</span></div>}
                  </td>
                  <td data-label="Came from">{l.source}<div className="muted">{l.channel ?? "-"}</div></td>
                  <td data-label="Salesperson">{l.assigned_to ?? <span className="muted">not assigned</span>}</td>
                  <td data-label="Last activity">{l.last_message}<div className="muted">{l.last_direction === "in" ? "customer" : "agent"} · {time(l.last_at)}</div></td>
                  <td data-label="Orders">{l.orders > 0 ? <>{l.orders}<div className="muted">{money(l.order_value)}</div></> : <span className="muted">none</span>}</td>
                </tr>
              ))}
              {list && list.items.length === 0 && <tr><td colSpan={6} className="muted">No leads match.</td></tr>}
            </tbody>
          </table>
        </section>

        <section ref={panel} className="lead-panel" aria-labelledby="lead-detail">
          <h2 id="lead-detail">Lead</h2>
          {detail ? (
            <LeadPanel key={detail.id} lead={detail} statuses={list?.statuses ?? []} chat={chat}
              assignees={[...new Set([
                ...users.filter((u) => u.role === "sales").map((u) => u.name), ...(list?.options.assignees ?? []),
              ])]}
              canAssign={!sales} canEdit={!sales || detail.assigned_to === user.name}
              onSelectLead={select}
              onTaskDone={(id) => act("Mark done", () => api(`tasks/${id}/done`, { method: "POST" }))}
              onStatus={(status, note) => act(status === detail.status ? "Add note" : "Change status", () =>
                api(`leads/${detail.id}/status`, { method: "PUT", body: { status, note } }))}
              onAssign={(assigned_to) => act(assigned_to ? `Assign to ${assigned_to}` : "Unassign", () =>
                api(`leads/${detail.id}/assignee`, { method: "PUT", body: { assigned_to } }))}
              onSplit={(mergeId) => act("Split customer merge", () =>
                api(`identity-merges/${mergeId}/split`, { method: "PUT" }))} />
          ) : <p className="muted">Choose a lead.</p>}
        </section>
      </div>
    </main>
  );
}

function LeadPanel({
  lead, chat, statuses, assignees, canAssign, canEdit, onStatus, onAssign, onTaskDone, onSelectLead, onSplit,
}: {
  lead: LeadDetail;
  chat: ConversationDetail | null;
  canAssign: boolean;
  canEdit: boolean;
  onTaskDone: (id: number) => void;
  statuses: { id: LeadStatus; label: string }[];
  assignees: string[];
  onStatus: (status: LeadStatus, note: string) => void;
  onAssign: (assignee: string | null) => void;
  onSelectLead: (id: number) => void;
  onSplit: (mergeId: number) => void;
}) {
  const [status, setStatus] = useState<LeadStatus>(lead.status);
  const [note, setNote] = useState("");
  const [assignee, setAssignee] = useState(lead.assigned_to ?? "");
  const label = (id: LeadStatus | null) => (id ? statuses.find((s) => s.id === id)?.label ?? id : "-");

  return (
    <>
      <p><b>{lead.name ?? lead.phone}</b> <span className="muted">· {lead.phone} · added {time(lead.created_at)}</span></p>
      <p className="muted">
        Came from {lead.source}{lead.source_detail ? ` (${lead.source_detail})` : ""} · talking on {lead.channel ?? "-"}
      </p>
      {lead.new_message && (
        <p className="notice warn">The customer wrote after this lead was closed. The agent keeps replying, but the status stays as it is until you change it.</p>
      )}

      {lead.tasks.map((task) => (
        <div key={task.id} className="notice error row between">
          <span><b>{task.reason}</b> <span className="muted">{time(task.created_at)}</span></span>
          {canEdit && <button onClick={() => onTaskDone(task.id)}>Mark done</button>}
        </div>
      ))}
      {!canEdit && (
        <p className="notice">No salesperson has this customer yet. A manager must assign them to you before you can make changes.</p>
      )}

      <h3>Chat</h3>
      {chat ? <Transcript chat={chat} />
        : <p className="muted">{lead.conversation_id === null ? "No chat yet." : "Loading..."}</p>}

      <h3 style={{ marginTop: ".75rem" }}>Other leads for this customer</h3>
      {lead.customer_leads.length === 0 ? <p className="muted">No other leads linked yet.</p> : (
        <ul>
          {lead.customer_leads.map((item) => (
            <li key={item.id}>
              <button className="link" onClick={() => onSelectLead(item.id)}>
                {item.name ?? item.phone} · {item.status_label} · {item.channel} · {time(item.created_at)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {lead.customer_merges.length > 0 && (
        <>
          <h3>Customer identity merges</h3>
          {lead.customer_merges.map((merge) => (
            <p key={merge.id} className="muted">
              Merge #{merge.id} · {time(merge.merged_at)} · {merge.merged_by}{" "}
              <button className="secondary" onClick={() => onSplit(merge.id)}>Split merge</button>
            </p>
          ))}
        </>
      )}

      {canEdit && <fieldset>
        <legend>Status: {lead.status_label}</legend>
        <div className="row">
          <select aria-label="New status" value={status} onChange={(e) => setStatus(e.target.value as LeadStatus)}>
            {statuses.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          <input aria-label="Note" placeholder={status === "rejected" ? "Why was it lost? (recommended)" : "Note (optional)"}
            maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} style={{ flex: 1 }} />
          <button disabled={status === lead.status && !note.trim()} onClick={() => { onStatus(status, note); setNote(""); }}>
            {status === lead.status ? "Add note" : "Save status"}
          </button>
        </div>
        {status === "opted_out" && status !== lead.status && (
          <p className="muted">This only labels the lead. It does not record consent: the customer still has to send STOP to stop messages.</p>
        )}
      </fieldset>}

      {canAssign && <fieldset>
        <legend>Salesperson</legend>
        <div className="row">
          <input aria-label="Salesperson" list="assignees" placeholder="Name" maxLength={80} value={assignee}
            onChange={(e) => setAssignee(e.target.value)} />
          <datalist id="assignees">{assignees.map((a) => <option key={a} value={a} />)}</datalist>
          <button disabled={assignee.trim() === (lead.assigned_to ?? "")} onClick={() => onAssign(assignee.trim() || null)}>
            {assignee.trim() ? "Assign" : "Unassign"}
          </button>
        </div>
      </fieldset>}

      <h3>Status history</h3>
      {lead.history.length === 0 ? <p className="muted">No changes yet.</p> : (
        <table>
          <thead><tr><th>When</th><th>Change</th><th>By</th><th>Note</th></tr></thead>
          <tbody>
            {lead.history.map((h, i) => (
              <tr key={i}>
                <td>{time(h.changed_at)}</td>
                <td>{h.from_status === h.to_status ? "Note" : `${label(h.from_status)} → ${label(h.to_status)}`}</td>
                <td>{h.changed_by}</td>
                <td>{h.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
