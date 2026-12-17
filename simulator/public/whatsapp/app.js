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
}

function report(event) {
  show(event.delivery.detail, !event.delivery.ok);
}

async function refresh(full = true) {
  const state = await api("state");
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
  form("chats").replaceChildren(...(state.conversations.length
    ? state.conversations.map(renderThread) : ["No conversations yet. Send a prospect enquiry to start one."]));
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

function renderThread({ contact, windowOpen, messages }) {
  const thread = document.createElement("div");
  thread.className = "thread";
  const title = document.createElement("h3");
  title.textContent = `+${contact} - 24-hour window ${windowOpen ? "open" : "closed (templates only)"}`;
  const bubbles = document.createElement("div");
  bubbles.className = "bubbles";
  for (const message of messages) {
    const bubble = document.createElement("div");
    bubble.className = `bubble ${message.direction}`;
    const meta = document.createElement("small");
    meta.textContent = `${new Date(message.time).toLocaleString()} - ${message.status}`;
    bubble.append(message.summary, meta);
    bubbles.append(bubble);
  }
  thread.append(title, bubbles);
  return thread;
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
  await refresh();
  show("Settings saved for this session.");
});
for (const [id, numeric] of [["inbound", ["ageHours"]], ["status", []]]) {
  onSubmit(id, id, numeric, async (event) => {
    await refresh();
    report(event);
  });
}
form("verify").addEventListener("click", buttonTask(form("verify"), async () => {
  await api("verify", {});
  show("Webhook verification succeeded.");
}));
form("refresh").addEventListener("click", buttonTask(form("refresh"), async () => {
  await refresh();
  show("History refreshed.");
}));
refresh().then(({ config: settings }) => {
  hydrate(settings);
  show(settings.webhook
    ? `Ready. Events go to ${settings.webhook}`
    : "Ready. No webhook configured: events are saved in history and can be replayed.");
  // Replies from the connected backend arrive asynchronously, so keep the chat current.
  setInterval(() => refresh(false).catch(() => undefined), 2000);
}).catch((error) => show(error.message, true));
