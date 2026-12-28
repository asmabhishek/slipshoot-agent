import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWhatsApp } from "../dist/providers/whatsapp/provider.js";
import { test } from "node:test";
import { createSimulator } from "../dist/server.js";
import { createProviders } from "../dist/providers/registry.js";

const phone = "12025550123";
const token = "Bearer sim-access-token";
const sendPath = "/v23.0/100000000000002/messages";
const prospect = { from: phone, name: "Test Prospect", content: "Test enquiry", type: "text", ageHours: 0, adId: "" };

async function start(t, server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject).listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  return `http://127.0.0.1:${server.address().port}`;
}

async function fixture(t) {
  const url = await start(t, createSimulator());
  const request = (path, data, headers) => fetch(`${url}${path}`, data === undefined ? { headers } : {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(data),
  });
  const control = (action, data) => request(`/sim/whatsapp/${action}`, data);
  const state = async () => (await control("state")).json();
  const configure = async (changes) => control("config", { ...(await state()).config,
    appSecret: "", accessToken: "", verifyToken: "", ...changes });
  const send = (body, authorization = token) => request(sendPath,
    { messaging_product: "whatsapp", to: phone, ...body }, { Authorization: authorization });
  return { url, request, control, state, configure, send };
}

function eventValue(payload) {
  assert.equal(payload.object, "whatsapp_business_account");
  assert.equal(payload.entry[0].id, "100000000000001");
  const change = payload.entry[0].changes[0];
  assert.equal(change.field, "messages");
  assert.equal(change.value.metadata.phone_number_id, "100000000000002");
  return change.value;
}

test("prospects survive a restart, reject duplicate numbers and do not persist chats", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "sim-prospects-"));
  t.after(() => rmSync(directory, { recursive: true }));
  const launch = () => start(t, createSimulator([createWhatsApp({}, join(directory, "contacts.json"))]));
  const url = await launch();
  const post = (action, body) => fetch(`${url}/sim/whatsapp/${action}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const saved = { phone: "12025550129", name: "Test customer", adId: "777" };
  assert.equal((await post("prospect", saved)).status, 201);
  assert.equal((await post("prospect", { ...saved, phone: `+${saved.phone}` })).status, 409);
  assert.equal((await post("prospect", { ...saved, phone: "invalid" })).status, 400);
  await post("inbound", { ...prospect, from: saved.phone });
  const state = await (await fetch(`${await launch()}/sim/whatsapp/state`)).json();
  assert.deepEqual(state.prospects.at(-1), saved);
  assert.deepEqual(state.conversations, []);
});

test("verifies a local callback, signs inbound ad referrals, and replays the exact bytes", async (t) => {
  const messages = [];
  const callback = await start(t, createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method === "GET") {
      if (url.searchParams.get("hub.mode") === "subscribe" &&
          url.searchParams.get("hub.verify_token") === "test-verify") {
        res.end(url.searchParams.get("hub.challenge"));
      } else res.writeHead(403).end();
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    messages.push({ raw: Buffer.concat(chunks), signature: req.headers["x-hub-signature-256"] });
    res.writeHead(204).end();
  }));
  const { configure, control, send, state } = await fixture(t);
  assert.equal((await configure({ webhook: `${callback}/hooks`, appSecret: "test-secret", verifyToken: "test-verify" })).status, 200);
  assert.deepEqual(await (await control("verify", {})).json(), { verified: true });

  const event = await (await control("inbound", { ...prospect, adId: "12345", content: "Price? नमस्ते" })).json();
  assert.equal(event.delivery.ok, true);
  assert.equal((await (await control("replay", { id: event.id })).json()).delivery.ok, true);
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[0], messages[1]);
  const { raw, signature } = messages[0];
  assert.equal(signature, `sha256=${createHmac("sha256", "test-secret").update(raw).digest("hex")}`);
  const value = eventValue(JSON.parse(raw.toString()));
  const message = value.messages[0];
  assert.equal(value.contacts[0].wa_id, phone);
  assert.match(message.id, /^wamid\./);
  assert.equal(message.text.body, "Price? नमस्ते");
  assert.equal(message.referral.source_id, "12345");
  assert.equal(message.referral.source_type, "ad");
  assert.deepEqual(await (await send({ status: "read", message_id: message.id })).json(), { success: true });
  assert.deepEqual((await state()).readInboundIds, [message.id]);
});

test("gates text on a 24-hour window and accepts only configured template languages", async (t) => {
  const { control, send } = await fixture(t);
  const text = { type: "text", text: { body: "Test reply" } };
  const wrongToken = await send(text, "Bearer wrong");
  assert.equal(wrongToken.status, 401);
  assert.equal((await wrongToken.json()).error.code, 190);

  const expired = await (await control("inbound", { ...prospect, ageHours: 24 })).json();
  assert.equal(expired.delivery.ok, false);
  const blocked = await send(text);
  assert.equal(blocked.status, 400);
  assert.equal((await blocked.json()).error.code, 131047);
  const template = { type: "template", template: { name: "hello_world", language: { code: "en_US" } } };
  const missing = await send({ ...template, template: { ...template.template, language: { code: "hi" } } });
  assert.equal((await missing.json()).error.code, 132001);
  const approved = await (await send(template)).json();
  assert.equal(approved.messages[0].message_status, "accepted");

  const image = await (await control("inbound", { ...prospect, type: "image", content: "test-media" })).json();
  assert.equal(eventValue(JSON.parse(image.body)).messages[0].image.id, "test-media");
  await control("replay", { id: expired.id });
  const sent = await send(text);
  assert.equal(sent.status, 200);
  const payload = await sent.json();
  assert.deepEqual(payload.contacts, [{ input: phone, wa_id: phone }]);
  assert.match(payload.messages[0].id, /^wamid\./);
});

test("sends a bounded synthetic image fingerprint and optional caption in the signed webhook", async (t) => {
  const messages = [];
  const callback = await start(t, createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    messages.push(JSON.parse(Buffer.concat(chunks).toString()));
    res.writeHead(200).end();
  }));
  const { configure, control } = await fixture(t);
  assert.equal((await configure({ webhook: `${callback}/hooks` })).status, 200);
  const sha256 = "BXFmCrfxBpj5emUW2K9hXb18hlIcKnarGhzi30DpCBs=";
  const event = await control("inbound", {
    ...prospect,
    type: "image",
    content: "DEC-VASE-01.png",
    mimeType: "image/png",
    sha256,
    caption: "I like this vase",
  });
  assert.equal(event.status, 200);
  const message = eventValue(messages[0]).messages[0];
  assert.equal(message.type, "image");
  assert.equal(message.image.sha256, sha256);
  assert.equal(message.image.mime_type, "image/png");
  assert.equal(message.image.caption, "I like this vase");
  assert.match(message.image.id, /^media\./);
  assert.equal((await control("inbound", { ...prospect, type: "image", content: "fake.png",
    mimeType: "image/png", sha256: "not-a-fingerprint" })).status, 400);
  assert.equal((await control("inbound", { ...prospect, type: "image", content: "fake.svg",
    mimeType: "image/svg+xml", sha256 })).status, 400);
});

test("emits independently ordered statuses and returns injected send errors without accepting messages", async (t) => {
  const { control, configure, send, state } = await fixture(t);
  const template = { type: "template", template: { name: "hello_world", language: { code: "en_US" } } };
  const sent = await (await send(template)).json();
  const id = sent.messages[0].id;
  for (const status of ["read", "delivered", "failed"]) {
    const event = await (await control("status", { id, status })).json();
    const entry = eventValue(JSON.parse(event.body)).statuses[0];
    assert.equal(entry.id, id);
    assert.equal(entry.status, status);
    assert.equal(entry.recipient_id, phone);
    if (status === "failed") assert.equal(entry.errors[0].code, 131026);
  }
  for (const [status, code] of [[429, 130429], [503, 2]]) {
    assert.equal((await configure({ failure: status })).status, 200);
    const injected = await send(template);
    assert.equal(injected.status, status);
    assert.equal((await injected.json()).error.code, code);
  }
  assert.equal((await state()).sent.length, 1);
});

test("lists registered channels, serves their UIs, and threads messages per prospect", async (t) => {
  const { url, control, request, send, state } = await fixture(t);
  assert.deepEqual(await (await request("/sim/providers")).json(), [{ id: "whatsapp", name: "WhatsApp Business",
    description: "Cloud API messages endpoint, signed webhooks, templates and the 24-hour window.", ui: "/whatsapp/" }]);
  for (const path of ["/", "/launcher.js", "/style.css", "/whatsapp/", "/whatsapp/app.js",
    "/whatsapp/sample-images/DEC-VASE-01.png"]) {
    assert.equal((await fetch(`${url}${path}`)).status, 200, path);
  }
  const sampleImage = await (await fetch(`${url}/whatsapp/sample-images/DEC-VASE-01.png`)).arrayBuffer();
  assert.deepEqual([...new Uint8Array(sampleImage).slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal((await request("/sim/unknown/state")).status, 404);

  const inbound = await (await control("inbound", { ...prospect, adId: "777" })).json();
  const inboundId = JSON.parse(inbound.body).entry[0].changes[0].value.messages[0].id;
  const reply = (await (await send({ type: "text", text: { body: "Hello" } })).json()).messages[0].id;
  await control("status", { id: reply, status: "delivered" });
  const [thread] = (await state()).conversations;
  assert.equal(thread.contact, phone);
  assert.equal(thread.windowOpen, true);
  assert.deepEqual(thread.messages.map(({ id, direction, status }) => [id, direction, status]),
    [[inboundId, "inbound", "received"], [reply, "outbound", "delivered"]]);
});

test("adds simulator product cards for catalogue items cited in replies", async (t) => {
  const { control, send, state } = await fixture(t);
  await control("inbound", {
    ...prospect,
    type: "image",
    content: "DEC-VASE-01.png",
    mimeType: "image/png",
    sha256: "BXFmCrfxBpj5emUW2K9hXb18hlIcKnarGhzi30DpCBs=",
  });
  const reply = [
    "This exact synthetic sample image matches catalogue items:",
    "1. Terra Handcrafted Ceramic Vase - ₹649 [DEC-VASE-01]",
    "2. Macramé Hanging Planter (Set of 2) - ₹899 [DEC-PLNT-01]",
    "Reply with a number for details.",
  ].join("\n");
  assert.equal((await send({ type: "text", text: { body: reply } })).status, 200);
  const thread = (await state()).conversations.find(({ contact }) => contact === phone);
  assert.deepEqual(thread.messages[1].products, [
    { number: 1, name: "Terra Handcrafted Ceramic Vase", price: "₹649", productId: "DEC-VASE-01" },
    { number: 2, name: "Macramé Hanging Planter (Set of 2)", price: "₹899", productId: "DEC-PLNT-01" },
  ]);
});

test("starts from environment defaults and can send statuses automatically", async (t) => {
  const received = [];
  const callback = await start(t, createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push(JSON.parse(Buffer.concat(chunks).toString()));
    res.writeHead(200).end();
  }));
  const url = await start(t, createSimulator(createProviders({
    SIM_WEBHOOK_URL: `${callback}/hooks`, SIM_APP_SECRET: "env-secret", SIM_ACCESS_TOKEN: "env-token", SIM_AUTO_STATUS: "1",
    SIM_TEMPLATES: "hello_world/en_US cart_reminder/en cart_reminder/hi",
  })));
  const settings = (await (await fetch(`${url}/sim/whatsapp/state`)).json()).config;
  assert.equal(settings.webhook, `${callback}/hooks`);
  assert.equal(settings.autoStatus, 1);
  assert.equal(settings.appSecret, undefined);

  await fetch(`${url}/sim/whatsapp/inbound`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(prospect) });
  const reply = await fetch(`${url}${sendPath}`, { method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer env-token" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: phone, type: "text", text: { body: "Hello" } }) });
  assert.equal(reply.status, 200);
  for (let i = 0; i < 50 && received.length < 4; i++) await new Promise((resolve) => setTimeout(resolve, 20));
  const statuses = received.flatMap((payload) => eventValue(payload).statuses ?? []).map(({ status }) => status);
  assert.deepEqual(statuses, ["sent", "delivered", "read"]);
});

test("takes approved templates from the environment and sends them without an open window", async (t) => {
  const url = await start(t, createSimulator(createProviders({
    SIM_ACCESS_TOKEN: "env-token", SIM_TEMPLATES: "hello_world/en_US cart_reminder/en cart_reminder/hi",
  })));
  const settings = (await (await fetch(`${url}/sim/whatsapp/state`)).json()).config;
  assert.equal(settings.templates, "hello_world/en_US cart_reminder/en cart_reminder/hi");

  const template = (language) => ({ messaging_product: "whatsapp", to: phone, type: "template",
    template: { name: "cart_reminder", language: { code: language },
      components: [{ type: "body", parameters: [{ type: "text", text: "Asha" }] }] } });
  const post = (body) => fetch(`${url}${sendPath}`, { method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer env-token" }, body: JSON.stringify(body) });
  // No prospect has written, so there is no 24-hour window: only a template can go out.
  assert.equal((await post(template("hi"))).status, 200);
  assert.equal((await post(template("fr"))).status, 400);
  assert.equal((await post({ messaging_product: "whatsapp", to: phone, type: "text", text: { body: "hi" } })).status, 400);
  assert.throws(() => createProviders({ SIM_TEMPLATES: "Not A Template" }), /SIM_TEMPLATES/);
});

test("refuses external callbacks, does not follow redirects, and blocks cross-origin controls", async (t) => {
  const { configure, control, request } = await fixture(t);
  assert.equal((await configure({ webhook: "https://example.com/test" })).status, 400);
  assert.equal((await request("/sim/whatsapp/state", undefined, { Origin: "https://example.com" })).status, 403);
  let followed = false;
  const callback = await start(t, createServer((req, res) => {
    if (req.url.startsWith("/redirect")) res.writeHead(307, { Location: "/followed" }).end();
    else {
      followed = true;
      res.writeHead(200).end();
    }
  }));
  assert.equal((await configure({ webhook: `${callback}/redirect` })).status, 200);
  assert.equal((await control("verify", {})).status, 502);
  assert.deepEqual((await (await control("inbound", prospect)).json()).delivery,
    { ok: false, detail: "Callback returned HTTP 307." });
  assert.equal(followed, false);
});

test("signs the sales pane in with a sealed envelope and keeps the session cookie on the server", async (t) => {
  const seen = [];
  let valid = "s3cret-token";
  const backend = await start(t, createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    seen.push({ method: req.method, url: req.url, body, cookie: req.headers.cookie,
      request: req.headers["x-salesagent-request"], local: req.headers["x-local-user"] ?? req.headers["x-local-admin"] });
    const reply = (status, data, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers }).end(JSON.stringify(data));
    };
    const me = { id: "riya", name: "Riya", role: "sales", must_change_password: false };
    if (req.url === "/api/auth/challenge") return reply(200, { nonce: "n1", public_key: "spki", algorithm: "RSA-OAEP-256" });
    if (req.url === "/api/auth/login") {
      return reply(200, me, { "Set-Cookie": `salesagent_session=${valid}; HttpOnly; Path=/; SameSite=strict` });
    }
    if (req.headers.cookie !== `salesagent_session=${valid}`) return reply(401, { detail: "Sign in required" });
    if (req.url === "/api/auth/logout") return res.writeHead(204).end();
    if (req.url === "/api/staff/me/presence") return reply(200, { available: true });
    return reply(404, { detail: "Not found" });
  }));
  const { configure, control } = await fixture(t);
  await configure({ webhook: `${backend}/webhooks/whatsapp` });
  const staff = async (data) => {
    const response = await control("staff", data);
    return { status: response.status, cookie: response.headers.get("set-cookie"), body: await response.json() };
  };

  assert.equal((await staff({ op: "meeting", user: "riya", minutes: 30 })).status, 401);
  assert.equal((await staff({ op: "challenge" })).body.nonce, "n1");
  const login = await staff({ op: "login", nonce: "n1", ciphertext: "sealed-bytes" });
  assert.equal(login.status, 200);
  assert.equal(login.cookie, null);
  assert.doesNotMatch(JSON.stringify(login.body), /s3cret/);
  const relayed = seen.find((entry) => entry.url === "/api/auth/login");
  assert.deepEqual(relayed.body, { nonce: "n1", ciphertext: "sealed-bytes" });
  assert.equal(relayed.request, "1");
  assert.deepEqual((await staff({ op: "users" })).body.map((u) => u.id), ["riya"]);

  assert.equal((await staff({ op: "meeting", user: "riya", minutes: 30 })).status, 200);
  const presence = seen.findLast((entry) => entry.url === "/api/staff/me/presence");
  assert.equal(presence.method, "PUT");
  assert.equal(presence.cookie, "salesagent_session=s3cret-token");
  assert.ok(seen.every((entry) => entry.local === undefined && !entry.url.startsWith("/local/")));

  valid = "rotated";
  assert.equal((await staff({ op: "meeting", user: "riya", minutes: 0 })).status, 401);
  assert.deepEqual((await staff({ op: "users" })).body, []);

  valid = "s3cret-token";
  await staff({ op: "login", nonce: "n2", ciphertext: "sealed-bytes" });
  assert.equal((await staff({ op: "logout", user: "riya" })).status, 200);
  assert.equal(seen.at(-1).url, "/api/auth/logout");
  assert.deepEqual((await staff({ op: "users" })).body, []);
});
