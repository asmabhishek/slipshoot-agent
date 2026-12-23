"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  api, ApiError, type Cart, type CatalogueItem, type ConversationDetail, type LeadDetail, type LeadList, type LeadStatus,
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

  async function act(label: string, run: () => Promise<unknown>): Promise<boolean> {
    let ok = true;
    try {
      await run();
      setMessage({ text: `${label}: done`, error: false });
    } catch (error) {
      ok = false;
      setMessage({ text: `${label} failed: ${(error as Error).message}`, error: true });
    }
    await refresh();
    return ok;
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
              canAssign={!sales} canEdit={!sales || detail.assigned_to === user.name} me={user.name}
              onSelectLead={select}
              onChat={(label, path, body) => act(label, () =>
                api(`conversations/${chat?.id}/${path}`, { method: path === "deal" ? "PUT" : "POST", body }))}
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
  lead, chat, statuses, assignees, canAssign, canEdit, me, onStatus, onAssign, onTaskDone, onSelectLead, onSplit, onChat,
}: {
  lead: LeadDetail;
  chat: ConversationDetail | null;
  canAssign: boolean;
  canEdit: boolean;
  me: string;
  onTaskDone: (id: number) => void;
  statuses: { id: LeadStatus; label: string }[];
  assignees: string[];
  onStatus: (status: LeadStatus, note: string) => void;
  onAssign: (assignee: string | null) => void;
  onSelectLead: (id: number) => void;
  onSplit: (mergeId: number) => void;
  onChat: ChatAction;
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
      {chat && <ChatControl chat={chat} canEdit={canEdit} me={me} onAct={onChat} />}
      {chat && <DealEditor key={`${chat.id}:${chat.cart.deal_by}:${chat.cart.total}`} cart={chat.cart} canEdit={canEdit} onAct={onChat} />}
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

type ChatAction = (label: string, path: "takeover" | "handback" | "messages" | "deal", body?: unknown) => Promise<boolean>;

const at = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { weekday: "short", hour: "2-digit", minute: "2-digit" }) : "later";

/** Who is answering the customer, plus the controls to take over, hand back and reply. */
function ChatControl({ chat, canEdit, me, onAct }: {
  chat: ConversationDetail; canEdit: boolean; me: string; onAct: ChatAction;
}) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const a = chat.answering;
  const staff = a.staff ?? "The salesperson";
  const mine = a.owner === "staff" && a.staff === me;

  let tone = "";
  let text: ReactNode;
  if (a.answering === "agent") {
    text = <><b>AI agent is handling this chat.</b> Take over to reply yourself.</>;
  } else if (a.answering === "holding") {
    tone = " warn";
    text = <><b>The customer asked for a person.</b> The agent answers questions only and does not move the order on. Take over to reply.</>;
  } else if (a.answering === "staff") {
    text = <><b>{mine ? "You are" : `${staff} is`} handling this chat.</b> The agent steps in if nobody replies within 15 minutes, during a meeting or after working hours.</>;
  } else if (a.reason === "handover_late") {
    tone = " warn";
    text = <><b>Nobody took this over in time,</b> so the agent is selling again. The customer still expects a person.</>;
  } else {
    tone = " warn";
    const why = a.reason === "meeting" ? `in a meeting until ${at(a.back)}`
      : a.reason === "off_hours" ? `outside working hours until ${at(a.back)}`
      : "has not replied for a while";
    text = <><b>Agent covering:</b> {mine ? "you are" : `${staff} is`} {why}. The chat goes back to {mine ? "you" : staff} automatically.</>;
  }

  async function send() {
    setSending(true);
    const ok = await onAct("Send", "messages", { body: draft.trim() });
    setSending(false);
    if (ok) setDraft("");
  }

  return (
    <div className={`notice owner-banner${tone}`}>
      <p style={{ margin: 0 }}>{text}</p>
      {canEdit && (
        <>
          <div className="row" style={{ marginTop: ".5rem" }}>
            {!mine && <button onClick={() => void onAct("Take over", "takeover")}>Take over</button>}
            {a.owner !== "agent" && (
              <button className="secondary" onClick={() => void onAct("Hand back to agent", "handback")}>Hand back to agent</button>
            )}
          </div>
          <div className="composer">
            <textarea aria-label="Reply to the customer" rows={2} maxLength={1000} value={draft}
              placeholder={mine ? "Reply on WhatsApp..." : "Reply on WhatsApp (sending takes over the chat)..."}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && draft.trim()) void send(); }} />
            <button disabled={!draft.trim() || sending} onClick={() => void send()}>{sending ? "Sending..." : "Send"}</button>
          </div>
        </>
      )}
    </div>
  );
}

type DealRow = { product_id: string; variant_id: string; quantity: number };

/** The open cart, and the terms the salesperson agreed. The agent quotes and confirms only these. */
function DealEditor({ cart, canEdit, onAct }: { cart: Cart; canEdit: boolean; onAct: ChatAction }) {
  const [editing, setEditing] = useState(false);
  const [items, setItems] = useState<CatalogueItem[]>([]);
  const [rows, setRows] = useState<DealRow[]>(cart.lines.map(({ product_id, variant_id, quantity }) => ({ product_id, variant_id, quantity })));
  const [pct, setPct] = useState(cart.discount_pct);
  const [note, setNote] = useState(cart.deal_note ?? "");

  useEffect(() => {
    if (editing && items.length === 0) api<CatalogueItem[]>("catalogue").then(setItems).catch(() => setItems([]));
  }, [editing, items.length]);

  const price = (r: DealRow) => items.find((p) => p.id === r.product_id)?.variants.find((v) => v.id === r.variant_id)?.price ?? 0;
  const subtotal = rows.reduce((sum, r) => sum + price(r) * r.quantity, 0);
  const off = Math.floor((subtotal * pct) / 100);
  const update = (i: number, change: Partial<DealRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...change } : r)));
  const valid = rows.length > 0 && rows.every((r) => r.product_id && r.variant_id && r.quantity >= 1) && pct >= 0 && pct <= 50;

  async function save() {
    const ok = await onAct("Record deal", "deal", { lines: rows, discount_pct: pct, note: note.trim() || null });
    if (ok) setEditing(false);
  }

  return (
    <div className="deal">
      <div className="row between">
        <b>{cart.deal_by ? `Deal agreed by ${cart.deal_by}` : "Cart"}</b>
        {canEdit && !editing && <button className="secondary" onClick={() => setEditing(true)}>{cart.deal_by ? "Change deal" : "Record deal"}</button>}
      </div>
      {!editing && (cart.lines.length === 0 ? <p className="muted">Nothing in the cart yet.</p> : (
        <>
          <ul className="deal-lines">
            {cart.lines.map((l) => <li key={`${l.product_id}:${l.variant_id}`}>{l.quantity} x {l.name} ({l.variant_label}) <span className="muted">{money(l.amount)}</span></li>)}
          </ul>
          <p className="muted" style={{ margin: 0 }}>
            Subtotal {money(cart.subtotal)}
            {cart.discount > 0 && <> · Discount {cart.discount_pct}% −{money(cart.discount)}</>}
            {" "}· Delivery {cart.shipping ? money(cart.shipping) : "free"} · <b>Total {money(cart.total)}</b>
          </p>
          {cart.deal_note && <p className="muted" style={{ margin: 0 }}>Note: {cart.deal_note}</p>}
          {cart.deal_by && <p className="muted" style={{ margin: 0 }}>The agent quotes only these terms and sends any change back to {cart.deal_by}.</p>}
        </>
      ))}
      {editing && (
        <>
          {rows.map((r, i) => {
            const product = items.find((p) => p.id === r.product_id);
            return (
              <div key={i} className="row deal-row">
                <select aria-label="Product" value={r.product_id}
                  onChange={(e) => update(i, { product_id: e.target.value, variant_id: items.find((p) => p.id === e.target.value)?.variants[0]?.id ?? "" })}>
                  <option value="">Product...</option>
                  {items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <select aria-label="Size" value={r.variant_id} onChange={(e) => update(i, { variant_id: e.target.value })}>
                  {(product?.variants ?? []).map((v) => <option key={v.id} value={v.id}>{v.label} · {money(v.price)}</option>)}
                </select>
                <input aria-label="Quantity" type="number" min={1} max={10000} value={r.quantity}
                  onChange={(e) => update(i, { quantity: Number(e.target.value) })} style={{ width: "5rem" }} />
                <button className="secondary" aria-label="Remove item" onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button>
              </div>
            );
          })}
          <div className="row deal-row">
            <button className="secondary" onClick={() => setRows([...rows, { product_id: "", variant_id: "", quantity: 1 }])}>+ Add item</button>
            <label className="field">Discount %
              <input type="number" min={0} max={50} value={pct} onChange={(e) => setPct(Number(e.target.value))} style={{ width: "5rem" }} />
            </label>
            <input aria-label="Deal note" placeholder="Note (optional)" maxLength={300} value={note}
              onChange={(e) => setNote(e.target.value)} style={{ flex: 1 }} />
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Subtotal {money(subtotal)}{off > 0 && <> · Discount −{money(off)}</>} · <b>{money(subtotal - off)}</b> before delivery
          </p>
          <div className="row">
            <button disabled={!valid} onClick={() => void save()}>Save deal</button>
            <button className="secondary" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </>
      )}
    </div>
  );
}
