/* ui.js — Solance
   One script for every page. body[data-page] picks what runs:
   "chat" (index.html), "login" (login.html), "settings" and "advanced".
   Accounts use a name and a password, kept on this device. You stay signed in until you sign out.
   No build step and no dependencies. */

/* ---------- Configuration ---------- */

// The on-device engine. It is replaced each time a model loads.
let wllama = null;

// Direct link to the .gguf model file. Swap models here.
const MODEL_URL = [
  "https:/",
  "huggingface.co",
  "Sol-ance",
  "solance-1.5b-v1.1-GGUF",
  "resolve",
  "main",
  "solance-1.5b-v1.1-Q4_K_M.gguf",
].join("/");

const WLLAMA_MODULE_URL = "https://cdn.jsdelivr.net/npm/@wllama/wllama@2/esm/index.js";
const WASM_PATHS = {
  "single-thread/wllama.wasm": "https://cdn.jsdelivr.net/npm/@wllama/wllama@2/esm/single-thread/wllama.wasm",
  "multi-thread/wllama.wasm": "https://cdn.jsdelivr.net/npm/@wllama/wllama@2/esm/multi-thread/wllama.wasm",
};

// Qwen ChatML end-of-turn and end-of-text token ids.
const STOP_TOKENS = [151645, 151643];
const DEFAULT_PERSONA = "You are Solance, a helpful, accurate, and grounded AI assistant.";
const MAX_SAVED_CHATS = 50;
const MIN_PASSWORD = 8;
const PBKDF2_ITERATIONS = 150000;

// Names: 2–40 letters or numbers, with spaces, dots, dashes and apostrophes allowed after the first character.
const NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} ._'’-]{1,39}$/u;

// Markings under the temperature slider. Each one sets the real value.
const TONES = [
  { v: 0.1, label: "Precise" },
  { v: 0.3, label: "Focused" },
  { v: 0.5, label: "Balanced" },
  { v: 0.7, label: "Creative" },
  { v: 0.9, label: "Wild" },
];

// Questions about Sol play the introduction, then answer with SOL_ANSWER. The model is not called.
const SOL_QUESTION = /\b(who|what)('s|’s|\s+is|\s+are|\s+was)?\s+(sol|solance)\b|\b(about|introduce|explain)\s+(sol|solance)\b/i;

const SOL_ANSWER =
  "Sol is a private assistant that runs entirely on this device. It answers from its own knowledge, and your conversations stay in this browser.";

// Scene changes for the 15-second introduction, in milliseconds. Scene 1 starts at once.
const INTRO_TIMELINE = [
  [2000, "2"], [4000, "3"], [6000, "4"], [9000, "5"], [12000, "6"], [13000, "7"], [15000, "end"],
];

const KEYS = Object.freeze({
  theme: "solance.theme",
  sidebar: "solance.sidebar",
  temp: "solance.temp",
  maxTokens: "solance.maxTokens",
  systemPrompt: "solance.systemPrompt",
  accounts: "solance.accounts",
  session: "solance.session",
});

/* ---------- Setup ---------- */

const PAGE = document.body.dataset.page || "chat";
const html = document.documentElement;
const mobileMedia = window.matchMedia("(max-width: 820px)");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const $ = (id) => document.getElementById(id);

// Every element any page uses. A page only touches the ones it has.
const el = {
  sidebarToggle: $("sidebar-toggle"),
  menuBtn: $("menu-btn"),
  scrim: $("scrim"),
  newChat: $("clear-btn"),
  chatsList: $("saved-chats"),
  chatsClear: $("chats-clear"),
  profileLink: $("profile-link"),
  profileAvatar: $("profile-avatar"),
  profileLabel: $("profile-label"),
  chatTitle: $("chat-title"),
  loaderBanner: $("loader-banner"),
  statusDot: $("status-dot"),
  loaderText: $("loader-text"),
  loadBtn: $("load-btn"),
  progressBar: $("progress-bar"),
  stage: $("stage"),
  heroEyebrow: $("hero-eyebrow"),
  heroTitle: $("hero-title"),
  chatLog: $("chat-log"),
  scrollBtn: $("scroll-bottom"),
  chatForm: $("chat-form"),
  composerBox: $("composer-box"),
  composerLabel: $("composer-label"),
  userInput: $("user-input"),
  sendBtn: $("send-btn"),
  toneToggle: $("tone-toggle"),
  toneName: $("tone-name"),
  toneValue: $("tone-value"),
  tonePanel: $("tone-panel"),
  tempSlider: $("temp-slider"),
  toneMarks: $("tone-marks"),
  cutscene: $("cutscene"),
  csSkip: $("cs-skip"),
  csContinue: $("cs-continue"),
  tabSignin: $("tab-signin"),
  tabCreate: $("tab-create"),
  authTitle: $("auth-title"),
  authSub: $("auth-sub"),
  authForm: $("auth-form"),
  authName: $("auth-name"),
  authPass: $("auth-pass"),
  authPass2: $("auth-pass2"),
  confirmRow: $("confirm-row"),
  authSubmit: $("auth-submit"),
  authStatus: $("auth-status"),
  settingsAvatar: $("settings-avatar"),
  settingsName: $("settings-name"),
  settingsSub: $("settings-sub"),
  profileName: $("profile-name"),
  profilePhoto: $("profile-photo"),
  profileRemove: $("profile-remove"),
  profileStatus: $("profile-status"),
  profileSignout: $("profile-signout"),
  profileDelete: $("profile-delete"),
  clearChats: $("settings-clear-chats"),
  maxSlider: $("max-tokens-slider"),
  maxOut: $("max-tokens-value"),
  systemPrompt: $("system-prompt"),
  systemReset: $("system-reset"),
};

/* ---------- Shared helpers ---------- */

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const round1 = (n) => Math.round(n * 10) / 10;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const dateLabel = (ts) =>
  new Date(ts).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// localStorage calls never throw out of these helpers.
const store = {
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch { /* full or blocked */ }
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch { /* ignore */ }
  },
  getJSON(key, fallback) {
    const raw = store.get(key);
    if (raw === null) return fallback;
    try { return JSON.parse(raw); } catch { return fallback; }
  },
  setJSON(key, value) {
    store.set(key, JSON.stringify(value));
  },
};

// Static markup only. User content never goes into these strings.
const ICON = {
  user: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="9" r="3.6"/><path d="M4.9 20c1.4-3.6 4-5.4 7.1-5.4s5.7 1.8 7.1 5.4"/></svg>',
  copy: '<svg class="ico ico-copy" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V7.5A2.5 2.5 0 0 1 7.5 5H15"/></svg>',
  check: '<svg class="ico ico-check" viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="M5 12.6l4.1 4.1L19 7.2"/></svg>',
  trash: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9.5 7V4.8h5V7M6.5 7l.9 12.2h9.2L17.5 7"/></svg>',
};

function paintAvatar(node, profile) {
  node.replaceChildren();
  if (profile?.picture) {
    const img = new Image();
    img.alt = "";
    img.onerror = () => paintAvatar(node, { ...profile, picture: "" });
    img.src = profile.picture;
    node.append(img);
    return;
  }
  const initials = (profile?.name || "").trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((w) => [...w][0]).join("").toUpperCase();
  if (initials) node.textContent = initials;
  else node.innerHTML = ICON.user;
}

// Downscales a picture to a small square JPEG so localStorage stays small.
async function squarePhoto(file, size) {
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    canvas.getContext("2d").drawImage(
      bitmap,
      (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side,
      0, 0, size, size,
    );
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    bitmap.close();
  }
}

let toastTimer = 0;
function toast(message) {
  let node = document.querySelector(".toast");
  if (!node) {
    node = document.createElement("div");
    node.className = "toast";
    node.setAttribute("role", "status");
    document.body.append(node);
  }
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("show"), 2600);
}

// Two presses: the first arms the button for three seconds, the second runs the action.
function armButton(btn, action) {
  if (btn._disarm) {
    btn._disarm();
    action();
    return;
  }
  const restore = btn.innerHTML;
  const timer = setTimeout(() => btn._disarm?.(), 3000);
  btn.classList.add("armed");
  btn.textContent = btn.dataset.confirm || "Confirm?";
  btn._disarm = () => {
    clearTimeout(timer);
    btn.classList.remove("armed");
    btn.innerHTML = restore;
    btn._disarm = null;
  };
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall back below */ }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  area.remove();
  return ok;
}

/* ---------- Theme and settings bridge ---------- */

const readTheme = () => (store.get(KEYS.theme) === "light" ? "light" : "dark");

function applyTheme(theme, persist = true) {
  const next = theme === "light" ? "light" : "dark";
  html.dataset.theme = next;
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", next === "light" ? "#F6F7F9" : "#0D1117");
  document.querySelectorAll('input[name="theme"]').forEach((input) => {
    input.checked = input.value === next;
  });
  if (persist) store.set(KEYS.theme, next);
}

function readSettings() {
  const temp = parseFloat(store.get(KEYS.temp));
  const maxTokens = parseFloat(store.get(KEYS.maxTokens));
  return {
    temp: round1(clamp(Number.isFinite(temp) ? temp : 0.1, 0, 1)),
    maxTokens: Math.round(clamp(Number.isFinite(maxTokens) ? maxTokens : 512, 128, 2048)),
    systemPrompt: (store.get(KEYS.systemPrompt) ?? "").trim(),
  };
}

// app.js reads this object at send time. Its fields are updated in place.
window.SOLANCE_SETTINGS = readSettings();

function commit(patch) {
  Object.assign(window.SOLANCE_SETTINGS, patch);
  for (const [name, value] of Object.entries(patch)) store.set(KEYS[name], String(value));
  window.dispatchEvent(new CustomEvent("solance:settings", { detail: { ...window.SOLANCE_SETTINGS } }));
}

/* ---------- Accounts ---------- */

const readAccounts = () => {
  const all = store.getJSON(KEYS.accounts, {});
  return all && typeof all === "object" ? all : {};
};
const writeAccounts = (all) => store.setJSON(KEYS.accounts, all);
const accountIdFor = (name) => name.trim().toLowerCase();

// Checks the object's own keys only, so a name such as "constructor" is not mistaken for an account.
const ownAccount = (all, id) => (Object.prototype.hasOwnProperty.call(all, id) ? all[id] : null);

function currentAccount() {
  const session = store.getJSON(KEYS.session, null);
  return session?.id ? ownAccount(readAccounts(), session.id) : null;
}

const isSignedIn = () => Boolean(currentAccount());
const displayName = () => (currentAccount()?.name || "").trim();
const firstName = () => displayName().split(/\s+/)[0] || "";
const chatsKey = () => `solance.chats.${currentAccount()?.id ?? "none"}`;
const draftKey = () => `solance.draft.${currentAccount()?.id ?? "none"}`;

function updateAccount(patch) {
  const account = currentAccount();
  if (!account) return;
  const all = readAccounts();
  all[account.id] = { ...account, ...patch };
  writeAccounts(all);
}

const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

// The password is never stored. Only a salted PBKDF2 hash is kept, so sign-in can check it.
async function hashPassword(password, salt) {
  if (!window.crypto?.subtle) {
    throw new Error("This browser can’t protect passwords here. Open Solance over HTTPS.");
  }
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
    key,
    256,
  );
  return toBase64(new Uint8Array(bits));
}

async function createAccount(name, password) {
  const clean = name.trim();
  if (!NAME_PATTERN.test(clean)) return "Use 2–40 letters or numbers for your name.";
  const id = accountIdFor(clean);
  const all = readAccounts();
  if (ownAccount(all, id)) return "That name already has an account on this device. Sign in instead.";
  const salt = crypto.getRandomValues(new Uint8Array(16));
  all[id] = {
    id,
    name: clean,
    salt: toBase64(salt),
    hash: await hashPassword(password, salt),
    picture: "",
    created: Date.now(),
  };
  writeAccounts(all);
  store.setJSON(KEYS.session, { id });
  return null;
}

async function signIn(name, password) {
  const id = accountIdFor(name);
  const account = ownAccount(readAccounts(), id);
  if (!account) return "No account with that name on this device. Create one instead.";
  const hash = await hashPassword(password, fromBase64(account.salt));
  if (hash !== account.hash) return "That password isn’t right.";
  store.setJSON(KEYS.session, { id });
  return null;
}

function signOut() {
  store.remove(KEYS.session);
  location.replace("login.html");
}

function deleteAccount() {
  const account = currentAccount();
  if (!account) return;
  const all = readAccounts();
  delete all[account.id];
  writeAccounts(all);
  store.remove(`solance.chats.${account.id}`);
  store.remove(`solance.draft.${account.id}`);
  store.remove(KEYS.session);
  location.replace("login.html");
}

// Settings and chat need a signed-in account. The sign-in page sends signed-in users onward.
function routeAllowed() {
  const signed = isSignedIn();
  if (PAGE === "login") {
    if (signed) location.replace("index.html");
    return !signed;
  }
  if (!signed) {
    location.replace("login.html");
    return false;
  }
  return true;
}

/* ---------- Greetings ---------- */

const GREETINGS = {
  morning: {
    label: "Morning",
    lines: ["Whenever you’re ready, {name}.", "Morning, {name}. Where shall we start?", "Good morning, {name}. What’s on your mind?"],
  },
  afternoon: {
    label: "Afternoon",
    lines: ["Whenever you’re ready, {name}.", "Afternoon, {name}. What can I help with?", "How’s your afternoon going, {name}?"],
  },
  evening: {
    label: "Evening",
    lines: ["Whenever you’re ready, {name}.", "Evening, {name}. What are we working on?", "Good evening, {name}. Ask me anything."],
  },
  night: {
    label: "Late night",
    lines: ["Late night chat, {name}?", "Still up, {name}? I’m here.", "Burning the midnight oil, {name}?", "Whenever you’re ready, {name}."],
  },
};

const bandFor = (hour) =>
  hour >= 5 && hour < 12 ? "morning"
  : hour >= 12 && hour < 17 ? "afternoon"
  : hour >= 17 && hour < 22 ? "evening"
  : "night";

let greetingBand = "";

// Picks a line for the time of day. It changes when the band changes, not on every tick.
function syncGreeting() {
  const band = bandFor(new Date().getHours());
  if (band === greetingBand) return;
  greetingBand = band;
  const { label, lines } = GREETINGS[band];
  const line = lines[Math.floor(Math.random() * lines.length)];
  el.heroEyebrow.textContent = label;
  el.heroTitle.textContent = line.replace("{name}", firstName() || "there");
}

/* ---------- Chat state and storage ---------- */

const blankChat = () => ({ title: "", messages: [], date: 0 });

let live = blankChat();   // the chat being written
let viewing = null;       // a saved chat shown read-only, or null
let replyBusy = false;
let draftTimer = 0;
let modelReady = false;
let modelLoading = false;
let introFinish = null;   // ends the cutscene early when set

const readChats = () => {
  const list = store.getJSON(chatsKey(), []);
  return Array.isArray(list) ? list : [];
};
const writeChats = (list) => store.setJSON(chatsKey(), list);

const titleFrom = (messages) => {
  const first = messages.find((m) => m.role === "user")?.text ?? "";
  return first.replace(/\s+/g, " ").trim().slice(0, 60) || "Untitled chat";
};

function showTitle(value) {
  el.chatTitle.value = value;
  document.title = value ? `${value} · Solance` : "Solance";
}

function readDraft() {
  const draft = store.getJSON(draftKey(), null);
  if (!draft || !Array.isArray(draft.messages)) return blankChat();
  return { title: String(draft.title || ""), messages: draft.messages, date: Number(draft.date) || 0 };
}

function readTranscript() {
  return [...el.chatLog.querySelectorAll(".msg.user, .msg.assistant")]
    .map((node) => ({
      role: node.classList.contains("user") ? "user" : "assistant",
      text: node.textContent.trim(),
    }))
    .filter((m) => m.text);
}

// Saves the live chat so it survives page changes and reloads.
function saveDraft() {
  clearTimeout(draftTimer);
  if (viewing) return;
  live.messages = readTranscript();
  if (live.messages.length && !live.date) live.date = Date.now();
  if (live.messages.length || live.title) store.setJSON(draftKey(), live);
  else store.remove(draftKey());
}

function scheduleDraftSave() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 400);
}

// Moves the live chat into Recents. A chat with no question is dropped.
function archiveLive() {
  if (!viewing) live.messages = readTranscript();
  if (live.messages.some((m) => m.role === "user")) {
    const chats = readChats();
    chats.unshift({
      id: newId(),
      title: (live.title || titleFrom(live.messages)).slice(0, 80),
      date: live.date || Date.now(),
      messages: live.messages,
    });
    writeChats(chats.slice(0, MAX_SAVED_CHATS));
  }
  live = blankChat();
  store.remove(draftKey());
}

/* ---------- Chat page: sidebar, lists and switching ---------- */

function setSidebar(open, { remember = true } = {}) {
  html.dataset.sidebar = open ? "open" : "closed";
  el.sidebarToggle?.setAttribute("aria-expanded", String(open));
  el.menuBtn?.setAttribute("aria-expanded", String(open));
  if (remember && !mobileMedia.matches) store.set(KEYS.sidebar, open ? "open" : "closed");
}

function renderProfile() {
  const account = currentAccount();
  paintAvatar(el.profileAvatar, account);
  el.profileLabel.textContent = displayName() || "Account";
}

function chatItem({ id, title, date, count, active, live: isLive }) {
  const li = document.createElement("li");
  li.className = `chat-item${active ? " active" : ""}${isLive ? " live" : ""}`;

  const open = document.createElement("button");
  open.type = "button";
  open.className = "chat-open";
  open.dataset.open = id;
  if (active) open.setAttribute("aria-current", "true");

  const titleNode = document.createElement("span");
  titleNode.className = "chat-title";
  titleNode.textContent = title;

  const meta = document.createElement("small");
  meta.className = "chat-meta";
  meta.textContent = isLive ? "Current chat" : `${dateLabel(date)} · ${count} messages`;

  open.append(titleNode, meta);
  li.append(open);

  if (!isLive) {
    const del = document.createElement("button");
    del.type = "button";
    del.className = "chat-del";
    del.dataset.del = id;
    del.title = "Delete chat";
    del.setAttribute("aria-label", `Delete ${title}`);
    del.innerHTML = ICON.trash;
    li.append(del);
  }
  return li;
}

function renderChats() {
  const chats = readChats();
  const liveMessages = viewing ? live.messages : readTranscript();
  el.chatsList.replaceChildren();

  if (liveMessages.length) {
    el.chatsList.append(chatItem({
      id: "live",
      title: live.title || titleFrom(liveMessages),
      isLive: true,
      active: !viewing,
    }));
  }
  for (const chat of chats) {
    el.chatsList.append(chatItem({
      id: chat.id,
      title: chat.title,
      date: chat.date,
      count: chat.messages?.length ?? 0,
      active: viewing?.id === chat.id,
    }));
  }
  if (!el.chatsList.children.length) {
    const empty = document.createElement("li");
    empty.className = "chat-empty";
    empty.textContent = "Your chats will appear here.";
    el.chatsList.append(empty);
  }
  el.chatsClear.hidden = chats.length === 0;
}

function renderTranscript(messages) {
  el.chatLog.replaceChildren(...messages.map((m) => createMessage(m.role, m.text).row));
  el.chatLog.scrollTop = el.chatLog.scrollHeight;
  syncStage();
}

function finishSwitch() {
  if (mobileMedia.matches) setSidebar(false);
  syncComposer();
  renderChats();
}

function showLive() {
  viewing = null;
  el.chatTitle.readOnly = false;
  showTitle(live.title);
  renderTranscript(live.messages);
  finishSwitch();
}

function showSaved(chat) {
  viewing = chat;
  el.chatTitle.readOnly = true;
  showTitle(chat.title || "");
  renderTranscript(chat.messages);
  finishSwitch();
}

function openChat(id) {
  if (replyBusy) return toast("Wait for the reply to finish");
  if (id === "live") {
    if (viewing) showLive();
    return;
  }
  const chat = readChats().find((c) => c.id === id);
  if (!chat) return;
  if (!viewing) saveDraft();
  showSaved(chat);
}

function startNewChat({ keepInput = false } = {}) {
  if (replyBusy) return toast("Wait for the reply to finish");
  archiveLive();
  viewing = null;
  el.chatTitle.readOnly = false;
  showTitle("");
  renderTranscript([]);
  if (!keepInput) {
    el.userInput.value = "";
    autoGrow();
  }
  if (mobileMedia.matches) setSidebar(false);
  syncComposer();
  renderChats();
}

function deleteChat(id) {
  writeChats(readChats().filter((c) => c.id !== id));
  if (viewing?.id === id) showLive();
  else renderChats();
}

function clearAllChats() {
  writeChats([]);
  if (viewing) showLive();
  else renderChats();
}

/* ---------- Chat page: messages ---------- */

const CODE_BLOCK = /(```[\s\S]*?```)/g;
const INLINE_CODE = /(`[^`\n]+`)/g;
const CITATION = /(\[Doc \d+\])/g;

// Builds DOM nodes only, never innerHTML, so model output cannot inject markup.
function renderMessageText(node, text, isAssistant) {
  node.replaceChildren();
  if (!isAssistant) {
    node.textContent = text;
    return;
  }
  for (const block of text.split(CODE_BLOCK)) {
    if (!block) continue;
    if (block.length >= 6 && block.startsWith("```") && block.endsWith("```")) {
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      code.textContent = block.slice(3, -3).replace(/^[\w+.-]{0,20}\n/, "").replace(/\n$/, "");
      pre.append(code);
      node.append(pre);
      continue;
    }
    for (const span of block.split(INLINE_CODE)) {
      if (!span) continue;
      if (span.length > 2 && span[0] === "`" && span.endsWith("`")) {
        const code = document.createElement("code");
        code.textContent = span.slice(1, -1);
        node.append(code);
        continue;
      }
      for (const part of span.split(CITATION)) {
        if (!part) continue;
        if (/^\[Doc \d+\]$/.test(part)) {
          const cite = document.createElement("span");
          cite.className = "cite";
          cite.textContent = part;
          node.append(cite);
        } else {
          node.append(document.createTextNode(part));
        }
      }
    }
  }
}

function copyButton(bubble) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "copy-btn";
  btn.title = "Copy";
  btn.setAttribute("aria-label", "Copy message");
  btn.innerHTML = ICON.copy + ICON.check;

  let timer = 0;
  btn.addEventListener("click", async () => {
    if (!(await copyText(bubble.textContent.trim()))) {
      toast("Couldn’t copy. Select the text instead.");
      return;
    }
    btn.classList.add("copied");
    clearTimeout(timer);
    timer = setTimeout(() => btn.classList.remove("copied"), 1600);
  });
  return btn;
}

function createMessage(role, text = "") {
  const row = document.createElement("div");
  row.className = `msg-row ${role}`;
  const bubble = document.createElement("div");
  bubble.className = `msg ${role}`;
  renderMessageText(bubble, text, role === "assistant");
  const actions = document.createElement("div");
  actions.className = "msg-actions";
  actions.append(copyButton(bubble));
  row.append(bubble, actions);
  return { row, bubble };
}

function addMessage(role, text = "") {
  const message = createMessage(role, text);
  el.chatLog.append(message.row);
  syncStage();
  return message;
}

const distanceFromBottom = () =>
  el.chatLog.scrollHeight - el.chatLog.scrollTop - el.chatLog.clientHeight;

function scrollToLatest(smooth) {
  el.chatLog.scrollTo({ top: el.chatLog.scrollHeight, behavior: smooth ? "smooth" : "auto" });
}

function updateScrollButton() {
  el.scrollBtn.classList.toggle("show", el.chatLog.children.length > 0 && distanceFromBottom() > 160);
}

function syncStage() {
  el.stage.dataset.state = el.chatLog.children.length ? "chat" : "empty";
  updateScrollButton();
}

// Keeps the view pinned to the newest text, unless the reader has scrolled up.
function updateBubble(bubble, text) {
  const pinned = distanceFromBottom() < 90;
  renderMessageText(bubble, text, true);
  if (pinned) el.chatLog.scrollTop = el.chatLog.scrollHeight;
  updateScrollButton();
}

/* ---------- Chat page: composer ---------- */

function autoGrow() {
  const box = el.userInput;
  box.style.height = "auto";
  const cs = getComputedStyle(box);
  const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
  const max = line * 5 + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  box.style.height = `${Math.min(box.scrollHeight, max)}px`;
  box.style.overflowY = box.scrollHeight > max ? "auto" : "hidden";
}

function syncComposer() {
  el.sendBtn.disabled = replyBusy || !el.userInput.value.trim();
  el.sendBtn.classList.toggle("busy", replyBusy);
  el.composerBox.classList.toggle("is-busy", replyBusy);
  el.composerLabel.textContent = replyBusy ? "Solance is replying…"
    : viewing ? "Saved chat · send to start a new one"
    : "Type here";
  el.userInput.placeholder = viewing ? "Send a message to start a new chat" : "Message Solance…";
}

function submit() {
  if (typeof el.chatForm.requestSubmit === "function") el.chatForm.requestSubmit();
  else el.chatForm.dispatchEvent(new Event("submit", { cancelable: true }));
}

function nudgeLoader() {
  el.loaderBanner.classList.remove("nudge");
  void el.loaderBanner.offsetWidth; // restarts the animation
  el.loaderBanner.classList.add("nudge");
  el.loadBtn.focus({ preventScroll: true });
}

// Every request is one ChatML turn: system, then user, then the open assistant turn.
function buildPrompt(userText) {
  const system = window.SOLANCE_SETTINGS.systemPrompt || DEFAULT_PERSONA;
  return `<|im_start|>system\n${system}<|im_end|>\n<|im_start|>user\n${userText}<|im_end|>\n<|im_start|>assistant\n`;
}

async function onSubmit(event) {
  event.preventDefault();
  const text = el.userInput.value.trim();
  if (!text || replyBusy) return;

  const solQuestion = SOL_QUESTION.test(text);
  if (!solQuestion && !modelReady) {
    el.loaderText.textContent = "Download the model first. It only happens once.";
    nudgeLoader();
    return;
  }

  if (viewing) startNewChat({ keepInput: true });
  if (!live.title) {
    live.title = titleFrom([{ role: "user", text }]);
    showTitle(live.title);
  }
  el.userInput.value = "";
  autoGrow();
  addMessage("user", text);
  saveDraft();
  renderChats();

  if (solQuestion) return answerSol();
  return streamReply(text);
}

// Sol questions: play the introduction, then add the answer to the chat.
async function answerSol() {
  replyBusy = true;
  syncComposer();
  await playIntro();
  addMessage("assistant", SOL_ANSWER);
  replyBusy = false;
  syncComposer();
  saveDraft();
  renderChats();
  scrollToLatest(false);
}

async function streamReply(text) {
  const { temp, maxTokens } = window.SOLANCE_SETTINGS; // read live, for every message
  const tempValue = Number(temp);
  const { row, bubble } = addMessage("assistant");
  row.classList.add("streaming");
  replyBusy = true;
  scrollToLatest(false);
  syncComposer();

  let latest = "";
  let failure = null;
  try {
    await wllama.createCompletion(buildPrompt(text), {
      nPredict: Number(maxTokens) || 512,
      sampling: {
        temp: Number.isFinite(tempValue) ? tempValue : 0.1,
        top_p: 0.9,
        penalty_repeat: 1.08,
      },
      stopTokens: STOP_TOKENS,
      onNewToken: (_token, _piece, currentText) => {
        latest = currentText.replace(/<\|im_(start|end)\|>/g, "");
        updateBubble(bubble, latest);
      },
    });
  } catch (err) {
    console.error(err);
    failure = err;
  } finally {
    row.classList.remove("streaming");
    const fallback = failure
      ? `Solance couldn’t finish that reply. ${failure.message ?? ""}`.trim()
      : "No reply was produced. Try rephrasing.";
    renderMessageText(bubble, latest.trim() || fallback, true);
    replyBusy = false;
    syncComposer();
    saveDraft();
    renderChats();
    updateScrollButton();
  }
}

/* ---------- Chat page: temperature under the composer ---------- */

function buildTone() {
  el.toneMarks.replaceChildren(...TONES.map((tone) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.v = String(tone.v);
    btn.textContent = tone.label;
    btn.style.setProperty("--p", String(tone.v));
    btn.setAttribute("aria-label", `${tone.label}, temperature ${tone.v.toFixed(1)}`);
    btn.addEventListener("click", () => setTemp(tone.v));
    return btn;
  }));
}

function setTemp(value) {
  const temp = round1(clamp(Number(value), 0, 1));
  commit({ temp });
  renderTone();
}

function renderTone() {
  const temp = window.SOLANCE_SETTINGS.temp;
  const nearest = TONES.reduce((best, t) => (Math.abs(t.v - temp) < Math.abs(best.v - temp) ? t : best));
  el.tempSlider.value = temp;
  el.toneValue.textContent = temp.toFixed(1);
  el.toneName.textContent = nearest.label;
  el.toneMarks.querySelectorAll("button").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(Number(btn.dataset.v) === nearest.v));
  });
}

/* ---------- Chat page: the Sol introduction ---------- */

function playIntro() {
  if (reducedMotion.matches) return Promise.resolve();
  return new Promise((resolve) => {
    const overlay = el.cutscene;
    const timers = [];
    const onKey = (event) => { if (event.key === "Escape") finish(); };

    function finish() {
      if (introFinish !== finish) return;
      introFinish = null;
      timers.forEach(clearTimeout);
      document.removeEventListener("keydown", onKey);
      overlay.hidden = true;
      overlay.dataset.scene = "";
      resolve();
    }

    introFinish = finish;
    INTRO_TIMELINE.forEach(([ms, scene]) => {
      timers.push(setTimeout(() => { overlay.dataset.scene = scene; }, ms));
    });
    overlay.dataset.scene = "1";
    overlay.hidden = false;
    document.addEventListener("keydown", onKey);
  });
}

/* ---------- Chat page: on-device engine (wllama) ---------- */

async function loadModel() {
  if (modelLoading || modelReady) return;

  if (!/\.gguf([?#]|$)/i.test(MODEL_URL)) {
    el.loaderText.textContent = "The model link in ui.js isn’t a .gguf file.";
    return;
  }

  modelLoading = true;
  el.loadBtn.disabled = true;
  el.loadBtn.textContent = "Downloading…";
  el.loaderBanner.classList.add("is-loading");
  el.loaderText.textContent = "Starting the engine…";

  try {
    const { Wllama } = await import(WLLAMA_MODULE_URL);

    // Right before calling loadModelFromUrl(MODEL_URL, ...):
    if (wllama) {
      await wllama.exit();
    }
    wllama = new Wllama(WASM_PATHS);

    await wllama.loadModelFromUrl(MODEL_URL, {
      n_ctx: 2048,
      progressCallback: ({ loaded, total }) => {
        const pct = total ? Math.min(100, (loaded / total) * 100) : 0;
        el.progressBar.style.width = `${pct.toFixed(1)}%`;
        el.loaderText.textContent = `Downloading model… ${Math.round(pct)}%`;
      },
    });

    modelReady = true;
    el.progressBar.style.width = "100%";
    el.statusDot.classList.add("ready");
    el.loaderBanner.classList.add("is-ready");
    el.loaderText.textContent = "Ready. Replies are generated on this device.";
    toast("Model ready on this device");
  } catch (err) {
    console.error(err);
    el.loaderText.textContent = `Could not load the model. ${err?.message ?? "Check your connection and try again."}`;
    el.loadBtn.disabled = false;
    el.loadBtn.textContent = "Try again";
  } finally {
    modelLoading = false;
    el.loaderBanner.classList.remove("is-loading");
  }
}

/* ---------- Sign-in page ---------- */

let authMode = "signin";

function setAuthBusy(busy) {
  el.authSubmit.disabled = busy;
  el.authSubmit.textContent = busy ? "Please wait…"
    : authMode === "create" ? "Create account" : "Sign in";
}

function setAuthMode(mode) {
  authMode = mode;
  const create = mode === "create";
  el.tabSignin.setAttribute("aria-selected", String(!create));
  el.tabCreate.setAttribute("aria-selected", String(create));
  el.confirmRow.hidden = !create;
  el.authPass.setAttribute("autocomplete", create ? "new-password" : "current-password");
  el.authTitle.textContent = create ? "Create your account" : "Welcome back";
  el.authSub.textContent = create
    ? "Pick a name and a password. You’ll stay signed in on this device until you sign out."
    : "Sign in with the name and password you chose.";
  el.authStatus.textContent = "";
  setAuthBusy(false);
}

function initLogin() {
  setAuthMode("signin");
  el.tabSignin.addEventListener("click", () => setAuthMode("signin"));
  el.tabCreate.addEventListener("click", () => setAuthMode("create"));

  el.authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = el.authName.value.trim();
    const password = el.authPass.value;
    const fail = (message) => { el.authStatus.textContent = message; };

    if (!name) return fail("Enter your name.");
    if (password.length < MIN_PASSWORD) return fail(`Use at least ${MIN_PASSWORD} characters for your password.`);
    if (authMode === "create" && password !== el.authPass2.value) return fail("The two passwords don’t match.");

    fail("");
    setAuthBusy(true);
    try {
      const error = authMode === "create"
        ? await createAccount(name, password)
        : await signIn(name, password);
      if (error) {
        fail(error);
        setAuthBusy(false);
        return;
      }
      location.replace("index.html");
    } catch (err) {
      fail(err?.message || "Something went wrong. Please try again.");
      setAuthBusy(false);
    }
  });
}

/* ---------- Chat page: setup ---------- */

function renderChatHead() {
  renderProfile();
  syncGreeting();
}

function initChat() {
  live = readDraft();
  showTitle(live.title);
  renderChatHead();
  renderTranscript(live.messages);
  renderChats();
  buildTone();
  renderTone();
  syncComposer();
  autoGrow();
  setInterval(syncGreeting, 60_000);

  // Sidebar
  setSidebar(html.dataset.sidebar === "open", { remember: false });
  el.sidebarToggle.addEventListener("click", () => setSidebar(false));
  el.menuBtn.addEventListener("click", () => setSidebar(true));
  el.scrim.addEventListener("click", () => setSidebar(false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && mobileMedia.matches) setSidebar(false);
  });
  mobileMedia.addEventListener("change", () => {
    setSidebar(!mobileMedia.matches && store.get(KEYS.sidebar) !== "closed", { remember: false });
  });

  // Chats
  el.newChat.addEventListener("click", () => startNewChat());
  el.chatsClear.addEventListener("click", () => armButton(el.chatsClear, clearAllChats));
  el.chatsList.addEventListener("click", (event) => {
    const open = event.target.closest("[data-open]");
    if (open) {
      openChat(open.dataset.open);
      return;
    }
    const del = event.target.closest("[data-del]");
    if (del) armButton(del, () => deleteChat(del.dataset.del));
  });
  el.chatTitle.addEventListener("input", () => {
    live.title = el.chatTitle.value.trim().slice(0, 80);
    document.title = live.title ? `${live.title} · Solance` : "Solance";
    renderChats();
    scheduleDraftSave();
  });
  el.chatTitle.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      el.chatTitle.blur();
    }
  });

  // Composer
  el.chatForm.addEventListener("submit", onSubmit);
  el.userInput.addEventListener("input", () => {
    autoGrow();
    syncComposer();
  });
  el.userInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault(); // Enter sends. Shift+Enter starts a new line.
    submit();
  });
  document.querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      el.userInput.value = chip.dataset.prompt || "";
      autoGrow();
      syncComposer();
      submit();
    });
  });

  // Temperature
  el.toneToggle.addEventListener("click", () => {
    const opening = el.tonePanel.hidden;
    el.tonePanel.hidden = !opening;
    el.toneToggle.setAttribute("aria-expanded", String(opening));
  });
  el.tempSlider.addEventListener("input", () => setTemp(el.tempSlider.value));

  // Introduction and model
  el.csSkip.addEventListener("click", () => introFinish?.());
  el.csContinue.addEventListener("click", () => introFinish?.());
  el.loadBtn.addEventListener("click", loadModel);
  el.chatLog.addEventListener("scroll", updateScrollButton, { passive: true });
  el.scrollBtn.addEventListener("click", () => scrollToLatest(true));
  window.addEventListener("resize", autoGrow);

  // Save the open chat whenever the page is left or hidden.
  window.addEventListener("pagehide", saveDraft);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) saveDraft();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });
}

/* ---------- Settings page ---------- */

const setProfileStatus = (message) => { el.profileStatus.textContent = message; };

function renderSettingsProfile() {
  const account = currentAccount();
  if (!account) return;
  paintAvatar(el.settingsAvatar, account);
  el.settingsName.textContent = account.name;
  el.settingsSub.textContent = `Account created ${new Date(account.created).toLocaleDateString(undefined, {
    month: "short", day: "numeric", year: "numeric",
  })}`;
  el.profileRemove.disabled = !account.picture;
}

async function onPhotoPicked() {
  const file = el.profilePhoto.files[0];
  el.profilePhoto.value = ""; // allows picking the same file again
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    setProfileStatus("Please choose an image file.");
    return;
  }
  try {
    updateAccount({ picture: await squarePhoto(file, 160) });
    setProfileStatus("Photo saved on this device.");
    renderSettingsProfile();
  } catch {
    setProfileStatus("That image couldn’t be read. Try another one.");
  }
}

function initSettings() {
  renderSettingsProfile();
  el.profileName.value = displayName();

  el.profileName.addEventListener("change", () => {
    const name = el.profileName.value.trim().slice(0, 40);
    if (name && NAME_PATTERN.test(name)) updateAccount({ name });
    else setProfileStatus("Use 2–40 letters or numbers for your name.");
    renderSettingsProfile();
  });
  el.profilePhoto.addEventListener("change", onPhotoPicked);
  el.profileRemove.addEventListener("click", () => {
    updateAccount({ picture: "" });
    setProfileStatus("Photo removed.");
    renderSettingsProfile();
  });
  el.profileSignout.addEventListener("click", () => armButton(el.profileSignout, signOut));
  el.profileDelete.addEventListener("click", () => armButton(el.profileDelete, deleteAccount));

  document.querySelectorAll('input[name="theme"]').forEach((input) => {
    input.addEventListener("change", () => applyTheme(input.value));
  });

  el.clearChats.addEventListener("click", () => armButton(el.clearChats, () => {
    writeChats([]);
    toast("Saved chats cleared");
  }));
}

/* ---------- Advanced page ---------- */

function initAdvanced() {
  const s = window.SOLANCE_SETTINGS;
  el.maxSlider.value = s.maxTokens;
  el.maxOut.textContent = String(s.maxTokens);
  el.systemPrompt.value = s.systemPrompt;

  el.maxSlider.addEventListener("input", () => {
    const maxTokens = Math.round(Number(el.maxSlider.value));
    el.maxOut.textContent = String(maxTokens);
    commit({ maxTokens });
  });
  el.systemPrompt.addEventListener("input", () => {
    commit({ systemPrompt: el.systemPrompt.value.trim() });
  });
  el.systemReset.addEventListener("click", () => {
    el.systemPrompt.value = "";
    commit({ systemPrompt: "" });
    toast("Default persona restored");
  });
}

/* ---------- Start ---------- */

applyTheme(readTheme(), false);
if (routeAllowed()) {
  const boot = { chat: initChat, login: initLogin, settings: initSettings, advanced: initAdvanced };
  boot[PAGE]?.();
}
