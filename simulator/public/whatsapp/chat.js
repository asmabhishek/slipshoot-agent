"use strict";

/* ---------- Icons ---------- */
const WA_LOGO = "M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.4-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.92-2.2-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.22 3.07.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.7.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35m-5.42 7.4h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.88 9.89-9.88 2.64 0 5.12 1.03 6.99 2.9a9.83 9.83 0 0 1 2.89 6.99c0 5.45-4.44 9.88-9.88 9.88m8.41-18.3A11.82 11.82 0 0 0 12.05 0C5.5 0 .16 5.34.16 11.89c0 2.1.55 4.14 1.59 5.95L.06 24l6.3-1.65a11.88 11.88 0 0 0 5.68 1.45h.01c6.55 0 11.89-5.34 11.89-11.89 0-3.18-1.24-6.17-3.48-8.41";

const PATHS = {
  send: "M2.01 21L23 12 2.01 3 2 10l15 2-15 2z",
  mic: "M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z",
  attach: "M16.5 6v11.5c0 2.21-1.79 4-4 4s-4-1.79-4-4V5c0-1.38 1.12-2.5 2.5-2.5s2.5 1.12 2.5 2.5v10.5c0 .55-.45 1-1 1s-1-.45-1-1V6H10v9.5c0 1.38 1.12 2.5 2.5 2.5s2.5-1.12 2.5-2.5V5c0-2.21-1.79-4-4-4S7 2.79 7 5v12.5c0 3.04 2.46 5.5 5.5 5.5s5.5-2.46 5.5-5.5V6h-1.5z",
  emoji: "M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm3.5-9c.83 0 1.5-.67 1.5-1.5S16.33 8 15.5 8 14 8.67 14 9.5s.67 1.5 1.5 1.5zm-7 0c.83 0 1.5-.67 1.5-1.5S9.33 8 8.5 8 7 8.67 7 9.5 7.67 11 8.5 11zm3.5 6.5c2.33 0 4.31-1.46 5.11-3.5H6.89c.8 2.04 2.78 3.5 5.11 3.5z",
  camera: "M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM9 2L7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17L15 2H9zm3 15c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5z",
  more: "M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z",
  back: "M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z",
  call: "M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z",
  video: "M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z",
  gear: "M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z",
  doc: "M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z",
  image: "M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z",
  template: "M20 2H4c-1.1 0-1.99.9-1.99 2L2 22l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 9h12v2H6V9zm8 5H6v-2h8v2zm4-6H6V6h12v2z",
  person: "M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z",
  audio: "M12 3v9.28a4 4 0 1 0 2 3.45V7h4V3h-6z",
  add: "M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z",
  chev: "M16.59 8.59L12 13.17 7.41 8.59 6 10l6 6 6-6z",
  close: "M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z",
  verified: "M23 12l-2.44-2.79.34-3.69-3.61-.82-1.89-3.2L12 2.96 8.6 1.5 6.71 4.69 3.1 5.5l.34 3.7L1 12l2.44 2.79-.34 3.7 3.61.82L8.6 22.5l3.4-1.47 3.4 1.46 1.89-3.19 3.61-.82-.34-3.69L23 12zm-12.91 4.72l-3.8-3.81 1.48-1.48 2.32 2.33 5.85-5.87 1.48 1.48-7.33 7.35z",
  inbox: "M19 3H4.99c-1.11 0-1.98.89-1.98 2L3 19c0 1.1.88 2 1.99 2H19c1.1 0 2-.9 2-2V5c0-1.11-.9-2-2-2zm0 12h-4c0 1.66-1.35 3-3 3s-3-1.34-3-3H4.99V5H19v10z",
  swap: "M6.99 11L3 15l3.99 4v-3H14v-2H6.99v-3zM21 9l-3.99-4v3H10v2h7.01v3L21 9z",
  done: "M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z",
};

function svg(name, cls = "ic") {
  const hand = name === "wa"
    ? `<path d="${WA_LOGO}"/>`
    : `<path d="${PATHS[name]}"/>`;
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${hand}</svg>`;
}

function hydrateIcons(root = document) {
  for (const node of root.querySelectorAll("i[data-ic]")) {
    node.outerHTML = svg(node.dataset.ic, `ic ${node.className}`.trim());
  }
}

/* ---------- Data ---------- */
const $ = (selector, root = document) => root.querySelector(selector);
const hm = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const fmtPhone = (p) => (p.startsWith("91") && p.length === 12 ? `+91 ${p.slice(2, 7)} ${p.slice(7)}`
  : p.startsWith("1") && p.length === 11 ? `+1 ${p.slice(1, 4)} ${p.slice(4, 7)} ${p.slice(7)}` : `+${p}`);
/* ---------- Owner states ---------- */
const OWNERS = {
  agent: { step: 0, emoji: "\u{1F916}", title: "AI agent", cls: "agent", note: () => "The agent replies to the customer." },
  requested: { step: 1, emoji: "\u{1F64B}", title: "Handover requested", cls: "warn", note: () => "Agent answers facts only. It does not sell, quote or confirm." },
  staff: { step: 2, emoji: "\u{1F464}", title: (c) => c.staff, cls: "staff", note: (c) => `${c.staff} replies. The agent stays silent.` },
  resumed: { step: 3, emoji: "\u{1F916}", title: "AI agent (resumed)", cls: "agent", note: (c) => c.reason || `${c.staff} is away, so the agent covers this chat.` },
  waiting: { step: -1, emoji: "...", title: "Waiting", cls: "warn", note: (c) => c.reason },
};
const STEPS = [
  ["Agent", "Agent replies"],
  ["Handover requested", "Facts only, no selling"],
  ["Salesperson", "Agent is silent"],
  ["Agent resumed", "Salesperson away, customer waiting"],
];
const PRESENCE_TEXT = { online: "Online", meeting: "In a meeting", off: "Away (off hours)" };
const windowLeftMs = (c) => {
  const last = [...c.messages].reverse().find((m) => m.who === "customer");
  return last ? last.at.getTime() + 24 * 3600000 - Date.now() : 0;
};
const windowOpen = (c) => windowLeftMs(c) > 0;
const ownerTitle = (c) => { const t = OWNERS[c.owner].title; return typeof t === "function" ? t(c) : t; };
/* ---------- Small UI helpers ---------- */
let toastTimer;
function toast(text) {
  const t = $("#toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

let menuEl = null;
let menuAnchor = null;
function closeMenu() {
  if (menuEl) menuEl.remove();
  if (menuAnchor) menuAnchor.setAttribute("aria-expanded", "false");
  menuEl = menuAnchor = null;
}
function openMenu(anchor, nodes, { align = "left", matchWidth = false } = {}) {
  if (menuAnchor === anchor) return closeMenu();
  closeMenu();
  const el = document.createElement("div");
  el.className = "menu";
  el.setAttribute("role", "menu");
  el.append(...nodes);
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  if (matchWidth) { el.style.width = `${r.width}px`; el.style.maxWidth = "none"; }
  const left = align === "right" ? r.right - el.offsetWidth : r.left;
  el.style.left = `${Math.max(8, Math.min(left, innerWidth - el.offsetWidth - 8))}px`;
  const below = r.bottom + 4;
  el.style.top = `${below + el.offsetHeight > innerHeight - 8 ? Math.max(8, r.top - el.offsetHeight - 4) : below}px`;
  anchor.setAttribute("aria-expanded", "true");
  menuEl = el;
  menuAnchor = anchor;
  const first = el.querySelector("button");
  if (first) first.focus({ preventScroll: true });
}
function menuButton({ icon, label, onClick, cls = "" }) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.setAttribute("role", "menuitem");
  if (icon) b.insertAdjacentHTML("beforeend", svg(icon));
  b.append(label);
  b.addEventListener("click", () => { closeMenu(); onClick?.(); });
  return b;
}
document.addEventListener("click", (e) => {
  if (menuEl && !menuEl.contains(e.target) && !(menuAnchor && menuAnchor.contains(e.target))) closeMenu();
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  closeMenu();
  closeDrawer();
});

/* ---------- Phones ---------- */
const phones = { customer: $("#customerPhone"), sales: $("#salesPhone") };
function buildPhone(side) {
  const root = phones[side];
  root.innerHTML = `
    <div class="status-bar"><span>9:41</span><span class="sb-icons"><i class="sig"></i><i class="bat"></i></span></div>
    <div class="wa-head"></div>
    <div class="banner" hidden></div>
    <div class="wa-chat" tabindex="0" aria-live="polite"></div>
    <div class="wa-composer">
      <div class="field-wrap">
        <button type="button" class="icon-btn" data-act="emoji" aria-haspopup="menu" aria-expanded="false" aria-label="Emoji">${svg("emoji")}</button>
        <textarea rows="1" placeholder="Message" aria-label="Message"></textarea>
        <button type="button" class="icon-btn" data-act="attach" aria-haspopup="menu" aria-expanded="false" aria-label="Attach">${svg("attach")}</button>
        <button type="button" class="icon-btn" data-act="camera" aria-label="Camera">${svg("camera")}</button>
      </div>
      <button type="button" class="send" aria-label="Voice message">${svg("mic")}</button>
      <div class="composer-lock" hidden></div>
    </div>`;
  const box = $("textarea", root);
  const send = $(".send", root);
  const syncSend = () => {
    const has = box.value.trim() !== "";
    send.innerHTML = svg(has ? "send" : "mic");
    send.setAttribute("aria-label", has ? "Send" : "Voice message");
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 96)}px`;
  };
  const submit = async () => {
    const text = box.value.trim();
    if (!text) return toast("Voice notes are not simulated.");
    if (send.disabled || box.readOnly) return;
    box.readOnly = send.disabled = true;
    try {
      const sent = await (side === "customer" ? customerSend : salesSend)({ text });
      if (sent !== false && box.value.trim() === text) box.value = "";
    } finally {
      box.readOnly = send.disabled = false;
    }
    syncSend();
  };
  box.addEventListener("input", syncSend);
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
  });
  send.addEventListener("click", submit);
  $('[data-act="camera"]', root).addEventListener("click", () => attachFile(side, "image/*"));
  $('[data-act="emoji"]', root).addEventListener("click", (e) => {
    const grid = document.createElement("div");
    grid.className = "emoji-grid";
    for (const emoji of ["\u{1F600}", "\u{1F60A}", "\u{1F602}", "\u{1F60D}", "\u{1F44D}", "\u{1F64F}", "\u{1F389}", "\u{2764}\u{FE0F}", "\u{1F44B}", "\u{1F914}", "\u{1F62E}", "\u{1F622}", "\u{1F4AF}", "\u{1F525}", "\u{2705}", "\u{1F6D2}", "\u{1F6CB}\u{FE0F}", "\u{1FA9F}", "\u{1F4E6}", "\u{1F69A}", "\u{1F4B8}", "\u{23F0}", "\u{1F4DE}", "\u{1F64C}"]) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = emoji;
      b.addEventListener("click", () => { box.value += emoji; syncSend(); box.focus(); });
      grid.append(b);
    }
    openMenu(e.currentTarget, [grid]);
  });
  $('[data-act="attach"]', root).addEventListener("click", (e) => {
    const grid = document.createElement("div");
    grid.className = "attach-grid";
    const options = [
      ["doc", "Document", "#7f66ff", () => attachFile(side, "*/*")],
      ["image", "Photo", "#007bfc", () => attachFile(side, "image/*")],
      ...(side === "customer" ? [["more", "Options", "#00a884", messageOptions]] : []),
    ];
    for (const [icon, label, colour, action] of options) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = action ? "" : "off";
      b.innerHTML = `<span class="disc">${svg(icon)}</span>${label}`;
      b.firstElementChild.style.background = colour;
      b.addEventListener("click", () => { closeMenu(); (action ?? (() => toast(`${label} is not simulated.`)))(); });
      grid.append(b);
    }
    openMenu(e.currentTarget, [grid]);
  });
  syncSend();
}

const files = new Map();
function attachFile(side, accept) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  const box = $("textarea", phones[side]);
  const contact = cur;
  input.onchange = () => {
    const file = input.files[0];
    if (!file || contact.phone !== cur.phone) return;
    const id = crypto.randomUUID();
    files.set(id, { file, phone: contact.phone });
    box.value += `[File: ${file.name}, ${file.size} bytes, ${id}]`;
    box.dispatchEvent(new Event("input"));
    toast("Both panes can download this file until reload. Only a reference is sent.");
    box.focus();
  };
  input.click();
}

function dayLabel(d) {
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(new Date()) - start(d)) / 86400000);
  return diff === 0 ? "Today" : diff === 1 ? "Yesterday" : d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}

function tick(status) {
  if (status === "failed") return '<svg class="tick failed" viewBox="0 0 16 11"><path d="M8 1.5v5M8 9.3v.2"/></svg>';
  if (["sent", "accepted"].includes(status)) return '<svg class="tick" viewBox="0 0 16 11"><path d="M2.5 5.8l3.2 3.2L12 2.2"/></svg>';
  return `<svg class="tick ${status === "read" ? "read" : ""}" viewBox="0 0 16 11"><path d="M1 5.8L4.2 9 10.5 2.2M5.2 8.3l.9.8L13 2.2"/></svg>`;
}

function node(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function bubble(m, side, tail) {
  const mine = side === "customer" ? m.who === "customer" : m.who !== "customer";
  const el = node("div", `msg ${mine ? "out" : "in"}${tail ? " tail" : ""}`);
  if (side === "sales" && m.ad) el.append(node("span", "tag ad", `Meta ad ${m.ad}`));
  if (m.who === "agent") el.append(node("span", "tag agent", "AI Agent"));
  if (m.who === "staff") el.append(node("span", "tag staff", m.by));
  if (m.media === "template") el.append(node("span", "tag agent", "Template"));
  let offset = 0;
  for (const match of m.text.matchAll(/\[File: [^\n]*?, ([a-f0-9-]{36})\]/g)) {
    const attachment = files.get(match[1]);
    if (attachment?.phone !== cur.phone) continue;
    const link = node("a", "", `Download ${attachment.file.name}`);
    link.download = attachment.file.name;
    link.href = "#";
    link.onclick = () => {
      const url = URL.createObjectURL(attachment.file);
      link.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    };
    el.append(m.text.slice(offset, match.index), link);
    offset = match.index + match[0].length;
  }
  el.append(m.text.slice(offset));
  const meta = node("span", "meta");
  meta.title = m.status;
  meta.append(hm(m.at));
  if (mine) meta.insertAdjacentHTML("beforeend", tick(m.status));
  el.append(meta);
  if (side === "sales" && mine) {
    const chev = node("button", "chev has");
    chev.type = "button";
    chev.setAttribute("aria-label", "Message options");
    chev.setAttribute("aria-haspopup", "menu");
    chev.setAttribute("aria-expanded", "false");
    chev.innerHTML = svg("chev");
    chev.addEventListener("click", (e) => {
      e.stopPropagation();
      openMenu(chev, ["sent", "delivered", "read", "failed"].map((status) =>
        menuButton({ icon: "done", label: `Emit "${status}" status`, onClick: () => emitStatus(m, status) })), { align: "right" });
    });
    el.append(chev);
  }
  return el;
}

function renderChat(side) {
  const chat = $(".wa-chat", phones[side]);
  const stick = chat.dataset.phone !== cur.phone || chat.scrollHeight - chat.scrollTop - chat.clientHeight < 80;
  chat.dataset.phone = cur.phone;
  chat.replaceChildren(node("div", "sys note", "Simulated chat. Use test data only."));
  let lastDay = "";
  let lastSide = "";
  for (const m of cur.messages) {
    if (m.who === "system" && side === "customer") continue;
    const day = dayLabel(m.at);
    if (day !== lastDay) { chat.append(node("div", "day", day)); lastDay = day; lastSide = ""; }
    if (m.who === "system") {
      chat.append(node("div", "sys event", m.text));
      lastSide = "";
      continue;
    }
    const mine = side === "customer" ? m.who === "customer" : m.who !== "customer";
    chat.append(bubble(m, side, lastSide !== (mine ? "out" : "in")));
    lastSide = mine ? "out" : "in";
  }
  if (cur.messages.length === 0) {
    chat.append(node("div", "sys", side === "customer"
      ? `No messages yet. Type below as ${cur.name} to start the enquiry.`
      : "Waiting for the first customer message."));
  }
  if (cur.typing) {
    const t = node("div", `typing${side === "sales" ? " out" : ""}`);
    t.innerHTML = "<i></i><i></i><i></i>";
    chat.append(t);
  }
  if (side === "customer") chat.classList.toggle("no-tags", !$("#labels").checked);
  if (stick || cur.typing) chat.scrollTop = chat.scrollHeight;
}

function renderPicker() {
  const picker = $("#customerPicker");
  picker.replaceChildren();
  picker.insertAdjacentHTML("beforeend", `<span class="avatar sm av-${cur.av}"></span><span class="who"><b></b><small></small></span>${svg("chev")}`);
  $(".avatar", picker).textContent = cur.name.split(" ").map((p) => p[0]).join("").slice(0, 2);
  $("b", picker).textContent = cur.name;
  $("small", picker).textContent = `${fmtPhone(cur.phone)}${cur.adId ? " \u00B7 via Meta ad" : ""}`;
}

function openPicker(e) {
  const nodes = customers.map((c) => {
    const b = node("button");
    b.type = "button";
    b.setAttribute("role", "menuitem");
    b.innerHTML = `<span class="avatar sm av-${c.av}"></span><span class="item-who"><b></b><small></small></span><span class="badge"></span>`;
    $(".avatar", b).textContent = c.name.split(" ").map((p) => p[0]).join("").slice(0, 2);
    $("b", b).textContent = c.name;
    const last = c.messages.filter((m) => m.who !== "system").at(-1);
    $("small", b).textContent = fmtPhone(c.phone) + (last ? ` - ${last.text}` : "");
    const badge = $(".badge", b);
    badge.textContent = c.owner ? ownerTitle(c) : `${c.messages.length} messages`;
    badge.classList.add(c.owner === "staff" ? "staff" : c.owner === "requested" ? "warn" : "x");
    b.addEventListener("click", () => { closeMenu(); selectCustomer(c); });
    return b;
  });
  nodes.push(document.createElement("hr"));
  const add = menuButton({ icon: "add", label: "Add new prospect...", cls: "add", onClick: openAdd });
  nodes.push(add);
  openMenu(e.currentTarget, nodes, { matchWidth: true });
}

function renderRail() {
  const c = cur;
  const owner = OWNERS[c.owner];
  const card = $("#ownerCard");
  card.className = `owner-card ${owner.cls}`;
  card.innerHTML = `<span class="emo">${owner.emoji}</span><div><b></b><small></small></div>`;
  $("b", card).textContent = ownerTitle(c);
  $("small", card).textContent = owner.note(c);
  const steps = $("#steps");
  steps.replaceChildren(...STEPS.map(([title, note], i) => {
    const li = node("li", i === owner.step ? "on" : "");
    li.append(node("span", "", title));
    li.firstChild.append(node("small", "", note));
    return li;
  }));
  $("#presenceLabel").textContent = `${me.name}'s availability`;
  $("#presence").value = me.presence;
  const trace = $("#trace");
  trace.replaceChildren(...(c.trace.length ? [...c.trace].reverse().map((t) => {
    const li = node("li", t.kind);
    li.append(node("time", "", hm(t.at)), t.text);
    return li;
  }) : [node("li", "", c.owner === "requested" ? "Waiting for a salesperson." : "No handoff yet.")]));
}

function openDrawer() { $("#drawer").hidden = false; $("#scrim").hidden = false; $("#drawer input").focus(); }
function closeDrawer() { $("#drawer").hidden = true; $("#scrim").hidden = true; }
function openAdd() { $("#addForm").reset(); $("#addDialog").showModal(); $("#addForm input").focus(); }
