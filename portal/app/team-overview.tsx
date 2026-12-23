"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type DashboardMetric, type DashboardPeriod, type TeamReport, type Workday } from "../lib/api";
import { ago, money, time } from "../lib/format";
import { Sparkline, StageBar } from "./dashboard-visuals";

const PERIODS: { id: DashboardPeriod; label: string }[] = [
  { id: "today", label: "Today" }, { id: "7d", label: "7 days" }, { id: "30d", label: "30 days" },
];
const METRICS: { id: DashboardMetric; label: string; definition: string; format?: (n: number) => string }[] = [
  { id: "new_leads", label: "New leads", definition: "Leads created in the selected window." },
  { id: "contacted", label: "Contacted", definition: "Distinct leads that entered Contacted in the window." },
  { id: "orders", label: "Confirmed orders", definition: "Sales orders confirmed during the window." },
  { id: "order_value", label: "Order value", definition: "Confirmed order totals, including delivery; not cash collected.", format: money },
  { id: "conversion", label: "Conversion", definition: "Share of leads created in the window with a confirmed order as of now.", format: (n) => `${n.toFixed(1)}%` },
  { id: "response", label: "First response", definition: "Median time from first inbound to first successful agent reply for leads created in the window. Not a measure of reply quality.", format: (n) => n >= 60 ? `${(n / 60).toFixed(1)} min` : `${Math.round(n)} s` },
];
const number = new Intl.NumberFormat("en-IN");

export function TeamOverview({ day }: { day: Workday | null }) {
  const [period, setPeriod] = useState<DashboardPeriod>("7d");
  return (
    <div className="overview">
      <div className="overview-heading">
        <h1>Team overview</h1>
        <div className="tabs period" role="group" aria-label="Reporting period">
          {PERIODS.map(({ id, label }) => (
            <button key={id} className={id === period ? "active" : undefined} aria-pressed={id === period}
              onClick={() => setPeriod(id)}>{label}</button>
          ))}
        </div>
      </div>
      <ul className="pulse" aria-label="Latest team activity before catch-up">
        {day?.activity.length ? day.activity.slice(0, 3).map((a) => (
          <li key={a.lead.id}><Link href={`/leads?lead=${a.lead.id}`}>{a.lead.name ?? a.lead.phone}</Link>
            {" · "}{a.orders ? "Order confirmed" : a.asked_for_person ? "Asked for a person" :
              a.agent_replies ? "Agent replied" : a.reminders ? "Reminder sent" :
                a.customer_messages ? "Customer wrote" : "Status changed"} <span className="muted">{ago(a.last_at)}</span>
          </li>
        )) : <li>No new team activity since catch-up.</li>}
      </ul>
      <ReportCards key={period} period={period} />
    </div>
  );
}

function ReportCards({ period }: { period: DashboardPeriod }) {
  const [report, setReport] = useState<TeamReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const data = await api<TeamReport>(`team-overview?period=${period}`);
        if (active) {
          setReport(data);
          setError(null);
        }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : String(reason));
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 15000);
    return () => { active = false; clearInterval(timer); };
  }, [period]);
  if (!report) return <p role="status" className={error ? "notice error" : "muted"}>
    {error ? `Cannot load team reporting: ${error}` : "Loading team reporting…"}
  </p>;
  const { agent, staff } = report.status_changes;
  const changes = agent + staff;
  const agentShare = changes ? Math.round(100 * agent / changes) : 0;
  const sourceTotal = report.sources.reduce((total, source) => total + source.count, 0);
  const health = report.health;

  return (
    <>
      {error && <p className="notice error" role="status">Reporting not updating: {error}. Showing the last loaded data.</p>}
      <div className="metric-grid">
        {METRICS.map(({ id, label, definition, format = (n) => number.format(n) }) => {
          const value = report.metrics[id];
          const previous = report.previous[id];
          const delta = value === null || previous === null ? null : value - previous;
          const change = delta === null ? "No comparison" : id === "conversion"
            ? `${Math.abs(delta).toFixed(1)} pp` : id === "response"
              ? format(Math.abs(delta)) : previous
                ? `${Math.abs(100 * delta / previous).toFixed(0)}%` : format(Math.abs(delta));
          const tone = delta === null || delta === 0 ? "quiet" : (id === "response" ? delta < 0 : delta > 0) ? "new" : "bad";
          return (
            <article key={id} className={`metric metric-${id}`} title={definition}>
              <h2>{label}</h2>
              <strong className="figure">{value === null ? "—" : format(value)}</strong>
              <Sparkline values={report.trend.map((bucket) => bucket[id])} />
              <span className={`pill ${tone}`}>
                {delta !== null && delta !== 0 ? `${delta > 0 ? "↑" : "↓"} ` : ""}
                {delta === 0 ? "No change" : change}
              </span>
            </article>
          );
        })}
      </div>
      <p className="muted report-window">{time(report.start)} – {time(report.end)} · Change vs. the previous equal-length window</p>
      <details className="metric-definitions">
        <summary>How these numbers are calculated</summary>
        <dl>{METRICS.map(({ id, label, definition }) =>
          <div key={id}><dt>{label}</dt><dd>{definition}</dd></div>)}</dl>
      </details>
      <div className="overview-middle">
        <section>
          <h2>Lead journey</h2>
          <p className="muted">Current stages of leads created in this period</p>
          <StageBar values={report.journey} />
        </section>
        <section>
          <h2>Agent vs. human</h2>
          <p className="muted">Recorded lead status changes</p>
          {changes ? <>
            <div className="split-bar" aria-hidden="true">
              <span style={{ width: `${agentShare}%` }} /><span style={{ width: `${100 - agentShare}%` }} />
            </div>
            <p className="row between"><span>AI agent · {agent} ({agentShare}%)</span>
              <span>Staff · {staff} ({100 - agentShare}%)</span></p>
          </> : <p className="muted">No status changes in this period.</p>}
        </section>
      </div>
      <div className={`overview-bottom${health ? " has-health" : ""}`}>
        <section>
          <h2>Leads by source</h2>
          {report.sources.length === 0 ? <p className="muted">No leads in this period.</p> :
            <ul className="source-bars">{report.sources.map(({ label, count }) => (
              <li key={label}>
                <span>{label === "whatsapp" ? "WhatsApp" : label}</span><b>{count}</b>
                <meter min={0} max={sourceTotal} value={count} aria-label={`Share of new leads from ${label}`} />
              </li>
            ))}</ul>}
        </section>
        <section>
          <h2>Team leaderboard</h2>
          <p className="muted">Current workload · Orders in this period</p>
          <table className="stack">
            <thead><tr><th>Member</th><th>Open</th><th>Handovers</th><th>Orders</th><th>Value</th></tr></thead>
            <tbody>{report.team.map((person) => (
              <tr key={person.name}>
                <th scope="row">{person.name}</th>
                <td data-label="Open">{person.open_leads}</td>
                <td data-label="Handovers"><span className={`pill ${person.handovers ? "bad" : "quiet"}`}>{person.handovers}</span></td>
                <td data-label="Orders">{person.orders}</td>
                <td data-label="Value">{money(person.order_value)}</td>
              </tr>
            ))}</tbody>
          </table>
        </section>
        {health && <section>
          <h2>System health</h2>
          <dl className="health-list">
            <div><dt>Queue</dt><dd>{health.queue}</dd></div>
            <div><dt>Dead letters</dt><dd>{health.dead}</dd></div>
            <div><dt>Outbound</dt><dd>
              <span className={`pill ${health.engaged_scopes.length ? "bad" : "quiet"}`}>
                {!health.outbound_enabled ? "Off in config" : health.engaged_scopes.includes("global") ? "Stopped" :
                  health.engaged_scopes.length ? "Channel stopped" : "Not stopped"}
              </span>
            </dd></div>
          </dl>
          <Link href="/operations#health">Open operations</Link>
        </section>}
      </div>
    </>
  );
}
