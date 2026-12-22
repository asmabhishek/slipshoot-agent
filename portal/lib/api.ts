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
  purpose: "reply" | "followup";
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

export type ConversationDetail = Omit<Conversation, "messages" | "last_message" | "last_status" | "last_at"> & {
  consent: ConsentEvent[];
  messages: Message[];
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

/** Calls the backend through the portal's own origin. State changes carry the admin header. */
export async function api<T>(path: string, init: { method?: "POST" | "PUT"; body?: unknown } = {}): Promise<T> {
  const method = init.method ?? "GET";
  const response = await fetch(`/api/backend/${path}`, {
    method,
    cache: "no-store",
    headers: {
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(method === "GET" ? {} : { "X-Local-Admin": "1" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    const errors: string[] = Array.isArray(problem?.detail?.errors) ? problem.detail.errors : [];
    const detail = typeof problem?.detail === "string" ? problem.detail
      : errors.length > 0 ? `${errors.length} problem(s) to fix` : JSON.stringify(problem?.detail);
    throw new ApiError(detail ?? `HTTP ${response.status}`, response.status, errors);
  }
  return (await response.json()) as T;
}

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

export type LeadDetail = Lead & {
  history: LeadStatusChange[];
  customer_leads: CustomerLead[];
  customer_merges: CustomerMerge[];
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