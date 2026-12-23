import Link from "next/link";
import type { Workday } from "../lib/api";
import { ago, money } from "../lib/format";
import { StageBar } from "./dashboard-visuals";

export function PersonalOverview({ day, name }: { day: Workday; name: string }) {
  const personal = day.personal;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const names = (leads: Workday["todo"]) => leads.slice(0, 3).map((lead) => lead.name ?? lead.phone).join(", ");
  const focus = [
    { href: "#todo", tone: "urgent", icon: "!", count: day.todo_total, label: "Need you now",
      summary: names(day.todo) || "Nothing needs your attention right now" },
    { href: "#approaching", tone: "incoming", icon: "↗", count: day.approaching_total, label: "Customers approaching",
      summary: names(day.approaching) || "No customers waiting for assignment" },
    { href: "#away", tone: "catchup", icon: "↻", count: day.totals.leads, label: "Updated while you were away",
      summary: personal?.customers_wrote ? `${personal.customers_wrote} of your leads sent a message`
        : "Review agent replies, reminders and orders" },
  ];
  return (
    <div className="personal-overview">
      <header className="personal-greeting">
        <h1>{greeting}, <span>{name}</span></h1>
        <p className="muted">{new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short" })}</p>
      </header>
      <div className="focus-now">
        <h2>Focus now</h2>
        {focus.map((item) => (
          <a key={item.href} href={item.href} className={`focus-card ${item.tone}`}>
            <span className="focus-icon" aria-hidden="true">{item.icon}</span>
            <span><strong><b className="figure">{item.count}</b> {item.label}</strong><small>{item.summary}</small></span>
            <span aria-hidden="true">›</span>
          </a>
        ))}
      </div>
      {personal ? <>
        <div className="personal-metrics">
          <article className="metric"><h2>My open leads</h2><strong className="figure">{day.open_leads}</strong></article>
          <article className="metric"><h2>Orders in the last 7 days</h2><strong className="figure">{personal.orders_7d}</strong></article>
        </div>
        <section className="monthly-value">
          <div className="value-icon" aria-hidden="true">₹</div>
          <div><h2>Order value this month</h2><strong className="figure">{money(personal.month_value)}</strong></div>
        </section>
        <section>
          <div className="row between"><h2>My pipeline</h2><Link href="/leads">View leads</Link></div>
          <StageBar values={personal.pipeline} />
        </section>
        <section>
          <div className="row between"><h2>Recent conversations</h2><Link href="/leads">View leads</Link></div>
          {personal.recent.length === 0 ? <p className="muted">No conversations on your assigned leads yet.</p> :
            <ul className="recent-chats">{personal.recent.map((lead) => (
              <li key={lead.id}>
                <Link href={`/leads?lead=${lead.id}`}>
                  <span className="avatar" aria-hidden="true">{lead.name?.[0] ?? "?"}</span>
                  <span className="recent-text">
                    <strong>{lead.name ?? lead.phone}</strong>
                    {lead.name && <small>{lead.phone}</small>}
                    <small>{lead.inquiry || lead.last_message}</small>
                  </span>
                  <span className="recent-meta">
                    <span className="pill">{lead.last_channel === "whatsapp" ? "WhatsApp" : lead.last_channel}</span>
                    <small>{ago(lead.last_at)}</small>
                  </span>
                </Link>
              </li>
            ))}</ul>}
        </section>
      </> : <p className="notice error" role="status">Personal metrics are unavailable. Check that the local backend is up to date.</p>}
    </div>
  );
}
