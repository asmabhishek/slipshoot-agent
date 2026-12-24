const minutesAgo = (m) => new Date(Date.now() - m * 60000);
function messageOptions() { toast("Use the live simulator for message options."); }
const msg = (who, text, ago, extra = {}) => ({ who, text, at: minutesAgo(ago), status: "read", ...extra });

const team = [
  { name: "Riya", role: "Sales", presence: "online" },
  { name: "Karan", role: "Sales", presence: "online" },
  { name: "Satinder", role: "Manager", presence: "online" },
];
let me = team[0];

let nextId = 1;
const customers = [];
function addCustomer(name, phone, extra = {}) {
  const c = { id: nextId++, name, phone, adId: "", owner: "agent", staff: "", messages: [], trace: [], typing: false, av: (nextId % 6) + 1, ...extra };
  customers.push(c);
  return c;
}

addCustomer("Test Prospect", "12025550123", {
  messages: [
    msg("customer", "I'd like a quote.", 6),
    msg("agent", "Hi! I'm the Griha Sajja assistant. Which product would you like a quote for: cushion covers, curtains or table linen?", 6),
  ],
});
const meera = addCustomer("Meera Kapoor", "919811122233", {
  owner: "staff", staff: "Riya",
  messages: [
    msg("customer", "Hi, show me your products", 52),
    msg("agent", "Welcome to Griha Sajja Decor! We have cushion covers, curtains and table linen. What are you looking for?", 52),
    msg("customer", "Saw your Instagram ad - I want 2 cushion cover sets 50x50", 40, { ad: "120210000000555" }),
    msg("agent", "Great choice! 2 sets of 50x50 cushion covers are in your cart. Anything else?", 40),
    msg("customer", "Can someone call me? I want a bulk order for my cafe", 25),
    msg("system", "Handover requested: customer asked for a person", 25, { kind: "event" }),
    msg("agent", "I've asked a member of our team to contact you here on WhatsApp shortly.", 25),
    msg("system", "Riya took over from the AI agent", 18, { kind: "event" }),
    msg("staff", "Hi Meera, Riya here. For a cafe order of 25 sets I can offer 8% off. Shall I update your cart?", 17, { by: "Riya" }),
    msg("customer", "Yes please. How long will delivery take?", 3, { status: "delivered" }),
  ],
  trace: [
    { text: "Customer asked for a person", at: minutesAgo(25), kind: "handoff" },
    { text: "Agent acknowledged; only answers facts now", at: minutesAgo(25), kind: "agent" },
    { text: "Riya took over; agent is silent", at: minutesAgo(18), kind: "handoff" },
  ],
});
addCustomer("Arjun Mehta", "919900011122", {
  adId: "120210000000777",
  messages: [
    msg("customer", "Hi, I clicked your ad. Do you stitch curtains to size?", 12, { ad: "120210000000777" }),
    msg("agent", "Yes, we make curtains to measure. Could you share the window width and height?", 12),
  ],
});
addCustomer("Priya Nair", "919876500011", {
  messages: [
    msg("customer", "Thanks, I will think about it.", 2900),
    msg("agent", "No problem! Message us any time and we'll pick up from here.", 2900),
  ],
});
addCustomer("Rohan Gupta", "919822233344", {
  owner: "requested",
  messages: [
    msg("customer", "Hi, what's the price for 4 curtain panels?", 14),
    msg("agent", "Happy to quote. Which size and fabric would you like?", 14),
    msg("customer", "Honestly I'd rather speak to someone about a bulk quote", 6),
    msg("system", "Handover requested: customer asked for a person", 6, { kind: "event" }),
    msg("agent", "I've asked a member of our team to contact you here on WhatsApp shortly.", 6),
  ],
  trace: [
    { text: "Customer asked for a person", at: minutesAgo(6), kind: "handoff" },
    { text: "Agent acknowledged; only answers facts now", at: minutesAgo(6), kind: "agent" },
  ],
});
addCustomer("Sneha Iyer", "919833344455", {
  owner: "resumed", staff: "Riya",
  messages: [
    msg("customer", "Hi, I'd like 10 table runners", 95),
    msg("agent", "Lovely! I've noted 10 table runners. Which colour would you like?", 95),
    msg("customer", "Please have someone call me about a discount", 80),
    msg("system", "Handover requested: customer asked for a person", 80, { kind: "event" }),
    msg("agent", "I've asked a member of our team to contact you here on WhatsApp shortly.", 80),
    msg("system", "Riya took over from the AI agent", 70, { kind: "event" }),
    msg("staff", "Hi Sneha, I can do 10 runners at 5% off. Let me confirm stock and come back.", 68, { by: "Riya" }),
    msg("customer", "Hello? Is anyone there? I want to confirm the order", 9),
    msg("system", "Riya is in a meeting: the AI agent resumed", 9, { kind: "event" }),
    msg("agent", "I'm continuing to help you here while Riya is unavailable. Riya will pick this up when back.", 8),
    msg("agent", "I've noted 10 table runners. Riya will confirm the discount as soon as she's back.", 8),
  ],
  trace: [
    { text: "Customer asked for a person", at: minutesAgo(80), kind: "handoff" },
    { text: "Riya took over; agent is silent", at: minutesAgo(70), kind: "handoff" },
    { text: "Riya is in a meeting and the customer is waiting; agent resumed", at: minutesAgo(9), kind: "agent" },
  ],
});
let cur = meera;

const canReply = (c) => windowOpen(c) && !(c.owner === "staff" && c.staff !== me.name);

function renderCustomerHead() {
  const head = $(".wa-head", phones.customer);
  head.innerHTML = `${`<button type="button" class="icon-btn" aria-label="Back">${svg("back")}</button>`}
    <span class="avatar sm av-biz">GS</span>
    <span class="title"><b>Griha Sajja Decor ${svg("verified", "verified")}</b><small>${cur.typing ? "typing..." : "Business account"}</small></span>
    <button type="button" class="icon-btn" aria-label="Video call">${svg("video")}</button>
    <button type="button" class="icon-btn" aria-label="Call">${svg("call")}</button>
    <button type="button" class="icon-btn" data-act="more" aria-haspopup="menu" aria-expanded="false" aria-label="More">${svg("more")}</button>`;
  $('[data-act="more"]', head).addEventListener("click", (e) => openMenu(e.currentTarget, [
    menuButton({ icon: "inbox", label: "Backdate next message...", onClick: () => toast("Sets the message age in hours (preview only).") }),
    menuButton({ icon: "close", label: "Expire 24-hour window", onClick: () => toast("Closes the window so only templates can be sent (preview only).") }),
  ], { align: "right" }));
}

function renderSalesHead() {
  const c = cur;
  const open = windowOpen(c);
  const left = Math.max(0, Math.floor(windowLeftMs(c) / 3600000));
  const owner = OWNERS[c.owner];
  const head = $(".wa-head", phones.sales);
  head.innerHTML = `<span class="avatar sm av-${c.av}"></span>
    <span class="title"><b></b><small></small></span>
    <span class="owner-pill"></span>
    <button type="button" class="icon-btn" data-act="more" aria-haspopup="menu" aria-expanded="false" aria-label="Chat options">${svg("more")}</button>`;
  $(".avatar", head).textContent = c.name.split(" ").map((p) => p[0]).join("").slice(0, 2);
  $(".title b", head).textContent = c.name;
  $(".title small", head).textContent = `${fmtPhone(c.phone)} \u00B7 ${open ? `${left}h window left` : "window closed"}`;
  $(".owner-pill", head).textContent = `${owner.emoji} ${ownerTitle(c)}`;
  $('[data-act="more"]', head).addEventListener("click", (e) => openMenu(e.currentTarget, [
    menuButton({ icon: "person", label: "Take over this chat", onClick: () => takeOver("by choice") }),
    menuButton({ icon: "swap", label: "Hand back to AI agent", onClick: handBack }),
    menuButton({ icon: "done", label: "Mark handover task done", onClick: () => toast("Task marked done (preview only).") }),
    menuButton({ icon: "inbox", label: "Open lead in the portal", onClick: () => toast("Opens the portal lead page (preview only).") }),
  ], { align: "right" }));
}

function renderBanner() {
  const banner = $(".banner", phones.sales);
  banner.hidden = true;
  banner.replaceChildren();
}

function renderSalesComposer() {
  const root = phones.sales;
  const field = $(".field-wrap", root);
  const send = $(".send", root);
  const lock = $(".composer-lock", root);
  const c = cur;
  if (canReply(c)) {
    field.hidden = send.hidden = lock.hidden = false;
    lock.hidden = true;
    return;
  }
  field.hidden = send.hidden = true;
  lock.hidden = false;
  lock.replaceChildren();
  if (!windowOpen(c)) {
    lock.append(node("span", "", "The 24-hour window is closed. Only an approved template can be sent."));
    const b = node("button", "btn primary", "Send template");
    b.type = "button";
    b.addEventListener("click", sendTemplate);
    lock.append(b);
  } else {
    lock.append(node("span", "", `${c.staff} owns this chat. Ask ${c.staff} or a manager to hand it over.`));
  }
}

function renderChips() {
  const wrap = $("#salesChips");
  wrap.replaceChildren();
  for (const person of team) {
    const chip = node("button", "chip");
    chip.type = "button";
    chip.setAttribute("role", "tab");
    chip.setAttribute("aria-selected", String(person === me));
    chip.innerHTML = `<span class="dot ${person.presence}"></span><span></span>`;
    chip.children[1].textContent = person.name;
    chip.title = `${person.role} \u00B7 ${PRESENCE_TEXT[person.presence]}`;
    chip.addEventListener("click", () => { me = person; renderAll(); });
    wrap.append(chip);
  }
}

function renderAll() {
  if (menuAnchor && !menuAnchor.isConnected) closeMenu();
  renderScenarios();
  renderPicker();
  renderChips();
  renderCustomerHead();
  renderChat("customer");
  renderSalesHead();
  renderBanner();
  renderChat("sales");
  renderSalesComposer();
  renderRail();
}

function selectCustomer(c) {
  cur = c;
  renderAll();
}

/* ---------- State shortcuts ---------- */
const samples = structuredClone(customers);
const personNamed = (name) => team.find((p) => p.name === name);
const SCENARIOS = [
  {
    id: "agent", label: "Agent answering", customer: "Arjun Mehta", as: "Riya",
    note: "The AI agent answers every customer message. The salesperson sees the chat live and can take over at any time.",
  },
  {
    id: "requested", label: "Handover requested", customer: "Rohan Gupta", as: "Riya",
    note: "The customer asked for a person. The agent only gives facts: it does not sell, quote or confirm until a salesperson takes over.",
  },
  {
    id: "mine", label: "Salesperson handling", customer: "Meera Kapoor", as: "Riya",
    note: "Riya owns the chat, so the agent stays silent even when the customer writes. Riya can hand the chat back to the agent.",
  },
  {
    id: "resumed", label: "Agent resumed", customer: "Sneha Iyer", as: "Riya", presence: "meeting",
    note: "Riya is in a meeting and the customer is waiting, so the agent covers in the same chat. When Riya replies, ownership returns to her.",
  },
  {
    id: "other", label: "Someone else's chat", customer: "Meera Kapoor", as: "Karan",
    note: "Karan can read Riya's chat but cannot reply. A manager can reassign it.",
  },
  {
    id: "closed", label: "24-hour window closed", customer: "Priya Nair", as: "Riya",
    note: "The customer last wrote more than 24 hours ago, so only an approved template can be sent. Their reply reopens the window.",
  },
];
function activeScenario() {
  const c = cur;
  if (!windowOpen(c)) return "closed";
  if (c.owner === "resumed") return "resumed";
  if (c.owner === "requested") return "requested";
  if (c.owner === "staff") return c.staff === me.name ? "mine" : "other";
  return "agent";
}
function applyScenario(s) {
  for (const p of team) p.presence = "online";
  if (s.presence) personNamed(s.as).presence = s.presence;
  me = personNamed(s.as);
  const index = samples.findIndex((c) => c.name === s.customer);
  cur = customers[index] = structuredClone(samples[index]);
  for (const box of document.querySelectorAll(".wa-composer textarea")) {
    box.value = "";
    box.dispatchEvent(new Event("input"));
  }
  renderAll();
}
function renderScenarios() {
  const active = activeScenario();
  const wrap = $("#scenarioBtns");
  wrap.replaceChildren(...SCENARIOS.map((s, i) => {
    const b = node("button", "seg-btn");
    b.type = "button";
    b.setAttribute("aria-pressed", String(s.id === active));
    b.append(node("span", "num", String(i + 1)), s.label);
    b.addEventListener("click", () => applyScenario(s));
    return b;
  }));
  $("#scenarioNote").textContent = SCENARIOS.find((s) => s.id === active).note;
}

/* ---------- Behaviour: messages, handoff, webhooks ---------- */
const logs = [];
function log(kind, detail) {
  logs.unshift({ kind, detail, at: new Date() });
  $("#logCount").textContent = String(logs.length);
  $("#log").replaceChildren(...logs.slice(0, 30).map((entry) => {
    const li = node("li");
    const code = node("code", "", entry.kind);
    const text = node("span", "", `${hm(entry.at)} \u00B7 ${entry.detail}`);
    const replay = node("button", "btn", "Replay");
    replay.type = "button";
    replay.addEventListener("click", () => toast("Webhook replayed (preview only)."));
    li.append(code, text, replay);
    return li;
  }));
}

function trace(c, text, kind = "") {
  c.trace.push({ text, at: new Date(), kind });
}
function event(c, text) {
  c.messages.push({ who: "system", text, at: new Date(), kind: "event" });
}

function push(c, m) {
  c.messages.push(m);
  if (m.who === "customer") { log("messages", `${c.name}: inbound message`); }
  else { log("POST /messages", `${m.who === "agent" ? "AI agent" : m.by} to ${c.name}`); }
  const step = (status, after) => setTimeout(() => { m.status = status; if (c === cur) { renderChat("customer"); renderChat("sales"); } }, after);
  m.status = "sent";
  step("delivered", 500);
  step("read", 1300);
}

function emitStatus(m, status) {
  m.status = status;
  log("statuses", `${status} for a message to ${cur.name}`);
  renderChat("customer");
  renderChat("sales");
}

function setOwner(c, key, eventText, traceText, kind) {
  c.owner = key;
  event(c, eventText);
  trace(c, traceText, kind);
}

function takeOver(how) {
  const c = cur;
  if (c.owner === "staff" && c.staff === me.name) return;
  if (c.owner === "staff" && me.role !== "Manager") return toast(`${c.staff} is handling this chat. A manager can reassign it.`);
  setOwner(c, "staff", `${me.name} took over from the AI agent`,
    `${me.name} took over${how === "by sending a message" ? " by sending a message" : ""}; agent is silent`, "handoff");
  c.staff = me.name;
  log("POST /takeover", `${me.name} took over ${c.name}`);
  renderAll();
}

function handBack() {
  const c = cur;
  if (c.owner !== "staff") return toast("The agent is already answering.");
  if (c.staff !== me.name) return toast(`Only ${c.staff} can hand this chat back.`);
  setOwner(c, "agent", `${me.name} handed the chat back to the AI agent`, `${me.name} handed back; agent answers again`, "agent");
  log("POST /handback", `${me.name} handed back ${c.name}`);
  renderAll();
}

const GREETING = /^\s*(hi|hello|hey)\b/i;
const KB = [
  [GREETING, "Hello! Welcome to Griha Sajja Decor. What can I help you with today?"],
  [/price|quote|cost|rate/, "Happy to quote. Which product and size, and how many would you like?"],
  [/deliver|ship/, "Delivery is usually 5-7 working days after the order is confirmed."],
  [/cushion|curtain|linen|cover/, "We have that in several sizes. Tell me the size and quantity and I'll add it to your cart."],
];
function agentLines(c, text) {
  const t = text.toLowerCase();
  if (c.owner === "requested") {
    return [/deliver|ship|when/.test(t)
      ? "Delivery is usually 5-7 working days. A team member will confirm the details here shortly."
      : "Noted. A team member will reply here shortly."];
  }
  const hit = KB.find(([re]) => re.test(t) && !(c.owner === "resumed" && re === GREETING));
  if (hit) return [hit[1]];
  return [c.owner === "resumed" ? `I've noted your message for ${c.staff}.` : "Thanks! Could you tell me the product and size you have in mind?"];
}

function agentSay(c, lines) {
  if (!lines.length) return;
  c.typing = true;
  if (c === cur) renderAll();
  setTimeout(() => {
    c.typing = false;
    if (c.owner === "staff") return;
    push(c, { who: "agent", text: lines[0], at: new Date() });
    if (c === cur) renderAll();
    agentSay(c, lines.slice(1));
  }, 1100);
}

function customerSend({ text, media }) {
  const c = cur;
  const first = c.adId && !c.messages.some((m) => m.ad);
  push(c, { who: "customer", text, media, at: new Date(), ...(first ? { ad: c.adId } : {}) });
  const wantsPerson = /call me|speak (to|with)|talk to|human|real person|someone (call|contact)|sales ?person|manager/i.test(text);
  let lines = [];
  if (c.owner === "staff") {
    const owner = team.find((p) => p.name === c.staff);
    if (owner.presence === "online") {
      trace(c, `Customer wrote; ${c.staff} owns the chat, agent stays silent`);
      renderAll();
      return toast(`Agent stayed silent: ${c.staff} owns this chat.`);
    }
    setOwner(c, "resumed", `${c.staff} is ${PRESENCE_TEXT[owner.presence].toLowerCase()}: the AI agent resumed`,
      `${c.staff} is ${PRESENCE_TEXT[owner.presence].toLowerCase()} and the customer is waiting; agent resumed`, "agent");
    lines = [`I'm continuing to help you here while ${c.staff} is unavailable. ${c.staff} will pick this up when back.`, ...agentLines(c, text)];
  } else if (wantsPerson && c.owner !== "requested") {
    setOwner(c, "requested", "Handover requested: customer asked for a person", "Customer asked for a person", "handoff");
    lines = ["I've asked a member of our team to contact you here on WhatsApp shortly."];
    trace(c, "Agent acknowledged; only answers facts now", "agent");
  } else {
    lines = agentLines(c, text);
  }
  renderAll();
  agentSay(c, lines);
}

function salesSend({ text, media }) {
  const c = cur;
  if (!canReply(c)) return;
  if (c.owner !== "staff") takeOver("by sending a message");
  push(c, { who: "staff", by: me.name, text, media, at: new Date() });
  renderAll();
}

function sendTemplate() {
  const c = cur;
  push(c, { who: "staff", by: me.name, text: "hello_world (en_US)", media: "template", at: new Date() });
  trace(c, `${me.name} sent an approved template outside the 24h window`);
  renderAll();
  toast("Template sent. The customer can reply to reopen the 24-hour window.");
}

/* ---------- Menus, drawer, dialog ---------- */

$("#settingsBtn").addEventListener("click", (e) => openMenu(e.currentTarget, [
  menuButton({ icon: "gear", label: "Business configuration", onClick: openDrawer }),
  menuButton({ icon: "inbox", label: "Webhook history", onClick: () => { const d = $("#inspector"); d.open = true; d.scrollIntoView({ behavior: "smooth" }); } }),
  document.createElement("hr"),
  menuButton({ icon: "back", label: "All channels", onClick: () => toast("Returns to the channel picker (preview only).") }),
], { align: "right" }));
$("#drawerClose").addEventListener("click", closeDrawer);
$("#scrim").addEventListener("click", closeDrawer);
$("#configForm").addEventListener("submit", (e) => { e.preventDefault(); closeDrawer(); toast("Settings saved for this session."); });
$("#verifyBtn").addEventListener("click", () => toast("Webhook verification succeeded (preview only)."));
$("#noteClose").addEventListener("click", () => { $("#previewNote").hidden = true; });
$("#resetDemo").addEventListener("click", () => location.reload());
$("#customerPicker").addEventListener("click", openPicker);
$("#addCancel").addEventListener("click", () => $("#addDialog").close());
$("#addForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const data = new FormData(e.currentTarget);
  const name = String(data.get("name")).trim();
  const phone = String(data.get("phone")).replace(/\D/g, "");
  if (!name || phone.length < 8 || phone.length > 15) return toast("Enter a name and a phone number with country code.");
  if (customers.some((c) => c.phone === phone)) return toast("That phone number is already in the list.");
  const c = addCustomer(name, phone, { adId: String(data.get("adId")).replace(/\D/g, "") });
  $("#addDialog").close();
  selectCustomer(c);
  toast(`${name} added to the customer list.`);
});
$("#presence").addEventListener("change", (e) => {
  me.presence = e.target.value;
  for (const c of customers) {
    if (c.owner === "staff" && c.staff === me.name && me.presence !== "online") {
      trace(c, `${me.name} is ${PRESENCE_TEXT[me.presence].toLowerCase()}; agent resumes if the customer writes`);
    }
  }
  renderAll();
});
$("#labels").addEventListener("change", () => renderChat("customer"));
$("#teamList").replaceChildren(...team.map((p) => {
  const li = node("li");
  li.append(node("b", "", p.name), node("small", "", p.role));
  return li;
}));

hydrateIcons();
buildPhone("customer");
buildPhone("sales");
renderAll();
const scenario = SCENARIOS.find((item) => item.id === location.hash.slice(1));
if (scenario) applyScenario(scenario);
log("statuses", "Meera Kapoor: delivered for a message to the customer");
