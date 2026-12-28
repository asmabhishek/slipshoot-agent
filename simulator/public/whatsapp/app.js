const form = (id) => document.getElementById(id);
const notice = form("notice");
const config = form("config");
const outbound = form("status").elements.namedItem("id");

async function api(action, data) {
  const response = await fetch(`/sim/whatsapp/${action}`, data === undefined ? {} : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message ?? `HTTP ${response.status}`);
  return result;
}

function show(text, error = false) {
  notice.textContent = text;
  notice.classList.toggle("error", error);
  if ($("#addDialog").open) $("#addForm [role=alert]").textContent = error ? text : "";
  if (error || !$("#drawer").hidden) toast(text);
}

function buttonTask(button, task) {
  return async () => {
    button.disabled = true;
    show("Working...");
    try {
      await task();
    } catch (error) {
      show(error.message, true);
    } finally {
      button.disabled = false;
    }
  };
}

function hydrate(settings) {
  for (const [name, value] of Object.entries(settings)) {
    config.elements.namedItem(name).value = value;
  }
  form("endpoint").textContent = `POST /v23.0/${settings.phoneNumberId}/messages`;
  $("#bizNumber").textContent = `${fmtPhone(settings.displayNumber)} · Phone ID ${settings.phoneNumberId}`;
}

function report(event) {
  show(event.delivery.detail, !event.delivery.ok);
}

let revision = 0;
async function refresh(full = true) {
  const request = ++revision;
  const state = await api("state");
  if (request !== revision) return;
  const key = state.sent.map(({ id }) => id).join(",");
  if (outbound.dataset.key !== key) {
    const selected = outbound.value;
    outbound.replaceChildren(new Option("Choose an outbound message", ""));
    for (const { id, to, summary } of state.sent) {
      outbound.add(new Option(`${to} - ${summary.slice(0, 100)}`, id));
    }
    if (state.sent.some(({ id }) => id === selected)) outbound.value = selected;
    outbound.dataset.key = key;
  }
  $("#logCount").textContent = state.events.length;
  await update(state, request);
  if (request !== revision) return;
  if (!full) return state;
  const cards = [];
  for (const event of state.events) {
    const card = document.createElement("details");
    const label = document.createElement("summary");
    label.textContent = `${event.label} - ${event.delivery?.detail ?? "Delivery pending"}`;
    const payload = document.createElement("pre");
    payload.textContent = JSON.stringify(JSON.parse(event.body), null, 2);
    const replay = document.createElement("button");
    replay.textContent = "Replay webhook";
    replay.addEventListener("click", buttonTask(replay, async () => {
      const result = await api("replay", { id: event.id });
      await refresh();
      report(result);
    }));
    card.append(label, payload, replay);
    cards.push(card);
  }
  form("events").replaceChildren(...(cards.length ? cards : ["No webhook events yet."]));
  return state;
}

function onSubmit(id, action, numeric, handler) {
  const target = form(id);
  const submit = target.querySelector('button[type="submit"]');
  target.addEventListener("submit", (event) => {
    event.preventDefault();
    void buttonTask(submit, async () => {
      const data = Object.fromEntries(new FormData(target));
      for (const key of numeric) data[key] = Number(data[key]);
      await handler(await api(action, data));
    })();
  });
}

onSubmit("config", "config", ["delayMs", "failure", "autoStatus"], async (settings) => {
  for (const name of ["accessToken", "appSecret", "verifyToken"]) config.elements.namedItem(name).value = "";
  hydrate(settings);
  closeDrawer();
  await refresh();
  show("Settings saved for this session.");
});
form("verify").addEventListener("click", buttonTask(form("verify"), async () => {
  await api("verify", {});
  show("Webhook verification succeeded.");
}));
form("refresh").addEventListener("click", buttonTask(form("refresh"), async () => {
  await refresh();
  show("History refreshed.");
}));

let customers = [];
let cur;
let selected;
let team = [];
let me = { name: "Staff", presence: "off" };
let backend;
let viewKey;
let receipt;
const staff = (op, data = {}) => api("staff", { op, user: me.id, receipt, ...data });

function clearDrafts() {
  for (const box of document.querySelectorAll(".wa-composer textarea")) {
    box.value = "";
    box.dispatchEvent(new Event("input"));
  }
  $("#options form").reset();
}

function selectCustomer(c) {
  if (selected === c.phone) return;
  selected = c.phone;
  clearDrafts();
  switchView();
}

function switchView() {
  receipt = undefined;
  viewKey = undefined;
  $(".stage").inert = true;
  refresh().catch(fail);
}

function fail(error) {
  show(error.message, true);
}

function mapMessage(m, authors) {
  const by = authors[m.id];
  return {
    id: m.id, text: m.summary, at: new Date(m.time), ad: m.adId, by,
    who: m.direction === "inbound" ? "customer" : by === "AI Agent" ? "agent" : by ? "staff" : "business",
    status: m.status === "read by business" ? "read" : m.status,
  };
}

async function update(state, request) {
  const { webhook } = state.config;
  const connected = webhook && new URL(webhook).pathname === "/webhooks/whatsapp";
  const contacts = new Map(state.prospects.map((p) => [p.phone, { ...p, messages: [] }]));
  for (const thread of state.conversations) {
    const p = contacts.get(thread.contact) ?? { phone: thread.contact, name: fmtPhone(thread.contact) };
    p.messages = thread.messages.map((m) => mapMessage(m, {}));
    contacts.set(thread.contact, p);
  }
  const list = [...contacts.values()].map((p, i) => ({ ...p, av: i % 6 + 1 }));
  const current = list.find((p) => p.phone === selected) ?? list[0];
  const inbound = current.messages.findLast((m) => m.who === "customer")?.id;
  let users = [];
  let person;
  let thread, presence, problem;
  if (connected) {
    try {
      users = await staff("users");
      person = users.find((u) => u.id === me.id) ?? users[0];
      if (!person) problem = "Sign in a staff account to see this chat as the sales team does.";
      else if (person.must_change_password) problem = `Set a new password for ${person.name} to continue.`;
      else ({ thread, presence } = await staff("view", { user: person.id, receipt: inbound }));
    } catch (error) {
      problem = error.message;
    }
  }
  if (request !== revision) return;
  const key = JSON.stringify([current, thread, presence, users, person?.id, webhook, problem, state.config.displayNumber,
    Math.ceil(Math.max(0, windowLeftMs(current)) / 3600000)]);
  customers = list;
  if (viewKey === key) return;
  viewKey = key;
  backend = connected ? webhook : "";
  team = users;
  me = person ?? { name: "Staff" };
  me.presence = presence?.reason === "meeting" ? "meeting" : presence?.available ? "online" : "off";
  cur = current;
  selected = cur.phone;
  receipt = inbound;
  cur.owner = "waiting";
  cur.reason = problem || (!connected ? "Configure the sales backend webhook in Settings."
    : !receipt ? "Send a customer message to start." : "Processing or not visible to this user. Check as manager.");
  cur.trace = [];
  if (thread?.accessible) {
    const a = thread.answering;
    cur.owner = { agent: "agent", holding: "requested", staff: "staff", covering: "resumed" }[a.answering];
    cur.staff = a.staff;
    cur.reason = `Agent covering: ${a.reason?.replaceAll("_", " ") ?? "staff unavailable"}.`;
    cur.trace = thread.trace.reverse().map((e) => ({
      at: new Date(e.at), kind: e.action.endsWith("cover") ? "agent" : "handoff",
      text: `${e.actor}: ${e.action.replace("conversation.", "")} · ${e.detail}`,
    }));
    cur.messages = state.conversations.find((t) => t.contact === selected).messages.map((m) => mapMessage(m, thread.authors));
    for (const entry of cur.trace) cur.messages.push({ ...entry, who: "system" });
    cur.messages.sort((a, b) => a.at - b.at);
  }
  renderPicker();
  renderRail();
  $("#presence").disabled = !presence;
  $("#salesChips").replaceChildren(...team.map((u) => {
    const chip = node("button", "chip");
    chip.setAttribute("role", "tab");
    chip.setAttribute("aria-selected", String(u.id === me.id));
    if (u === me) chip.append(node("span", `dot ${me.presence}`));
    chip.append(u.name + (u.role === "sales" ? "" : ` (${u.role})`));
    chip.onclick = () => {
      if (me === u) return;
      me = u;
      const box = $("textarea", phones.sales);
      box.value = "";
      box.dispatchEvent(new Event("input"));
      switchView();
    };
    return chip;
  }));
  if (backend) {
    const signIn = node("button", "chip add", "+ Sign in");
    signIn.onclick = () => openSignIn();
    $("#salesChips").append(signIn);
    if (team.includes(me)) {
      const signOut = node("button", "chip quiet", "Sign out");
      signOut.title = `Sign ${me.name} out of the sales pane`;
      signOut.onclick = () => void signOutMe();
      $("#salesChips").append(signOut);
    }
  } else $("#salesChips").textContent = "Not connected";
  renderSales(thread);
  for (const side of Object.keys(phones)) renderChat(side);
  $(".stage").inert = false;
}

function renderSales(thread) {
  const root = phones.sales;
  const head = $(".wa-head", root);
  const title = node("span", "title");
  title.append(node("b", "", cur.name), node("small", "", `${fmtPhone(cur.phone)} · ${
    windowOpen(cur) ? `${Math.ceil(windowLeftMs(cur) / 3600000)}h left` : "Window closed"}`));
  head.replaceChildren(node("span", `avatar sm av-${cur.av}`, cur.name[0]), title);
  // Real WhatsApp has no in-chat Assign / Take over / Hand back banner; handoff is automatic.
  const banner = $(".banner", root);
  banner.hidden = true;
  banner.replaceChildren();
  const manager = me.role === "manager" || me.role === "admin";
  const allowed = thread?.accessible && (
    manager || thread.assigned_to === me.name || thread.answering?.staff === me.name
  );
  const locked = !allowed || !windowOpen(cur);
  $(".field-wrap", root).hidden = $(".send", root).hidden = locked;
  const lock = $(".composer-lock", root);
  lock.hidden = !locked;
  lock.textContent = !backend ? "Connect the local sales backend to reply."
    : !team.length ? "Sign in a staff account to reply."
    : me.must_change_password ? `Set a new password for ${me.name} to reply.`
    : !receipt ? "Waiting for a customer message." : !windowOpen(cur)
    ? "24-hour window closed. Only approved templates are allowed."
    : !allowed ? (cur.staff ? `Handled by ${cur.staff}.` : "AI agent is handling this chat.") : "";
}

async function change(op, data) {
  try {
    await staff(op, data);
  } catch (error) {
    fail(error);
    viewKey = undefined;
    await refresh().catch(fail);
    return false;
  }
  show("Updated by the sales backend.");
  await refresh().catch(fail);
  return true;
}

function salesSend({ text }) {
  return change("messages", { text });
}

function base64(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

// Encrypts {...values, nonce} with the backend's one-time RSA-OAEP challenge key, so readable
// usernames and passwords never leave this page (the simulator server only relays the envelope).
async function sealed(values) {
  if (!globalThis.crypto?.subtle) throw new Error("This browser cannot encrypt the sign-in. Open the simulator on 127.0.0.1.");
  const challenge = await api("staff", { op: "challenge" });
  const spki = Uint8Array.from(atob(challenge.public_key), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("spki", spki, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
  const plain = new TextEncoder().encode(JSON.stringify({ ...values, nonce: challenge.nonce }));
  return { nonce: challenge.nonce, ciphertext: base64(await crypto.subtle.encrypt({ name: "RSA-OAEP" }, key, plain)) };
}

let changingFor;
function openSignIn(person) {
  changingFor = person;
  const target = $("#signInForm");
  target.reset();
  for (const group of target.querySelectorAll("[data-mode]")) {
    const on = group.dataset.mode === (person ? "change" : "login");
    group.hidden = !on;
    for (const input of group.querySelectorAll("input")) input.disabled = !on;
  }
  $("#signInTitle").textContent = person ? `Set a new password for ${person.name}` : "Sign in to the sales pane";
  $("[type=submit]", target).textContent = person ? "Change password" : "Sign in";
  $("[role=alert]", target).textContent = "";
  if (!$("#signIn").open) $("#signIn").showModal();
}

async function submitSignIn(event) {
  event.preventDefault();
  const target = event.currentTarget;
  const submit = $("[type=submit]", target);
  const values = Object.fromEntries(new FormData(target));
  submit.disabled = true;
  try {
    let who;
    if (changingFor) {
      if (values.next !== values.repeat) throw new Error("The new passwords do not match.");
      who = await api("staff", { op: "password", user: changingFor.id,
        ...(await sealed({ current_password: values.current, new_password: values.next })) });
    } else {
      who = await api("staff", { op: "login",
        ...(await sealed({ username: values.username.trim().toLowerCase(), password: values.password })) });
    }
    me = who;
    if (who.must_change_password) openSignIn(who);
    else {
      $("#signIn").close();
      show(changingFor ? `New password set for ${who.name}.` : `Signed in as ${who.name}.`);
    }
    switchView();
  } catch (error) {
    $("[role=alert]", target).textContent = error.message;
  } finally {
    submit.disabled = false;
  }
}

async function signOutMe() {
  const who = me;
  try {
    await staff("logout");
    show(`${who.name} signed out of the sales pane.`);
  } catch (error) { fail(error); }
  me = { name: "Staff", presence: "off" };
  switchView();
}

function messageOptions() {
  $("#options").showModal();
}

async function customerSend({ text }) {
  const contact = cur;
  const options = $("#options form");
  const { adId, ageHours, image } = Object.fromEntries(new FormData(options));
  try {
    const event = await api("inbound", {
      name: contact.name, from: contact.phone, type: image ? "image" : "text",
      content: image || text, ageHours: Number(ageHours),
      adId: adId || (!contact.messages.length && contact.adId) || "",
    });
    if (selected === contact.phone) options.reset();
    report(event);
  } catch (error) {
    fail(error);
    return false;
  }
  await refresh().catch(fail);
  return true;
}

async function emitStatus(m, status) {
  try {
    report(await api("status", { id: m.id, status }));
    await refresh();
  } catch (error) { fail(error); }
}

onSubmit("status", "status", [], async (event) => { await refresh(); report(event); });
onSubmit("addForm", "prospect", [], async (entry) => {
  $("#addDialog").close();
  selectCustomer(entry);
  show(`${entry.name} saved locally.`);
});
$("#options form").onsubmit = (e) => {
  e.preventDefault();
  $("#options").close();
  if (e.target.elements.image.value.trim()) void customerSend({ text: "" });
  else show("Message options applied to the next customer message.");
};
$("#addCancel").onclick = () => $("#addDialog").close();
$("#signInForm").onsubmit = submitSignIn;
$("#signInCancel").onclick = () => $("#signIn").close();
$("#cancelOptions").onclick = () => { $("#options form").reset(); $("#options").close(); };
$("#options").oncancel = () => $("#options form").reset();
$("#customerPicker").onclick = openPicker;
$("#drawerClose").onclick = $("#scrim").onclick = closeDrawer;
$("#labels").onchange = () => renderChat("customer");
$("#presence").onchange = (e) => change("meeting", { minutes: e.target.value === "meeting" ? 30 : 0 });
$("#settingsBtn").onclick = (e) => openMenu(e.currentTarget, [
  menuButton({ icon: "gear", label: "Business configuration", onClick: openDrawer }),
  menuButton({ icon: "inbox", label: "Webhook history", onClick: () => {
    $("#inspector").open = true;
    $("#inspector").scrollIntoView();
    refresh().catch(fail);
  } }),
], { align: "right" });
for (const [id, label] of Object.entries({ agent: "Agent answering", requested: "Handover requested",
  mine: "Salesperson handling", resumed: "Agent resumed", other: "Someone else's chat", closed: "24-hour window closed" })) {
  const link = node("a", "seg-btn", label);
  link.href = `demo.html#${id}`;
  link.target = "_blank";
  link.rel = "noopener";
  $("#scenarioBtns").append(link);
}
hydrateIcons();
buildPhone("customer");
buildPhone("sales");
$(".wa-head", phones.customer).innerHTML = `<span class="avatar sm av-biz">GS</span>
  <span class="title"><b>Griha Sajja Decor</b><small>Business account</small></span>
  <button class="icon-btn" aria-label="Next message options">${svg("more")}</button>`;
$(".wa-head button", phones.customer).onclick = messageOptions;
$(".stage").inert = true;
async function poll() {
  try {
    const first = !cur;
    const state = await refresh(first);
    if (first && state) {
      hydrate(state.config);
      show(state.config.webhook ? "Live local test · sample scenarios open separately." : "No webhook configured. Events are saved for replay.");
    }
  } catch (error) { fail(error); }
  setTimeout(poll, 2000);
}
poll();
