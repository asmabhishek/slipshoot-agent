const form = (id) => document.getElementById(id);
const notice = form("notice");
const config = form("config");
const outbound = form("status").elements.namedItem("id");
const inbound = form("inbound");
const imageFile = inbound.elements.namedItem("imageFile");
const messageType = inbound.elements.namedItem("type");
const messageContent = inbound.elements.namedItem("content");
const imagePreview = form("imagePreview");
const maxImageBytes = 5 * 1024 * 1024;
let previewUrl;
const sampleImages = [
  ["DEC-CUSH-01", "Block-print cushion"],
  ["DEC-VASE-01", "Ceramic vase"],
  ["DEC-ART-01", "Canvas wall art"],
  ["DEC-LAMP-01", "Pendant lamp"],
  ["DEC-LAMP-02", "Brass diya lamp"],
  ["DEC-RUG-01", "Dhurrie rug"],
  ["DEC-MIRR-01", "Round mirror"],
  ["DEC-PLNT-01", "Hanging planter"],
];
const sampleProductIds = new Set(sampleImages.map(([productId]) => productId));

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
    const body = document.createElement("p");
    body.textContent = message.products?.length
      ? message.summary
        .replace(/^[ \t]*\d+\.[ \t].+?[ \t]+-[ \t]*₹[\d,]+[ \t]+\[DEC-[A-Z0-9-]+\][ \t]*$/gm, "")
        .replace(/\n{2,}/g, "\n")
        .trim()
      : message.summary;
    bubble.append(body);
    for (const product of message.products ?? []) {
      bubble.append(renderProductCard(product, contact));
    }
    bubble.append(meta);
    bubbles.append(bubble);
  }
  thread.append(title, bubbles);
  return thread;
}

function renderProductCard(product, contact) {
  const card = document.createElement("article");
  card.className = "product-card";
  if (sampleProductIds.has(product.productId)) {
    const image = document.createElement("img");
    image.src = `/whatsapp/sample-images/${product.productId}.png`;
    image.alt = `Catalogue product: ${product.name}`;
    card.append(image);
  } else {
    const placeholder = document.createElement("div");
    placeholder.className = "product-image-placeholder";
    placeholder.textContent = "Catalogue product";
    card.append(placeholder);
  }

  const details = document.createElement("div");
  details.className = "product-details";
  const name = document.createElement("strong");
  name.textContent = product.name;
  const price = document.createElement("span");
  price.textContent = product.price;
  const reference = document.createElement("small");
  reference.textContent = product.productId;
  const select = document.createElement("button");
  select.type = "button";
  select.textContent = `Ask about item ${product.number}`;
  select.addEventListener("click", () => {
    inbound.elements.namedItem("from").value = contact;
    messageType.value = "text";
    updateInboundMode();
    messageContent.value = String(product.number);
    messageContent.focus();
    show(`Ready to ask about ${product.name}. Send the enquiry to continue.`);
  });
  details.append(name, price, reference, select);
  card.append(details);
  return card;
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
onSubmit("status", "status", [], async (event) => {
  await refresh();
  report(event);
});
inbound.addEventListener("submit", (event) => {
  event.preventDefault();
  void buttonTask(inbound.querySelector('button[type="submit"]'), async () => {
    const data = Object.fromEntries(new FormData(inbound));
    delete data.imageFile;
    data.ageHours = Number(data.ageHours);
    if (data.type === "image") {
      const file = imageFile.files[0];
      if (!file) throw new Error("Choose a photo or select a synthetic sample.");
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        throw new Error("Photo must be JPEG, PNG or WebP.");
      }
      if (file.size > maxImageBytes) throw new Error("Photo must be 5 MB or smaller.");
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      data.sha256 = btoa(String.fromCharCode(...new Uint8Array(digest)));
      data.mimeType = file.type;
      data.caption = data.content;
      data.content = file.name;
    }
    const result = await api("inbound", data);
    await refresh();
    report(result);
  })();
});
function updateInboundMode() {
  const isImage = messageType.value === "image";
  form("contentLabel").firstChild.textContent = isImage ? "Photo caption (optional) " : "Message text ";
  messageContent.required = !isImage;
  messageContent.placeholder = isImage ? "For example: I like this vase" : "Type a message";
  form("imageFileLabel").hidden = !isImage;
  form("imageHelp").hidden = !isImage;
  form("sampleImages").hidden = !isImage;
  imagePreview.hidden = !isImage || !imageFile.files[0];
}
messageType.addEventListener("change", updateInboundMode);
updateInboundMode();
imageFile.addEventListener("change", () => {
  imagePreview.replaceChildren();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  if (!imageFile.files[0]) {
    previewUrl = undefined;
    imagePreview.hidden = true;
    return;
  }
  const image = document.createElement("img");
  image.alt = "Selected product photo preview";
  previewUrl = URL.createObjectURL(imageFile.files[0]);
  image.src = previewUrl;
  imagePreview.append(image);
  imagePreview.hidden = messageType.value !== "image";
});
for (const [productId, name] of sampleImages) {
  const card = document.createElement("figure");
  const image = document.createElement("img");
  image.src = `/whatsapp/sample-images/${productId}.png`;
  image.alt = `Synthetic sample: ${name}`;
  const caption = document.createElement("figcaption");
  caption.textContent = name;
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Use sample";
  button.addEventListener("click", buttonTask(button, async () => {
    const response = await fetch(image.src);
    if (!response.ok) throw new Error("Could not load the synthetic sample image.");
    const file = new File([await response.blob()], `${productId}.png`, { type: "image/png" });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    imageFile.files = transfer.files;
    imageFile.dispatchEvent(new Event("change", { bubbles: true }));
    show(`${name} selected. Send the photo to test catalogue matching.`);
  }));
  card.append(image, caption, button);
  form("sampleImages").append(card);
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
