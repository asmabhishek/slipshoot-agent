import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError, json, object, readJson, string } from "../../core/http.js";
import { callbackUrl, deliverWebhook, verifyWebhook } from "../../core/webhooks.js";
import type { ChannelProvider } from "../types.js";

const windowMs = 24 * 60 * 60 * 1000;

function phone(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^\+?[1-9]\d{6,14}$/.test(value)) {
    throw new HttpError(400, `${field} must be a phone number with country code.`);
  }
  return value.replace(/^\+/, "");
}

function numericId(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^\d{1,32}$/.test(value)) {
    throw new HttpError(400, `${field} must contain only digits.`);
  }
  return value;
}

function timestamp(time: number): string {
  return String(Math.floor(time / 1000));
}

function imageFingerprint(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(value) ||
      Buffer.from(value, "base64").toString("base64") !== value) {
    throw new HttpError(400, "Image SHA-256 must be a base64-encoded 32-byte digest.");
  }
  return value;
}

function imageMimeType(value: unknown): string {
  if (value !== "image/jpeg" && value !== "image/png" && value !== "image/webp") {
    throw new HttpError(400, "Photo must be JPEG, PNG or WebP.");
  }
  return value;
}

function messageId(): string {
  return `wamid.${Buffer.from(randomUUID()).toString("base64")}`;
}

interface WebhookEvent {
  id: string;
  label: string;
  body: string;
  delivery: { ok: boolean; detail: string } | null;
}

interface ChatMessage {
  adId?: string;
  id: string;
  contact: string;
  direction: "inbound" | "outbound";
  summary: string;
  products?: ProductCard[];
  time: number;
  status: string;
}

interface ProductCard {
  number: number;
  name: string;
  price: string;
  productId: string;
}

function productCards(summary: string): ProductCard[] {
  const rows = summary.matchAll(
    /^\s*(\d+)\.\s*(.+?)\s+-\s*(₹[\d,]+)\s+\[(DEC-[A-Z0-9-]+)\]\s*$/gm,
  );
  return [...rows].map(([, number, name, price, productId]) => {
    if (number === undefined || name === undefined || price === undefined || productId === undefined) {
      throw new Error("Catalogue product reference is missing required fields.");
    }
    return { number: Number(number), name, price, productId };
  });
}

const apiPath = /^\/v\d+\.\d+\/(\d+)\/messages$/;

export interface WhatsAppDefaults {
  webhook: string;
  appSecret: string;
  accessToken: string;
  verifyToken: string;
  autoStatus: 0 | 1;
  templates: string;
}

function prospect(data: Record<string, unknown>) {
  return {
    phone: phone(data.phone, "prospect phone"),
    name: string(data.name, "prospect name").trim(),
    adId: data.adId === "" ? "" : numericId(data.adId, "Meta ad ID"),
  };
}

function loadProspects(path: string) {
  const entries: unknown = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : [
    { name: "Test Prospect", phone: "12025550123", adId: "" },
    { name: "Meera Kapoor", phone: "12025550124", adId: "" },
  ];
  if (!Array.isArray(entries) || !entries.length) throw new Error("Invalid simulator prospect list.");
  return entries.map((entry: unknown) => prospect(object(entry)));
}

const SESSION_COOKIE = "salesagent_session";

/** A staff member signed in to the sales pane; the session cookie never leaves this server. */
type StaffSession = { cookie: string; me: Record<string, unknown> };

/** The sealed `{nonce, ciphertext}` envelope the page encrypted with the backend's challenge key. */
function envelope(body: Record<string, unknown>) {
  return { nonce: string(body.nonce, "nonce", 64), ciphertext: string(body.ciphertext, "ciphertext", 1024) };
}

async function backend(webhook: string, path: string,
  options: { method?: string; data?: object | undefined; cookie?: string } = {}) {
  if (!webhook) throw new HttpError(400, "Configure the local backend webhook first.");
  const base = callbackUrl(webhook);
  if (base.pathname !== "/webhooks/whatsapp") throw new HttpError(400, "Not a sales backend webhook.");
  const response = await fetch(new URL(path, base), {
    method: options.method ?? "GET", redirect: "error", signal: AbortSignal.timeout(12000),
    headers: {
      "Content-Type": "application/json",
      "X-Salesagent-Request": "1",
      ...(options.cookie ? { Cookie: `${SESSION_COOKIE}=${options.cookie}` } : {}),
    },
    ...(options.data ? { body: JSON.stringify(options.data) } : {}),
  }).catch((error: unknown) => {
    if (!(error instanceof TypeError || error instanceof DOMException)) throw error;
    throw new HttpError(502, "Cannot reach the local sales backend. Check the webhook and backend process.");
  });
  const cookie = response.headers.getSetCookie()
    .map((header) => header.split(";", 1)[0] ?? "")
    .find((pair) => pair.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
  if (response.status === 204) return { result: null, cookie };
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new HttpError(502, "Expected JSON from the local sales backend.");
  }
  const result: unknown = await response.json();
  if (!response.ok) {
    const detail = object(result).detail;
    throw new HttpError(response.status, typeof detail === "string" ? detail : `Backend error ${response.status}`);
  }
  return { result, cookie };
}

export function createWhatsApp(defaults: Partial<WhatsAppDefaults> = {},
  file = fileURLToPath(new URL("../../../data/prospects.json", import.meta.url))): ChannelProvider {
  const prospects = loadProspects(file);
  let config = {
    accountId: "100000000000001",
    phoneNumberId: "100000000000002",
    displayNumber: "12025550100",
    webhook: "",
    appSecret: "sim-app-secret",
    accessToken: "sim-access-token",
    verifyToken: "sim-verify-token",
    templates: "hello_world/en_US",
    delayMs: 0,
    failure: 0,
    autoStatus: 0 as number,
    ...defaults,
  };
  const events = new Map<string, WebhookEvent>();
  const lastInbound = new Map<string, number>();
  const inbound = new Set<string>();
  const read = new Set<string>();
  const sent = new Map<string, { id: string; to: string; summary: string }>();
  const chat = new Map<string, ChatMessage>();
  const staffSessions = new Map<string, StaffSession>();

  function record(message: ChatMessage) {
    chat.set(message.id, message);
    if (chat.size > 500) {
      const oldest = chat.keys().next();
      if (!oldest.done) chat.delete(oldest.value);
    }
  }

  function conversations() {
    const threads = new Map<string, ChatMessage[]>();
    for (const message of chat.values()) {
      const thread = threads.get(message.contact) ?? [];
      thread.push(message);
      threads.set(message.contact, thread);
    }
    return [...threads].map(([contact, messages]) => {
      const last = lastInbound.get(contact);
      return {
        contact,
        windowOpen: last !== undefined && Date.now() - last < windowMs,
        messages: messages.sort((a, b) => a.time - b.time),
      };
    });
  }

  function settings() {
    const { appSecret, accessToken, verifyToken, ...visible } = config;
    return visible;
  }

  async function dispatch(event: WebhookEvent) {
    event.delivery = await deliverWebhook(config.webhook, config.appSecret, event.body, config.delayMs);
    return event;
  }

  async function emitStatus(message: { id: string; to: string }, status: string) {
    const entry = chat.get(message.id);
    if (entry) entry.status = status;
    const errors = status === "failed" ? {
      errors: [{ code: 131026, title: "Message undeliverable", message: "Message undeliverable",
        error_data: { details: "Synthetic delivery failure." } }],
    } : {};
    return publish(`Outbound ${status} to ${message.to}`, {
      statuses: [{ id: message.id, recipient_id: message.to, status, timestamp: timestamp(Date.now()), ...errors }],
    });
  }

  // Like the real platform, report sent -> delivered -> read without waiting for the tester.
  async function autoStatuses(message: { id: string; to: string }) {
    for (const status of ["sent", "delivered", "read"]) await emitStatus(message, status);
  }

  function publish(label: string, value: object) {
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [{
        id: config.accountId,
        changes: [{
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            metadata: { display_phone_number: config.displayNumber, phone_number_id: config.phoneNumberId },
            ...value,
          },
        }],
      }],
    });
    const event: WebhookEvent = { id: randomUUID(), label, body, delivery: null };
    events.set(event.id, event);
    if (events.size > 100) {
      const oldest = events.keys().next();
      if (!oldest.done) events.delete(oldest.value);
    }
    return dispatch(event);
  }

  async function handleControl(req: IncomingMessage, res: ServerResponse, action: string): Promise<boolean> {
    if (!["state", "config", "verify", "inbound", "status", "replay", "prospect", "staff"].includes(action)) return false;
    if (action === "state") {
      if (req.method !== "GET") throw new HttpError(405, "Use GET for simulator state.");
      json(res, 200, { config: settings(), prospects, sent: [...sent.values()].reverse(),
        events: [...events.values()].reverse(), readInboundIds: [...read], conversations: conversations() });
      return true;
    }
    if (req.method !== "POST") throw new HttpError(405, "Use POST for this simulator action.");
    const body = await readJson(req);
    switch (action) {
      case "prospect": {
        const entry = prospect(body);
        if (prospects.some((p) => p.phone === entry.phone)) throw new HttpError(409, "Phone already saved.");
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(`${file}.tmp`, JSON.stringify([...prospects, entry], null, 2));
        renameSync(`${file}.tmp`, file);
        prospects.push(entry);
        json(res, 201, entry);
        return true;
      }
      case "staff": {
        const { webhook } = config;
        if (body.op === "users") {
          json(res, 200, [...staffSessions.values()].map((session) => session.me));
          return true;
        }
        if (body.op === "challenge") {
          json(res, 200, (await backend(webhook, "/api/auth/challenge")).result);
          return true;
        }
        if (body.op === "login") {
          const { result, cookie } = await backend(webhook, "/api/auth/login", { method: "POST", data: envelope(body) });
          const me = object(result);
          if (!cookie || typeof me.id !== "string") throw new HttpError(502, "The sales backend did not start a session.");
          const previous = staffSessions.get(me.id);
          staffSessions.set(me.id, { cookie, me });
          if (previous) {
            await backend(webhook, "/api/auth/logout", { method: "POST", cookie: previous.cookie }).catch(() => undefined);
          }
          json(res, 200, me);
          return true;
        }
        const user = string(body.user, "staff ID");
        const session = staffSessions.get(user);
        if (!session) throw new HttpError(401, "Sign in to the sales pane first.");
        const call = async (path: string, method = "GET", data?: object) => {
          try {
            return (await backend(webhook, path, { method, data, cookie: session.cookie })).result;
          } catch (error) {
            if (error instanceof HttpError && error.status === 401) staffSessions.delete(user);
            throw error;
          }
        };
        const staffApi = (route: string, method = "GET", data?: object) => call(`/api/staff/${route}`, method, data);
        if (body.op === "logout") {
          staffSessions.delete(user);
          await call("/api/auth/logout", "POST").catch(() => undefined);
          json(res, 200, { ok: true });
          return true;
        }
        if (body.op === "password") {
          session.me = object(await call("/api/auth/password", "POST", envelope(body)));
          json(res, 200, session.me);
          return true;
        }
        if (body.op === "meeting") {
          if (body.minutes !== 0 && body.minutes !== 30) throw new HttpError(400, "Choose 0 or 30 minutes.");
          json(res, 200, await staffApi("me/presence", "PUT", { meeting_minutes: body.minutes }));
          return true;
        }
        const receipt = body.receipt ? chat.get(string(body.receipt, "receipt")) : undefined;
        if (body.receipt && receipt?.direction !== "inbound") throw new HttpError(400, "Unknown inbound receipt.");
        const lookup = receipt ? staffApi(`simulator/chat?message_id=${encodeURIComponent(receipt.id)}`) : null;
        if (body.op === "view") {
          const [thread, presence] = await Promise.all([lookup, staffApi("me/presence")]);
          json(res, 200, { thread, presence });
          return true;
        }
        const thread = object(await lookup);
        if (!thread.accessible || !Number.isSafeInteger(thread.id) || !Number.isSafeInteger(thread.lead_id)) {
          throw new HttpError(403, "Conversation unavailable for this user.");
        }
        if (body.op === "assign") {
          await staffApi(`leads/${thread.lead_id}/assignee`, "PUT", { assigned_to: string(body.name, "salesperson") });
        } else if (body.op === "takeover" || body.op === "handback" || body.op === "messages") {
          const result = object(await staffApi(`conversations/${thread.id}/${body.op}`, "POST",
            body.op === "messages" ? { body: string(body.text, "message", 1000) } : {}));
          if (body.op === "messages" && result.outcome !== "sent") {
            throw new HttpError(409, `Message not sent: ${result.outcome}`);
          }
        } else throw new HttpError(400, "Unknown staff action.");
        json(res, 200, { ok: true });
        return true;
      }
      case "config": {
        const webhook = body.webhook === "" ? "" : callbackUrl(string(body.webhook, "webhook", 2048)).href;
        const templates = typeof body.templates === "string" ? body.templates.trim() : null;
        if (templates === null || templates.length > 4096 ||
            (templates && !templates.split(/\s+/).every((item) => /^[a-z0-9_]+\/[a-z]{2,3}(?:_[A-Z]{2})?$/.test(item)))) {
          throw new HttpError(400, "Use space-separated template/language entries, e.g. hello_world/en_US.");
        }
        const { delayMs, failure } = body;
        if (typeof delayMs !== "number" || !Number.isInteger(delayMs) || delayMs < 0 || delayMs > 10000) {
          throw new HttpError(400, "Delay must be an integer from 0 to 10000 ms.");
        }
        if (failure !== 0 && failure !== 429 && failure !== 503) {
          throw new HttpError(400, "Send failure must be 0, 429 or 503.");
        }
        const { autoStatus } = body;
        if (autoStatus !== 0 && autoStatus !== 1) {
          throw new HttpError(400, "Automatic status updates must be 0 or 1.");
        }
        const next = {
          accountId: numericId(body.accountId, "account ID"),
          phoneNumberId: numericId(body.phoneNumberId, "phone number ID"),
          displayNumber: phone(body.displayNumber, "business number"),
          webhook,
          appSecret: body.appSecret === "" ? config.appSecret : string(body.appSecret, "test app secret"),
          accessToken: body.accessToken === "" ? config.accessToken : string(body.accessToken, "test access token"),
          verifyToken: body.verifyToken === "" ? config.verifyToken : string(body.verifyToken, "test verify token"),
          templates, delayMs, failure, autoStatus,
        };
        if (next.accountId !== config.accountId || next.phoneNumberId !== config.phoneNumberId ||
            next.displayNumber !== config.displayNumber) {
          events.clear();
          lastInbound.clear();
          inbound.clear();
          read.clear();
          sent.clear();
          chat.clear();
        }
        // Sessions belong to the backend that issued them.
        if (next.webhook !== config.webhook) staffSessions.clear();
        config = next;
        json(res, 200, settings());
        return true;
      }
      case "verify":
        if (!config.webhook) throw new HttpError(400, "Configure a local webhook URL first.");
        await verifyWebhook(config.webhook, config.verifyToken);
        json(res, 200, { verified: true });
        return true;
      case "inbound": {
        const from = phone(body.from, "prospect phone");
        const name = string(body.name, "prospect name");
        const content = string(body.content, "message or media reference", 4096);
        const type = body.type;
        if (type !== "text" && type !== "image") throw new HttpError(400, "Choose text or image.");
        const ageHours = body.ageHours;
        if (typeof ageHours !== "number" || !Number.isFinite(ageHours) || ageHours < 0 || ageHours > 168) {
          throw new HttpError(400, "Message age must be between 0 and 168 hours.");
        }
        const referral = body.adId === "" ? {} : {
          referral: {
            source_type: "ad",
            source_id: numericId(body.adId, "Meta ad ID"),
            source_url: `https://fb.me/${body.adId}`,
            headline: "Test campaign",
            body: "Synthetic click-to-WhatsApp referral",
            ctwa_clid: `sim-${randomUUID()}`,
          },
        };
        const time = Date.now() - ageHours * 60 * 60 * 1000;
        const id = messageId();
        lastInbound.set(from, Math.max(lastInbound.get(from) ?? 0, time));
        inbound.add(id);
        record({ id, contact: from, direction: "inbound", time, status: "received", adId: String(body.adId),
          summary: (type === "text" ? content : `[Image ${content}]`) + (body.adId === "" ? "" : " (from Meta ad)") });
        const message = type === "text" ? { text: { body: content } } : {
          image: body.sha256 === undefined
            ? { id: content, mime_type: "image/jpeg", sha256: Buffer.alloc(32).toString("base64") }
            : {
              id: `media.${randomUUID()}`,
              mime_type: imageMimeType(body.mimeType),
              sha256: imageFingerprint(body.sha256),
              ...(body.caption === "" || body.caption === undefined
                ? {} : { caption: string(body.caption, "photo caption", 1024) }),
            },
        };
        const event = await publish(`Inbound ${type} from ${from}`, {
          contacts: [{ profile: { name }, wa_id: from }],
          messages: [{ from, id, timestamp: timestamp(time), type, ...message, ...referral }],
        });
        json(res, 200, event);
        return true;
      }
      case "status": {
        const message = sent.get(string(body.id, "message ID"));
        if (!message) throw new HttpError(404, "No outbound message with that ID.");
        const { status } = body;
        if (status !== "sent" && status !== "delivered" && status !== "read" && status !== "failed") {
          throw new HttpError(400, "Choose sent, delivered, read or failed.");
        }
        json(res, 200, await emitStatus(message, status));
        return true;
      }
      case "replay": {
        const event = events.get(string(body.id, "event ID"));
        if (!event) throw new HttpError(404, "No webhook event with that ID.");
        json(res, 200, await dispatch(event));
        return true;
      }
      default:
        return false;
    }
  }

  async function handleApi(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const route = apiPath.exec(path);
    if (!route) throw new HttpError(404, "Unknown Graph API route.");
    if (req.method !== "POST") throw new HttpError(405, "The messages endpoint expects POST.");
    if (req.headers.authorization !== `Bearer ${config.accessToken}`) {
      throw new HttpError(401, "Invalid OAuth access token.", 190);
    }
    if (route[1] !== config.phoneNumberId) throw new HttpError(404, "Unknown phone number ID.");
    const body = await readJson(req);
    if (body.messaging_product !== "whatsapp") throw new HttpError(400, "messaging_product must be whatsapp.");
    if (config.failure) {
      throw new HttpError(config.failure, "Injected provider error.", config.failure === 429 ? 130429 : 2);
    }
    if (body.status === "read") {
      const id = string(body.message_id, "message_id");
      if (!inbound.has(id)) throw new HttpError(400, "Unknown inbound message ID.");
      read.add(id);
      const entry = chat.get(id);
      if (entry) entry.status = "read by business";
      json(res, 200, { success: true });
      return;
    }
    if (body.recipient_type !== undefined && body.recipient_type !== "individual") {
      throw new HttpError(400, "Only individual recipients are supported.");
    }
    const to = phone(body.to, "to");
    let summary: string;
    if (body.type === "text") {
      summary = string(object(body.text).body, "text.body", 4096);
      const last = lastInbound.get(to);
      if (last === undefined || Date.now() - last >= windowMs) {
        throw new HttpError(400, "The 24-hour customer service window is closed. Send an approved template.", 131047);
      }
    } else if (body.type === "template") {
      const template = object(body.template);
      const name = string(template.name, "template.name");
      const language = string(object(template.language).code, "template.language.code");
      if (!config.templates.split(/\s+/).includes(`${name}/${language}`)) {
        throw new HttpError(400, "Template does not exist in the selected language.", 132001);
      }
      summary = `Template: ${name} (${language})`;
    } else {
      throw new HttpError(400, "Only outbound text and template messages are supported.");
    }
    const id = messageId();
    sent.set(id, { id, to, summary });
    const products = productCards(summary);
    record({ id, contact: to, direction: "outbound", summary,
      ...(products.length ? { products } : {}), time: Date.now(), status: "accepted" });
    json(res, 200, { messaging_product: "whatsapp", contacts: [{ input: body.to, wa_id: to }],
      messages: [body.type === "template" ? { id, message_status: "accepted" } : { id }] });
    if (config.autoStatus) {
      autoStatuses({ id, to }).catch((error: unknown) => console.error("Automatic status updates failed:", error));
    }
  }

  return {
    id: "whatsapp",
    name: "WhatsApp Business",
    description: "Cloud API messages endpoint, signed webhooks, templates and the 24-hour window.",
    handleControl,
    ownsApiPath: (path) => /^\/v\d+\.\d+\//.test(path),
    handleApi,
    apiError(error) {
      return error
        ? { status: error.status, body: { error: { message: error.message, type: "OAuthException", code: error.code } } }
        : { status: 500, body: { error: { message: "Unexpected simulator error.", type: "OAuthException", code: 2 } } };
    },
  };
}
