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

/** Calls the backend through the portal's own origin. State changes carry the admin header. */
export async function api<T>(path: string, init: { method?: "POST"; body?: unknown } = {}): Promise<T> {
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
    const detail = typeof problem?.detail === "string" ? problem.detail : JSON.stringify(problem?.detail);
    throw new Error(detail ?? `HTTP ${response.status}`);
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
