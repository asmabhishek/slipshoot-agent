"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, type Activity, type LeadStatus, type Need, type Workday, type WorkLead } from "../lib/api";
import { ago, count, explain, money } from "../lib/format";
import { useUser } from "../lib/user";
import { PersonalOverview } from "./personal-overview";
import { TeamOverview } from "./team-overview";

const NEEDS: Record<Need["kind"], { label: string; next: string; tone: string }> = {
  handover: { label: "Wants a person", next: "Get in touch, then mark it done.", tone: "bad" },
  undelivered: { label: "Reply did not reach them", next: "Reach them another way, then add a note.", tone: "bad" },
  unanswered: { label: "Waiting for an answer", next: "The agent has not answered. Read the chat and step in.", tone: "bad" },
  no_answer: { label: "No answer yet", next: "Follow up, or change the status if they have moved on.", tone: "warn" },
  quiet: { label: "Interested, gone quiet", next: "Nudge them while they are still interested.", tone: "warn" },
};

const STEPS = ["New", "Contacted", "Interested", "Ordered"];
const REACHED: Partial<Record<LeadStatus, number>> = { new: 1, contacted: 2, interested: 3, waiting: 3, confirmed: 4 };

/** How far the customer has come, as four short segments. Nothing for leads that left the path. */
function Journey({ status }: { status: LeadStatus }) {
  const reached = REACHED[status];
  if (!reached) return null;
  return (
    <span className="journey" role="img" aria-label={`Step ${reached} of 4: ${STEPS[reached - 1]}`}>
      {STEPS.map((step, i) => <i key={step} className={i < reached ? (reached === 4 ? "won" : "on") : undefined} />)}
    </span>
  );
}

function Who({ lead }: { lead: WorkLead }) {
  return (
    <div className="who">
      <Link href={`/leads?lead=${lead.id}`}>{lead.name ?? lead.phone}</Link>
      {lead.is_new && <span className="pill new">New</span>}
      <Journey status={lead.status} />
    </div>
  );
}

function Quote({ lead }: { lead: WorkLead }) {
  if (!lead.last_message) return null;
  return <p className="quote">{lead.last_direction === "in" ? "Customer" : "Agent"}: {lead.last_message}</p>;
}

/** One line on what the agent did for this customer, in the order it matters to a salesperson. */
function story(a: Activity): string {
  const parts: string[] = [];
  if (a.orders > 0) parts.push(`${count(a.orders, "order")} placed (${money(a.order_value)})`);
  if (a.asked_for_person) parts.push("needs a person");
  if (a.customer_messages > 0) parts.push(`${count(a.customer_messages, "message")} from the customer`);
  if (a.agent_replies > 0) parts.push(`agent replied ${a.agent_replies === 1 ? "once" : `${a.agent_replies} times`}`);
  if (a.reminders > 0) parts.push(`${count(a.reminders, "reminder")} sent`);
  const text = parts.join(", ") || "status changed by the agent";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export default function MyDay() {
  const { user, users } = useUser();
  const sales = user.role === "sales";
  const [day, setDay] = useState<Workday | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [offline, setOffline] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setDay(await api<Workday>("workday"));
      setOffline(null);
    } catch (error) {
      setOffline((error as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  const waiting = day?.approaching_total ?? 0;
  useEffect(() => {
    const plain = document.title.replace(/^\(\d+\) /, "");
    document.title = waiting > 0 ? `(${waiting}) ${plain}` : plain;
    return () => { document.title = plain; };
  }, [waiting]);

  async function act(done: string, run: () => Promise<unknown>) {
    try {
      await run();
      setMessage({ text: done, error: false });
    } catch (error) {
      setMessage({ text: (error as Error).message, error: true });
    }
    await refresh();
  }

  if (!day) {
    return (
      <main className="dashboard">
        {!sales && <TeamOverview day={null} />}
        <p role="status" className={offline ? "notice error" : "muted"}>
          {offline ? `Cannot load your day: ${offline}` : "Loading your day..."}
        </p>
      </main>
    );
  }
  const { totals } = day;
  const give = (lead: WorkLead, name: string) => act(`${lead.name ?? lead.phone} now belongs to ${name}.`, () =>
    api(`leads/${lead.id}/assignee`, { method: "PUT", body: { assigned_to: name } }));

  return (
    <main className={`dashboard${sales ? " sales-day" : ""}`}>
      {sales ? <PersonalOverview day={day} name={user.name} /> : <TeamOverview day={day} />}

      {offline && <p className="notice error" role="status">Not updating: {offline}. Showing the last loaded view.</p>}
      {message && <p className={`notice${message.error ? " error" : ""}`} role="status">{message.text}</p>}

      <div className="grid day">
        <section id="todo" aria-labelledby="todo-heading">
          <h2 id="todo-heading">Do this next <span className="tally">{day.todo_total}</span></h2>
          <p className="muted">{sales ? "Your customers" : "Assigned customers"} who need a person, most urgent first.</p>
          {day.todo.length === 0 && (
            <p className="empty">
              {day.open_leads > 0 ? "All clear. The agent is handling the rest."
                : sales ? "You have no open customers. A manager assigns them to you."
                : "No open customer has a salesperson yet. Give one to someone from Customers approaching."}
            </p>
          )}
          <ol className="cards">
            {day.todo.map((lead) => lead.need && (
              <li key={lead.id} className={`card ${NEEDS[lead.need.kind].tone}`}>
                <Who lead={lead} />
                <p className="why">
                  <b>{NEEDS[lead.need.kind].label}</b> · {ago(lead.need.since)}{!sales && <> · {lead.assigned_to}</>}
                </p>
                {lead.need.detail && <p className="muted">{explain(lead.need.detail)}</p>}
                <Quote lead={lead} />
                <div className="row between">
                  <span className="muted">{NEEDS[lead.need.kind].next}</span>
                  <span className="row">
                    <Link className="button secondary" href={`/leads?lead=${lead.id}`}>Open chat</Link>
                    {lead.need.task_id !== null && (
                      <button onClick={() => act("Marked as done.", () =>
                        api(`tasks/${lead.need?.task_id}/done`, { method: "POST" }))}>Mark done</button>
                    )}
                  </span>
                </div>
              </li>
            ))}
          </ol>
          {day.todo_total > day.todo.length && <p className="muted">Showing the first {day.todo.length} of {day.todo_total}.</p>}
        </section>

        <section id="approaching" aria-labelledby="approaching-heading">
          <h2 id="approaching-heading">Customers approaching <span className="tally hot">{waiting}</span></h2>
          <p className="muted">They have written to us and no salesperson has them yet.{sales && " You can read the chat; a manager decides who gets them."}</p>
          {day.approaching.length === 0 && <p className="empty">Nobody is waiting. New customers appear here by themselves.</p>}
          <ol className="cards">
            {day.approaching.map((lead) => (
              <li key={lead.id} className={`card ${lead.need ? NEEDS[lead.need.kind].tone : "fresh"}`}>
                <Who lead={lead} />
                <p className="muted">{lead.status_label} · {lead.source} · {ago(lead.last_at)}</p>
                {lead.need && <p className="why"><b>{NEEDS[lead.need.kind].label}</b></p>}
                {lead.inquiry ? <p className="quote">Customer: {lead.inquiry}</p> : <Quote lead={lead} />}
                <div className="row between">
                  <Link href={`/leads?lead=${lead.id}`}>Read chat</Link>
                  {sales ? <span className="muted">Waiting for a manager to assign</span> : (
                    <select aria-label={`Give ${lead.name ?? lead.phone} to`} value="" onChange={(e) => give(lead, e.target.value)}>
                      <option value="" disabled>Give to...</option>
                      {users.filter((u) => u.role === "sales").map((u) => <option key={u.id} value={u.name}>{u.name}</option>)}
                    </select>
                  )}
                </div>
              </li>
            ))}
          </ol>
          {waiting > day.approaching.length && <p className="muted">Showing the first {day.approaching.length} of {waiting}.</p>}
        </section>

        <section id="away" className="wide" aria-labelledby="away-heading">
          <div className="row between">
            <h2 id="away-heading">While you were away</h2>
            {totals.leads > 0 && (
              <button className="secondary" onClick={() => act("Caught up. Only newer activity will show here.", () =>
                api("workday/seen", { method: "POST", body: { up_to: day.generated_at } }))}>I&apos;m caught up</button>
            )}
          </div>
          {day.activity.length === 0 ? (
            <p className="empty">Nothing new {day.first_visit ? "in the last 7 days" : `since you caught up ${ago(day.since)}`}.</p>
          ) : (
            <>
              <p className="muted">
                {day.first_visit ? "The last 7 days" : `Since you caught up ${ago(day.since)}`}, across{" "}
                {count(totals.leads, "customer")}: {count(totals.customer_messages, "message")} received,{" "}
                {count(totals.agent_replies, "agent reply", "agent replies")} and {count(totals.reminders, "reminder")} sent.
              </p>
              <ul className="feed">
                {day.activity.map((a) => (
                  <li key={a.lead.id} className={a.orders > 0 ? "won" : a.asked_for_person ? "bad" : undefined}>
                    <Who lead={a.lead} />
                    <p>
                      {story(a)}
                      {a.status_to && a.status_from !== a.status_to && <span className="muted"> · {a.status_from} → {a.status_to}</span>}
                    </p>
                    <p className="muted">{ago(a.last_at)} · {a.lead.assigned_to ?? "no salesperson yet"}</p>
                  </li>
                ))}
              </ul>
            </>
          )}
          {totals.leads > day.activity.length && <p className="muted">Showing the latest {day.activity.length} of {totals.leads}.</p>}
        </section>
      </div>
    </main>
  );
}
