# Lead generation and channel simulator

## First simulator: WhatsApp

WhatsApp is the first conversation channel ([FND-PLT-10](../specs/Foundation_Stories.md)). This simulator models the [WhatsApp Cloud API](https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-phone-number/message-api) subset needed for an enquiry, a business reply, and delivery tracking. It never sends real messages.

### Run locally

With Node.js 24 or newer, run from the repository root:

```powershell
Set-Location simulator
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:4174> and choose **WhatsApp Business**. Set `$env:SIM_PORT` before startup to override the port. Use only synthetic data or redacted fixtures. The simulator binds to `127.0.0.1`, refuses production mode, and sends callbacks only to numeric loopback URLs without following redirects. Settings, messages and recent webhook history are held in memory and reset on restart. Changing the business identity also clears message history and active windows.

1. Open **Settings → Business configuration** to set the business account and phone IDs, test app secret, test access and verification tokens, callback URL, and approved template names/languages. Blank credential fields keep the current values. Defaults are `sim-app-secret`, `sim-access-token`, and `sim-verify-token`; do not use live credentials.
2. Use **Verify saved callback** to send Meta's `hub.mode`, `hub.verify_token`, and `hub.challenge` query parameters. The handler must return the challenge as plain text. You can also leave the callback blank and inspect events in the UI.
3. Send a synthetic enquiry. Choose text or a product photo, optionally enter a Meta ad ID, and use a backdated first message to test an expired conversation. The photo control accepts JPEG, PNG and WebP files up to 5 MB. **Offline demo only:** pick one of the bundled synthetic catalogue images to test an exact SHA-256 match; other images are not visually recognized. The uploaded file stays in the browser; only its filename, type, optional caption and SHA-256 fingerprint reach the local simulator. No photo is stored or sent to a model. Catalogue product references in replies also appear as local WhatsApp-style product cards with a shortcut to ask about the numbered item; these cards are a simulator presentation, not Meta product messages or a live WhatsApp catalogue. Configure the local client with the simulator's base URL and test bearer token, preserving the Graph API path. For example, after the default prospect has sent a recent enquiry:

   ```powershell
   Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:4174/v23.0/100000000000002/messages' `
     -Headers @{ Authorization = 'Bearer sim-access-token' } -ContentType 'application/json' `
     -Body '{"messaging_product":"whatsapp","to":"12025550123","type":"text","text":{"body":"Thanks for your enquiry!"}}'
   ```

4. Open **Settings → Webhook history** to replay an event or emit `sent`, `delivered`, `read` or `failed` for a reply. Statuses are manual by default; set **Automatic delivery updates** to On (or `SIM_AUTO_STATUS=1`) for automatic progression. Both panes refresh every two seconds. Use Business configuration to delay callbacks or inject `429`/`503` errors.

### Testing a handoff

Start the backend and simulator in separate terminals with [run.ps1](../scripts/run.ps1) and [simulator.ps1](../scripts/simulator.ps1). Restart both after updating the code. Use the local backend with the simulator, worker and WhatsApp outbound enabled. **Sample scenarios** open a separate scripted demo and never affect live tests.

1. Choose a customer or **Add new prospect**. Names, numbers and optional first-message ad IDs persist in the ignored `simulator/data/prospects.json` file. Both panes follow that number. Only the simulator's recent messages are displayed; backend records have their own lifetime.
2. Send “I want to talk to a real person” on the left. Use the three-dot menu for ad ID, message age or an image media ID. Attachments are downloadable in both panes for this tab's lifetime; the backend receives a text reference, not the file bytes.
3. On the right choose **+ Sign in** and sign in with a staff account from the sales portal's **Users** page (a new account sets its own password first). The page encrypts the username and password with the backend's one-time key before sending them, and the simulator server keeps the session cookie; the page never sees it. Sign in a salesperson and a manager to switch between them with the chips, and **Sign out** when done. Restarting the simulator or changing the webhook signs everyone out. Send a reply to take over. The backend enforces assignment, availability and contact policy. Customer-side author labels are off by default.
4. During working hours, send another customer message to see the agent stay silent. Set a 30-minute meeting and send again to see the agent cover. Return to the working schedule. Presence changes apply to that staff member across local chats. The centre panel shows backend ownership and audit events.

### Connect it to the backend

`scripts\simulator.ps1` starts the simulator with the backend's local settings, so the webhook URL (`http://127.0.0.1:8000/webhooks/whatsapp`), app secret, verify token and access token already match `backend\.env`. To run it by hand, set these before `npm start`; all are optional and used only as initial values:

| Variable | Purpose |
|---|---|
| `SIM_WEBHOOK_URL` | Local callback URL (must be loopback). |
| `SIM_APP_SECRET` | Key for the `X-Hub-Signature-256` signature. |
| `SIM_VERIFY_TOKEN` | Expected `hub.verify_token` for the verification handshake. |
| `SIM_ACCESS_TOKEN` | Bearer token the backend must send to the messages endpoint. |
| `SIM_AUTO_STATUS` | `1` to emit `sent`, `delivered` and `read` automatically. |
| `SIM_TEMPLATES` | Space-separated approved `template/language` entries, for example `hello_world/en_US cart_reminder/en cart_reminder/hi`. `scripts\simulator.ps1` fills this from the backend's `templates.json`. Templates can be sent without an open 24-hour window; free text cannot. |

Without a webhook URL the UI shows "No webhook configured. Event saved for replay.": the simulator has nowhere to deliver events, so it keeps them for replay.

### Contract and extension points

- `POST /v{version}/{phone-number-id}/messages` accepts outbound text, approved templates (e.g. `hello_world/en_US`), and requests to mark a simulated inbound message as read. Free-form text requires a prospect message within 24 hours; accepted sends return `wamid` IDs. The version segment is accepted syntactically, not used to select a version-specific implementation.
- [Inbound and status webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages) carry the `whatsapp_business_account` envelope and `X-Hub-Signature-256` (`sha256=` followed by the HMAC of the raw body). Click-to-WhatsApp messages include `referral` metadata. Local control routes under `/sim/whatsapp/` are simulator-only.
- The image-matching demo fingerprints only the bundled exact synthetic samples. It does not recognize arbitrary photos, download WhatsApp media, or provide production image recognition. A live image-recognition workflow needs authenticated media download, content validation and a vision model grounded against the approved catalogue.
- This is not full Graph API parity: media is referenced, not served; templates are allowlisted, not rendered or administered through Graph; delivery, review, opt-in and production policy are not managed by Meta here. The backend must still enforce its own consent and outreach policy. A live backend adapter and shared live contract verification are separate work.

Run `npm test` to compile TypeScript and exercise the HTTP contract and signed callbacks against a local receiver.

### Structure and adding a channel

```text
simulator/
  src/
    index.ts                 entry point (loopback only, refuses NODE_ENV=production)
    server.ts                channel-agnostic host: security checks, static UI, routing
    core/http.ts             shared JSON parsing, validation and HttpError
    core/webhooks.ts         shared loopback callback delivery, HMAC signing, verification
    providers/types.ts       ChannelProvider contract
    providers/registry.ts    list of enabled providers
    providers/whatsapp/      WhatsApp payloads, errors, rules and state
  public/
    index.html, launcher.js  channel picker (reads GET /sim/providers)
    style.css                shared styles
    whatsapp/                WhatsApp configuration and test UI
  test/                      contract tests (node --test)
```

The host serves `public/` and routes requests. It owns no channel rules. Each provider implements [`ChannelProvider`](./src/providers/types.ts):

- `id`, `name` and `description` appear in the launcher; `id` also sets the UI folder (`public/<id>/`) and the control routes (`/sim/<id>/<action>`).
- `handleControl` handles simulator-only actions such as configuration, prospect input, statuses and replay.
- `ownsApiPath` and `handleApi` emulate the platform's public API. `apiError` formats errors in that platform's style, for example a Graph `OAuthException`.

To add a channel such as Instagram or email:

1. Create `src/providers/<id>/provider.ts`, return a `ChannelProvider`, and keep its state in memory inside the factory.
2. Reuse `core/http.ts` for input validation and `core/webhooks.ts` for signed loopback callbacks. Don't copy WhatsApp behavior.
3. Register the provider in `src/providers/registry.ts`.
4. Add `public/<id>/index.html` and its script. The launcher lists the provider automatically.
5. Add `test/<id>.test.js` for the API contract.

API paths must not overlap. WhatsApp currently claims every `/v{major}.{minor}/` path. If you add another Graph API provider, such as Instagram or Messenger, narrow `ownsApiPath` to the configured IDs or move shared Graph routing into a common provider.

### Delivery and handoff test

Use a new synthetic prospect. The live simulator writes to the configured backend.

1. Send `I need 2 cushion covers, how many shipping days for Guwahati, by Diwali?` Check for sizes, a 4-6 working day estimate and no guaranteed date.
2. Choose `2`. With the sample catalogue, two 50 x 50 sets cost ₹1,998 and delivery is free. The choice is a size, not a new quantity.
3. Send `Asha`, then `Rao`, then `I was sending you my full name`. The agent should acknowledge Asha Rao, not save the clarification as an address.
4. Ask `Can you deliver in 2 days?` A PIN alone must not produce an order summary. Reply `YES` to the offer of help and check the salesperson pane for handoff. The order remains a draft.
5. To test standard delivery instead, reply `NO` to the offer, give a full address and six-digit PIN, and inspect the summary. Only confirm with a separate `YES` if you intend to create a test order.

## Lead sources in the requirements

This list describes intended scope, not available integrations. See [Lead capture and ingestion](../specs/AI_Sales_Agent_Requirements.md#51-lead-capture-and-ingestion) for the requirements and phases.

| Phase | Source or tool | How a lead arrives |
| --- | --- | --- |
| Pilot | WhatsApp Business Platform | A prospect sends a message directly or starts a chat from a link, QR code or Meta click-to-WhatsApp ad. |
| Pilot | Instagram | A prospect sends a direct message to an eligible business account. |
| Pilot | Meta Ads (Facebook and Instagram) | A prospect submits a Meta Instant Form or starts a WhatsApp chat from a click-to-WhatsApp ad. These are separate capture paths. |
| Pilot | Google Ads | A prospect submits a Google Ads lead form; capture campaign attribution when available. |
| Later | Website forms | A prospect submits a contact, quote or demo request on a website or landing page. |
| Later | Email (e.g., Gmail or Microsoft 365) | A prospect sends an enquiry to a sales or shared inbox. |
| Later | Phone and cloud telephony (e.g., Twilio or Exotel) | An inbound call starts an enquiry; a missed call creates a callback lead, not a completed conversation. |
| Later | Existing CRM or lead database (e.g., HubSpot, Salesforce, Zoho CRM or Dynamics 365) | A controlled import brings existing records into the system. Imported contacts are not new enquiries. |

## Other tools and channels to evaluate

These are examples for future evaluation, not committed integrations or additional simulators.

| Category | Example tools and capture routes |
| --- | --- |
| Messaging and live chat | Messenger, Telegram, SMS/RCS, LINE, WeChat, or a website chat widget such as Intercom or Tidio. |
| Paid social and search | LinkedIn Lead Gen Forms, TikTok Instant Forms, or Microsoft Ads campaigns that send prospects to a landing page. |
| Organic search and social | Google Business Profile, search results, social posts and creator links that refer prospects to a form, phone number or chat. |
| Forms, content and bookings | Typeform, Jotform, Google Forms, newsletter signups, gated downloads, and Calendly or Microsoft Bookings for demo requests. |
| Events and offline | Eventbrite, Zoom Webinars, trade-show registrations, in-store signups, and QR codes on printed material. |
| E-commerce and product signups | Shopify or WooCommerce quote requests and explicit opt-ins, app registrations, and trial signups. |
| Referrals, partners and marketplaces | Referral links, partner-submitted enquiries, marketplace messages, and local directory listings. |
| B2B prospecting and enrichment | LinkedIn Sales Navigator, Apollo or ZoomInfo for sales research. A researched or enriched contact is not an inbound enquiry or evidence of consent. |
| Integration and imports | Zapier, Make, n8n, or reviewed CSV imports can relay records from approved sources; preserve the original acquisition source. |

Record the acquisition source separately from the conversation channel. For example, a Meta ad that opens a WhatsApp chat has `Meta Ads` as the acquisition source and `WhatsApp` as the conversation channel. Before enabling a new route, verify attribution, duplicate delivery and failure handling; use authorized APIs or controlled imports, and respect consent, opt-outs and platform rules before outreach.
