export type Conversation = {
  id: number;
  channel: string;
  phone: string;
  name: string | null;
  step: string;
  messages: number;
  last_message: string;
  last_status: string | null;
  last_at: string | null;
};

export type Message = {
  direction: "in" | "out";
  purpose: "reply" | "followup" | "staff";
  author: string | null;
  body: string;
  status: string;
  error: string | null;
  created_at: string;
};

export type ConsentEvent = {
  channel: string;
  purpose: string;
  status: string;
  source: string;
  evidence: string;
  at: string;
};

/** Who answers the customer right now. The agent covers a salesperson who is away or silent. */
export type Answering = {
  owner: "agent" | "pending" | "staff";
  staff: string | null;
  since: string | null;
  answering: "agent" | "holding" | "staff" | "covering";
  reason: "meeting" | "off_hours" | "idle" | "handover_late" | null;
  back: string | null;
};

export type ConversationDetail = Omit<Conversation, "messages" | "last_message" | "last_status" | "last_at"> & {
  lead_id: number;
  owner: Answering["owner"];
  owner_staff: string | null;
  owner_since: string | null;
  answering: Answering;
  consent: ConsentEvent[];
  messages: Message[];
  cart: Cart;
};

export type CartLine = {
  product_id: string; variant_id: string; name: string; variant_label: string;
  unit_price: number; quantity: number; amount: number;
};

/** The open cart; deal_by is set when a salesperson recorded agreed terms. */
export type Cart = {
  lines: CartLine[];
  discount_pct: number;
  deal_by: string | null;
  deal_note: string | null;
  subtotal: number;
  discount: number;
  shipping: number;
  total: number;
};

export type CatalogueItem = { id: string; name: string; variants: { id: string; label: string; price: number }[] };

/** A person's working hours and meeting; the agent covers their chats outside them. */
export type Presence = {
  staff: string;
  days: string[];
  start: string;
  end: string;
  timezone: string;
  meeting_until: string | null;
  available: boolean;
  reason: "meeting" | "off_hours" | null;
  until: string | null;
};

export type OrderLine = {
  product_id: string;
  variant_id: string;
  name: string;
  variant_label: string;
  unit_price: number;
  quantity: number;
};

export type Order = {
  number: string;
  customer_name: string;
  address: string;
  pincode: string;
  subtotal: number;
  shipping: number;
  total: number;
  confirmed_at: string;
  phone: string;
  lines: OrderLine[];
};

export type DeadJob = { id: number; kind: string; attempts: number; last_error: string | null; created_at: string };
export type QuarantineEntry = { id: number; reason: string; size: number; received_at: string; replayable: boolean };
export type Switch = { scope: string; engaged: boolean; reason: string; changed_by: string; changed_at: string };
export type Switches = {
  armed: { outbound_enabled: boolean; channels: Record<string, boolean> };
  switches: Switch[];
};
export type AuditEntry = { at: string; actor: string; action: string; subject: string; detail: string };
export type FollowupEntry = {
  id: number;
  kind: string;
  subject: string;
  stage: number;
  due_at: string;
  status: string;
  result: string | null;
  updated_at: string;
};
export type Followups = {
  enabled: boolean;
  approved_by: string;
  delays_minutes: number[];
  contact_hours: string;
  max_per_day: number;
  counts: Record<string, number>;
  entries: FollowupEntry[];
};

export type Snapshot = {
  conversations: Conversation[];
  orders: Order[];
  queue: Record<string, number>;
  dead: DeadJob[];
  quarantine: QuarantineEntry[];
  switches: Switches;
  audit: AuditEntry[];
  followups: Followups;
};

/** Raised for a failed backend call; `errors` lists every validation problem when there are several. */
export class ApiError extends Error {
  readonly status: number;
  readonly errors: string[];
  constructor(message: string, status: number, errors: string[] = []) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

let onSignedOut: (() => void) | null = null;

/** Called when the backend says the session is gone (expired, revoked or signed out elsewhere). */
export function setSignedOutHandler(handler: (() => void) | null) {
  onSignedOut = handler;
}

/**
 * Calls the backend through the portal's own origin. The session cookie travels automatically;
 * the X-Salesagent-Request header proves the call came from this page (not a forged form post).
 */
export async function api<T>(
  path: string,
  init: { method?: "POST" | "PUT"; body?: unknown; quiet401?: boolean } = {},
): Promise<T> {
  const method = init.method ?? "GET";
  const response = await fetch(`/api/backend/${path}`, {
    method,
    cache: "no-store",
    credentials: "same-origin",
    headers: {
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      "X-Salesagent-Request": "1",
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    const errors: string[] = Array.isArray(problem?.detail?.errors) ? problem.detail.errors : [];
    const detail = typeof problem?.detail === "string" ? problem.detail
      : errors.length > 0 ? `${errors.length} problem(s) to fix` : JSON.stringify(problem?.detail);
    if (response.status === 401 && !init.quiet401) onSignedOut?.();
    throw new ApiError(detail ?? `HTTP ${response.status}`, response.status, errors);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

type Challenge = { nonce: string; public_key: string; algorithm: string; expires_at: string };

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Seals secrets for the backend: fetches a one-time challenge, then encrypts
 * `{...values, nonce}` with the server's RSA-OAEP (SHA-256) public key. Readable
 * usernames and passwords never leave the browser.
 */
export async function sealed(values: Record<string, string>): Promise<{ nonce: string; ciphertext: string }> {
  if (!globalThis.crypto?.subtle) {
    throw new ApiError("This browser cannot encrypt the sign-in. Open the portal over https (or 127.0.0.1).", 0);
  }
  const challenge = await api<Challenge>("auth/challenge", { quiet401: true });
  const key = await crypto.subtle.importKey(
    "spki", base64ToBytes(challenge.public_key), { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"],
  );
  const plain = new TextEncoder().encode(JSON.stringify({ ...values, nonce: challenge.nonce }));
  const cipher = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, key, plain);
  return { nonce: challenge.nonce, ciphertext: bytesToBase64(new Uint8Array(cipher)) };
}

export type Me = StaffUser & {
  auth_mode: "password" | "local";
  account_id: number;
  full_name: string;
  must_change_password: boolean;
};

export function signIn(username: string, password: string): Promise<Me> {
  return sealed({ username, password }).then((body) => api<Me>("auth/login", { method: "POST", body, quiet401: true }));
}

export function changePassword(currentPassword: string, newPassword: string): Promise<Me> {
  return sealed({ current_password: currentPassword, new_password: newPassword })
    .then((body) => api<Me>("auth/password", { method: "POST", body }));
}

export function signOut(): Promise<void> {
  return api<void>("auth/logout", { method: "POST", quiet401: true });
}

/** A staff account as the backend shows it (never the password). */
export type Account = {
  id: number;
  username: string;
  role: Role;
  active: boolean;
  must_change_password: boolean;
  full_name: string;
  display_name: string;
  email: string;
  phone: string;
  designation: string;
  timezone: string;
  language: "en" | "hi";
  photo: string;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
  password_changed_at: string;
  locked: boolean;
  version: number;
};

export async function loadSnapshot(includeCancelledFollowups = false): Promise<Snapshot> {
  const [conversations, orders, queue, dead, quarantine, switches, audit, followups] = await Promise.all([
    api<Conversation[]>("conversations"),
    api<Order[]>("orders"),
    api<Record<string, number>>("queue"),
    api<DeadJob[]>("jobs/dead"),
    api<QuarantineEntry[]>("quarantine"),
    api<Switches>("switches"),
    api<AuditEntry[]>("audit?limit=20"),
    api<Followups>(`followups?include_cancelled=${includeCancelledFollowups}`),
  ]);
  return { conversations, orders, queue, dead, quarantine, switches, audit, followups };
}

export type Lang = "en" | "hi" | "hinglish";
export type PerLanguage = Partial<Record<Lang, string>>;
export type DayHours = { open: string; close: string } | null;
export type ChannelOverride = { assistant_name: string; tone: string; greeting: PerLanguage };

/** The business profile file, as stored. Shared by every channel. */
export type BusinessProfile = {
  business_id: string;
  version: number;
  updated_at: string;
  updated_by: string;
  identity: {
    name: string;
    currency: string;
    assistant_name: string;
    about: PerLanguage;
    offering: PerLanguage;
    examples: PerLanguage;
  };
  style: {
    tone: string;
    formality: "friendly" | "neutral" | "formal";
    emoji: "none" | "light";
    avoid_words: string[];
    same_for_all_channels: boolean;
  };
  languages: { enabled: Lang[]; default: Lang };
  greeting: { same_for_all_channels: boolean; text: PerLanguage };
  channels: Record<string, ChannelOverride>;
  hours: {
    enabled: boolean;
    timezone: string;
    weekly: Record<string, DayHours>;
    closed_message: PerLanguage;
  };
  handover: { contact_phone: string; contact_email: string; order_total_above: number; message: PerLanguage };
  policies: Record<"delivery" | "returns" | "payment", PerLanguage>;
};

export type VoiceAgentStatus = {
  state: "not_configured" | "idle" | "warming" | "ready" | "failed";
  agent_name: string;
  agent_version: string | null;
  profile_version: number | null;
  error: string | null;
  updated_at: string | null;
};

export type ProfileView = {
  profile: BusinessProfile;
  warnings: string[];
  voice_agent: VoiceAgentStatus;
  channels: string[];
};

export type ProfileHistoryEntry = { version: number; updated_at: string; updated_by: string };

export type LeadStatus =
  | "new" | "contacted" | "interested" | "waiting" | "confirmed" | "rejected" | "not_reachable" | "opted_out";

export type Lead = {
  id: number;
  customer_id: number;
  name: string | null;
  phone: string;
  status: LeadStatus;
  status_label: string;
  status_changed_at: string | null;
  assigned_to: string | null;
  source: string;
  source_detail: string | null;
  channel: string | null;
  conversation_id: number | null;
  created_at: string;
  last_at: string;
  last_message: string;
  last_direction: "in" | "out" | null;
  orders: number;
  order_value: number;
  new_message: boolean;
};

export type LeadStatusChange = {
  from_status: LeadStatus | null;
  to_status: LeadStatus;
  changed_by: string;
  note: string | null;
  changed_at: string;
};

export type CustomerLead = {
  id: number;
  name: string | null;
  phone: string;
  status: LeadStatus;
  status_label: string;
  channel: string;
  created_at: string;
};

export type CustomerMerge = {
  id: number;
  source_customer_id: number;
  target_customer_id: number;
  merged_by: string;
  merged_at: string;
};

export type OpenTask = { id: number; kind: string; reason: string; created_at: string };

export type LeadDetail = Lead & {
  tasks: OpenTask[];
  history: LeadStatusChange[];
  customer_leads: CustomerLead[];
  customer_merges: CustomerMerge[];
};

export type Role = "admin" | "manager" | "sales";
/** id is the username; name is the fixed staff handle used for assignments and routing. */
export type StaffUser = { id: string; name: string; role: Role };

/** Why a person should act on a lead now. */
export type Need = {
  kind: "handover" | "undelivered" | "unanswered" | "no_answer" | "quiet";
  detail: string | null;
  since: string;
  task_id: number | null;
};

export type WorkLead = {
  id: number;
  name: string | null;
  phone: string;
  status: LeadStatus;
  status_label: string;
  assigned_to: string | null;
  source: string;
  last_channel: string | null;
  created_at: string;
  last_at: string;
  last_message: string;
  inquiry: string;
  last_direction: "in" | "out" | null;
  owner: Answering["owner"];
  owner_staff: string | null;
  is_new: boolean;
  need: Need | null;
};

/** What happened on one lead since the person last caught up. */
export type Activity = {
  lead: WorkLead;
  customer_messages: number;
  agent_replies: number;
  staff_replies: number;
  reminders: number;
  status_from: string | null;
  status_to: string | null;
  orders: number;
  order_value: number;
  asked_for_person: boolean;
  last_at: string;
};

export type Workday = {
  generated_at: string;
  since: string;
  first_visit: boolean;
  todo: WorkLead[];
  todo_total: number;
  approaching: WorkLead[];
  approaching_total: number;
  activity: Activity[];
  totals: Record<
    "leads" | "new_customers" | "customer_messages" | "agent_replies" | "staff_replies" | "reminders" | "orders" | "order_value", number
  >;
  open_leads: number;
  personal?: {
    orders_7d: number;
    month_value: number;
    pipeline: Record<PipelineStage, number>;
    recent: WorkLead[];
    customers_wrote: number;
  };
};

export type PipelineStage = "new" | "contacted" | "interested" | "waiting" | "confirmed";
export type DashboardPeriod = "today" | "7d" | "30d";
export type DashboardMetric = "new_leads" | "contacted" | "orders" | "order_value" | "conversion" | "response";
export type TeamReport = {
  start: string;
  end: string;
  metrics: Record<DashboardMetric, number | null>;
  previous: Record<DashboardMetric, number | null>;
  trend: TeamReport["metrics"][];
  journey: Record<PipelineStage | "other", number>;
  sources: { label: string; count: number }[];
  status_changes: { agent: number; staff: number };
  team: { name: string; open_leads: number; handovers: number; orders: number; order_value: number }[];
  health?: { queue: number; dead: number; outbound_enabled: boolean; engaged_scopes: string[] };
};

export type IdentityReview = {
  id: number;
  lead_id: number;
  identity_type: string;
  channel: string;
  matched_identity: string;
  created_at: string;
  incoming: { customer_id: number; name: string | null; phone: string; channel: string };
  candidate: { customer_id: number; name: string | null; phone: string | null; channel: string | null };
};

export type LeadList = {
  items: Lead[];
  counts: Record<LeadStatus, number>;
  statuses: { id: LeadStatus; label: string }[];
  options: { assignees: string[]; sources: string[]; channels: string[] };
};