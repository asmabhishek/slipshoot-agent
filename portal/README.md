# Portal

Next.js portal for local development (FND-PLT-9, slice 6). There is **no sign-in yet** (FND-SEC-1/2), so it only works against a local backend with `SALESAGENT_ENV=local`.

```powershell
scripts\run.ps1      # backend on http://127.0.0.1:8000
scripts\portal.ps1   # portal on http://127.0.0.1:3000 (add -Port 3100 if 3000 is taken)
```

## Who sees what

**Viewing as** in the top bar switches between stand-in users. The choice is remembered in the browser and sent as `X-Local-User`; the backend enforces the role. It is impersonation, not sign-in.

| Page | Admin | Manager | Salesperson |
|---|---|---|---|
| Dashboard `/` | team overview, health and assignment | team overview and assignment | My Day |
| Leads `/leads` | all, can assign | all, can assign | own and unassigned; changes own only |
| Identity review `/leads/review` | yes | yes | no |
| Operations `/operations` | yes | no | no |
| Business profile `/profile` | yes | no | no |

## Team overview

- **Today** starts at midnight in the business timezone. **7 days** and **30 days** are rolling periods. KPI changes compare the immediately preceding equal-length window; each sparkline uses 12 equal slices of the selected window.
- **New leads** counts intake; **Contacted** counts distinct leads entering that status. **Confirmed orders** and **Order value** use order confirmation time and include delivery charges, not collected payments. **Conversion** is the share of the intake cohort with a confirmed order as of the refresh. **First response** is the median time from first inbound to first successful agent reply for the intake cohort, not a measure of reply quality.
- **Lead journey** is the current stage mix of the intake cohort, not a drop-off funnel. **Agent vs. human** counts actual lead status transitions, not messages. **Leads by source** groups by the recorded first channel until more attribution is tracked. The leaderboard uses current assignees and open workload, with orders in the selected window. System health is live and admin-only.
- The activity strip links to recent catch-up entries. The team action and assignment queues stay available below the report regardless of the period.

## My Day

**Focus now** links to the action queue, incoming enquiries waiting for a manager, and the catch-up feed. The salesperson also sees personal open leads, confirmed orders in the last seven days, confirmed order value this business month, their current pipeline and recent assigned conversations. No quota, hot score or overdue staff follow-up is inferred from missing data.

- **Do this next.** Assigned customers who need a person, most urgent first: they asked for a person, a reply did not reach them, the agent has not answered, they have not answered, or they were interested and went quiet. Each card gives the reason, its age and the next step. **Mark done** closes a request for a person; a note or status change clears the others.
- **Customers approaching.** Open customers no salesperson has. A salesperson can read the chat; only a manager or admin assigns the customer (FR-LEAD-8). The browser tab title shows the number waiting.
- **While you were away.** What the agent did for each customer since the person last pressed **I'm caught up** (the last 7 days on a first visit): messages, replies, reminders, status changes and orders.

The page refreshes every 5 seconds. The layout has a side menu on wide screens and a menu button below 64rem, in light and dark.

## Operations and other pages

- **Conversations and transcripts.** Phone numbers are masked (`******3210`); conversations are opened by id, never by phone number.
- **Confirmed orders** with lines, delivery fee and the pay-on-delivery note.
- **Queue and failures.** Job counts, dead letters with their last error, and quarantined webhook events. Dead jobs can be replayed one by one or all at once. Authentic but malformed events can be replayed after a parser fix; events with a bad signature were never stored, so they cannot be replayed.
- **Kill switches** for all sending (`global`) or one channel (`channel:whatsapp`). A switch can only stop sending: configuration still decides what may ever be sent. Inbound messages keep being captured. Replies denied while a switch is on are not sent later; replay does not cover them.
- **Cart follow-ups.** Counts of scheduled, sent and not-sent reminders, then the reminders still waiting (soonest first) followed by what happened to the rest, each with the customer and a plain-language reason (for example "the daily reminder limit was reached"). Plans replaced because the customer wrote again are hidden behind a "Show replaced" checkbox, since a chatty customer creates many. The cadence, contact hours and the rules approver are shown above the list. Reminders appear in transcripts labelled "agent reminder".
- **Consent evidence** under each transcript: what permission exists for the customer, for which purpose, and the pointer to the evidence.
- **Audit trail** of the latest actions (kill switches, replays, order confirmations, denied sends, opt-outs, profile saves and restores).
- **Business profile** (`/profile`). Edits the one profile shared by WhatsApp, incoming calls and future providers: identity, voice and tone, languages, greeting, opening hours, hand over to a person, policy text and per-channel overrides. Text fields switch language with the tabs at the top. Saving shows every validation problem at once and any warnings (for example policy text that disagrees with the catalogue's delivery fee). The version history can restore an earlier version as a new one. When a Foundry project is configured, a banner shows the voice agent warming up after each save, then ready with its version, or failed with a retry button.
- **Leads** (`/leads`). One list of every lead with tabs (All, Open, Confirmed, Rejected, Opted out) and counts, plus filters for status, where the lead came from, the channel in use, salesperson, date added and a name or phone-digits search. Choosing a lead shows its status history and other leads for the same customer; the chat, open requests for a person, and staff can change the status or add a note. Managers and the admin assign a salesperson. Repeat messages on the same channel continue an active lead; after a closed lead, the next message creates a new lead under the same customer.
- **Identity review** (`/leads/review`, linked from the Leads page). Exact matches between distinct records are suggestions for staff review, not automatic merges. Staff can confirm a match or keep the records separate; only confirmed customer links share cross-channel context. Customer merges can be split later, with the original lead and identity ownership restored.

## How it talks to the backend

The browser only calls the portal's own origin. The route handler `app/api/backend/[...path]/route.ts` forwards `/api/backend/auth/*` to `${BACKEND_URL}/api/auth/*` and everything else to `${BACKEND_URL}${BACKEND_API_PREFIX}/*` (defaults `http://127.0.0.1:8000` and `/api/staff`), so the backend needs no CORS. Only the `salesagent_session` cookie and the `X-Salesagent-Request` anti-forgery header are forwarded; the backend's `Set-Cookie` is relayed back. Staff sign in with built-in accounts (PROD-07): the sign-in form seals the username and password with the backend's one-time RSA-OAEP key, so only ciphertext leaves the browser, and the session cookie is HttpOnly and SameSite=strict (and `Secure` outside local).

Next.js telemetry is disabled in `scripts\portal.ps1`. TypeScript is pinned to 5.9 because Next.js type-checks through the TypeScript JavaScript API.
