/* ui.js — Solance
   One script for every page. body[data-page] picks what runs:
   "chat" (index.html), "settings" and "advanced".
   Two answer modes, Fast and Deep Research, each with its own model.
   Optional reference documents go to the model in the trained [Doc N] format.
   No sign-in is required. Chats and settings are kept in this browser.
   No build step and no dependencies. */

/* ---------- Configuration ---------- */

// The on-device engine. It is set only after a model has loaded successfully.
let wllama = null;

// Phones and tablets load the sharded files, which avoid Safari's single-buffer limit.
const isMobileOrTablet =
  /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

// Builds a Hugging Face file link. The /resolve/main/ form points at the file itself.
const hfFile = (repo, fileName) => ["https:/", "huggingface.co", repo, "resolve", "main", fileName].join("/");

// Each mode's repository on Hugging Face.
const MODEL_REPOS = {
  fast: "Sol-ance/solance-3b-v2-fast-GGUF",
  deep: "Sol-ance/solance-3b-v2-deep-GGUF",
};

// File names inside each repository, copied from its Files tab.
// Desktop uses one file. Phones and tablets use four shards, listed in order.
// Any name still starting with FILL_IN stops loading and tells you which one.
// File names inside each repository, copied from its Files tab.
// Desktop uses one file. Phones and tablets use four shards, listed in order.
// Any name still starting with FILL_IN stops loading and tells you which one.
const MODEL_FILES = {
  fast: {
    desktop: "solance-3b-v2-fast-Q4_K_M.gguf",
    mobile: [
      "solance-3b-v2-fast-IQ3_M-00001-of-00004.gguf",
      "solance-3b-v2-fast-IQ3_M-00002-of-00004.gguf",
      "solance-3b-v2-fast-IQ3_M-00003-of-00004.gguf",
      "solance-3b-v2-fast-IQ3_M-00004-of-00004.gguf",
    ],
  },
  deep: {
    desktop: "solance-3b-v2-deep-Q4_K_M.gguf",
    mobile: [
      "solance-3b-v2-deep-IQ3_M-00001-of-00004.gguf",
      "solance-3b-v2-deep-IQ3_M-00002-of-00004.gguf",
      "solance-3b-v2-deep-IQ3_M-00003-of-00004.gguf",
      "solance-3b-v2-deep-IQ3_M-00004-of-00004.gguf",
    ],
  },
};


// Used automatically when a device runs out of memory. It stays on the existing 1.5B file.
const FALLBACK_LOW_RAM = hfFile("Sol-ance/solance-1.5b-v1.1-GGUF", "solance-1.5b-v1.1-Q4_K_M.gguf");

// The file links for one mode and device, in the order they must load.
function sourceUrls(mode, mobile) {
  const files = mobile ? MODEL_FILES[mode].mobile : [MODEL_FILES[mode].desktop];
  return files.map((file) => hfFile(MODEL_REPOS[mode], file));
}

const MODE_LABEL = { fast: "Fast", deep: "Deep Research" };
const DEFAULT_MODE = "fast";

// The trained system prompts. A custom system prompt in Advanced replaces these.
const MODE_PROMPTS = {
  fast: "You are Solance, an accurate, helpful, and low-hallucination AI assistant. Answer clearly using your own knowledge when no reference documents are provided. When reference documents ([Doc 1], [Doc 2], etc.) are provided, ground your answer strictly in those documents, cite each claim inline as [Doc N], and clearly state when the documents do not contain the answer.",
  deep: "You are Solance Deep Research, a rigorous analytical AI assistant. Before answering, carefully verify every claim inside <think>...</think> tags. When reference documents ([Doc 1], [Doc 2], etc.) are provided, cross-check all sources, resolve contradictions, cite every claim inline as [Doc N], and explicitly refuse any detail not supported by the text.",
};

// One version for both the JavaScript and the WebAssembly files. They must match.
const WLLAMA_VERSION = "2.3.7";
const WLLAMA_BASE = `https://cdn.jsdelivr.net/npm/@wllama/wllama@${WLLAMA_VERSION}/esm`;
const WLLAMA_MODULE_URL = `${WLLAMA_BASE}/index.js`;
const WASM_PATHS = {
  "single-thread/wllama.wasm": `${WLLAMA_BASE}/single-thread/wllama.wasm`,
  "multi-thread/wllama.wasm": `${WLLAMA_BASE}/multi-thread/wllama.wasm`,
};

// Context sizes. Phones and tablets get less, because the context uses memory on top of the model.
const N_CTX_DESKTOP = 2048;
const N_CTX_MOBILE = 1024;
const N_CTX_FALLBACK = 512;

// Memory-saving options passed to loadModelFromUrl. Delete a line if the engine rejects it.
const MEMORY_OPTIONS = {
  n_batch: 256,
  cache_type_k: "q8_0",
  cache_type_v: "q8_0",
};

// Qwen ChatML end-of-turn and end-of-text token ids.
const STOP_TOKENS = [151645, 151643];
const THINK_OPEN = "<think>";
const THINK_CLOSE = "</think>";

// Deep Research reasons before answering, so it needs room. Set to 0 to use the slider value as is.
const DEEP_MIN_TOKENS = 1024;

// A rough token size in characters. Lower is more cautious, so prompts fit the context window more easily.
const CHARS_PER_TOKEN = 3;

// The shortest reply worth starting. A prompt that leaves less room is refused before it is sent.
const MIN_REPLY_TOKENS = 128;

const MAX_SAVED_CHATS = 50;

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
  profile: "solance.profile",
  chats: "solance.chats",
  draft: "solance.draft",
  mode: "solance.mode",
  refDocs: "solance.refDocs",
  lowRam: "solance.lowRam", // one flag per mode: solance.lowRam.fast and solance.lowRam.deep
});

// Each mode remembers its own fallback, so Deep Research never uses the Fast fallback by mistake.
const lowRamKey = (mode) => `${KEYS.lowRam}.${mode}`;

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
  modeFast: $("mode-fast"),
  modeDeep: $("mode-deep"),
  ragInput: $("rag-input"),
  ragCount: $("rag-count"),
  ragClear: $("rag-clear"),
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

const readMode = () => (store.get(KEYS.mode) === "deep" ? "deep" : DEFAULT_MODE);

/* ---------- Profile (local only, no sign-in) ---------- */

const readProfile = () => {
  const p = store.getJSON(KEYS.profile, null);
  return p && typeof p === "object" ? p : {};
};
const writeProfile = (patch) => store.setJSON(KEYS.profile, { ...readProfile(), ...patch });
const displayName = () => (readProfile().name || "").trim();
const firstName = () => displayName().split(/\s+/)[0] || "";

function renderProfile() {
  const profile = readProfile();
  paintAvatar(el.profileAvatar, profile);
  el.profileLabel.textContent = displayName() || "Account";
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

let live = blankChat();         // the chat being written
let viewing = null;             // a saved chat shown read-only, or null
let replyBusy = false;
let draftTimer = 0;
let modelReady = false;
let modelLoading = false;
let introFinish = null;         // ends the cutscene early when set
let currentMode = DEFAULT_MODE; // the mode the user has selected
let loadedMode = null;          // the mode of the engine that is loaded
let loadedAttempt = null;       // { name, nCtx, lowRam } for the loaded engine

const readChats = () => {
  const list = store.getJSON(KEYS.chats, []);
  return Array.isArray(list) ? list : [];
};
const writeChats = (list) => store.setJSON(KEYS.chats, list);

const titleFrom = (messages) => {
  const first = messages.find((m) => m.role === "user")?.text ?? "";
  return first.replace(/\s+/g, " ").trim().slice(0, 60) || "Untitled chat";
};

function showTitle(value) {
  el.chatTitle.value = value;
  document.title = value ? `${value} · Solance` : "Solance";
}

function readDraft() {
  const draft = store.getJSON(KEYS.draft, null);
  if (!draft || !Array.isArray(draft.messages)) return blankChat();
  return { title: String(draft.title || ""), messages: draft.messages, date: Number(draft.date) || 0 };
}

// Saved chats keep the raw reply, so the reasoning survives a reload.
function readTranscript() {
  return [...el.chatLog.querySelectorAll(".msg.user, .msg.assistant")]
    .map((node) => ({
      role: node.classList.contains("user") ? "user" : "assistant",
      text: (node._raw ?? node.textContent ?? "").trim(),
    }))
    .filter((m) => m.text);
}

// Saves the live chat so it survives page changes and reloads.
function saveDraft() {
  clearTimeout(draftTimer);
  if (viewing) return;
  live.messages = readTranscript();
  if (live.messages.length && !live.date) live.date = Date.now();
  if (live.messages.length || live.title) store.setJSON(KEYS.draft, live);
  else store.remove(KEYS.draft);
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
  store.remove(KEYS.draft);
}

/* ---------- Chat page: sidebar, lists and switching ---------- */

function setSidebar(open, { remember = true } = {}) {
  html.dataset.sidebar = open ? "open" : "closed";
  el.sidebarToggle?.setAttribute("aria-expanded", String(open));
  el.menuBtn?.setAttribute("aria-expanded", String(open));
  if (remember && !mobileMedia.matches) store.set(KEYS.sidebar, open ? "open" : "closed");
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

// Splits raw model output into reasoning and answer. Works while the reply is still streaming.
function splitThink(raw) {
  const text = String(raw ?? "").replace(/<\|im_(start|end)\|>/g, "");
  const open = text.indexOf(THINK_OPEN);
  if (open === -1) return { hasThink: false, thinking: false, think: "", answer: text.trim() };

  const before = text.slice(0, open);
  const start = open + THINK_OPEN.length;
  const close = text.indexOf(THINK_CLOSE, start);
  if (close === -1) {
    return { hasThink: true, thinking: true, think: text.slice(start).trim(), answer: before.trim() };
  }
  return {
    hasThink: true,
    thinking: false,
    think: text.slice(start, close).trim(),
    answer: (before + text.slice(close + THINK_CLOSE.length)).trim(),
  };
}

// Shows an assistant reply. Reasoning sits in a drawer that stays open while it streams and
// closes when the answer starts. The drawer and answer are kept between updates, so the user's
// own open or closed choice is not reset on every token.
function renderAssistant(bubble, raw) {
  bubble._raw = raw;
  const parts = splitThink(raw);

  let drawer = bubble.querySelector(":scope > details.think");
  if (parts.hasThink && !drawer) {
    drawer = document.createElement("details");
    drawer.className = "think";
    const summary = document.createElement("summary");
    const body = document.createElement("div");
    body.className = "think-body";
    drawer.append(summary, body);
    drawer.dataset.thinking = "true";
    drawer.open = true;
    bubble.prepend(drawer);
  }
  if (drawer) {
    const wasThinking = drawer.dataset.thinking === "true";
    drawer.dataset.thinking = String(parts.thinking);
    drawer.querySelector("summary").textContent = parts.thinking ? "Thinking…" : "Reasoning";
    drawer.querySelector(".think-body").textContent = parts.think;
    if (wasThinking && !parts.thinking) drawer.open = false; // closes once the answer starts
  }

  let answer = bubble.querySelector(":scope > .answer");
  if (!answer) {
    answer = document.createElement("div");
    answer.className = "answer";
    bubble.append(answer);
  }
  renderMessageText(answer, parts.answer, true);
}

// Copy takes only the answer, not the reasoning.
function copyableText(bubble) {
  const raw = bubble._raw ?? bubble.textContent ?? "";
  return bubble.classList.contains("assistant") ? splitThink(raw).answer : raw.trim();
}

// The text stored for a finished reply. Closes an unfinished reasoning block and adds any note.
function finishRaw(raw, note) {
  let text = String(raw ?? "").replace(/<\|im_(start|end)\|>/g, "");
  if (splitThink(text).thinking) text += THINK_CLOSE;
  if (note) text = text ? `${text}\n\n${note}` : note;
  return text;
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
    if (!(await copyText(copyableText(bubble)))) {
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
  if (role === "assistant") {
    renderAssistant(bubble, text);
  } else {
    bubble._raw = text;
    bubble.textContent = text;
  }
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
function updateBubble(bubble, raw) {
  const pinned = distanceFromBottom() < 90;
  renderAssistant(bubble, raw);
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

/* ---------- Chat page: reference documents ---------- */

// The reference text in the trained format. Numbering the user wrote is kept exactly as typed.
function referenceBlock() {
  const docs = el.ragInput.value.trim();
  if (!docs) return "";
  return /\[Doc \d+\]/.test(docs) ? docs : `[Doc 1] ${docs}`;
}

function syncRefs() {
  const count = el.ragInput.value.trim().length;
  el.ragCount.textContent = count ? `${count.toLocaleString()} characters` : "Off";
}

function initRefs() {
  el.ragInput.value = store.get(KEYS.refDocs) ?? "";
  syncRefs();
  el.ragInput.addEventListener("input", () => {
    const value = el.ragInput.value;
    if (value) store.set(KEYS.refDocs, value);
    else store.remove(KEYS.refDocs);
    syncRefs();
  });
  el.ragClear.addEventListener("click", () => {
    el.ragInput.value = "";
    store.remove(KEYS.refDocs);
    syncRefs();
    el.ragInput.focus();
  });
}

/* ---------- Chat page: prompts and reply size ---------- */

// Every request is one ChatML turn: the mode's trained system prompt, then the user turn, then the
// open assistant turn. With reference documents, the user turn uses the trained layout.
// A custom system prompt from Advanced replaces the trained one.
function buildPrompt(userText, mode, docs) {
  const system = window.SOLANCE_SETTINGS.systemPrompt || MODE_PROMPTS[mode];
  const user = docs ? `Reference Documents:\n${docs}\n\nQuestion: ${userText}` : userText;
  return `<|im_start|>system\n${system}<|im_end|>\n<|im_start|>user\n${user}<|im_end|>\n<|im_start|>assistant\n`;
}

const estimateTokens = (text) => Math.ceil(text.length / CHARS_PER_TOKEN);

// The largest reply that still fits after the prompt. Below MIN_REPLY_TOKENS, the prompt is too long.
function replyLimit(prompt, mode) {
  const wanted = Number(window.SOLANCE_SETTINGS.maxTokens) || 512;
  const asked = mode === "deep" ? Math.max(wanted, DEEP_MIN_TOKENS) : wanted;
  const nCtx = loadedAttempt?.nCtx ?? N_CTX_MOBILE;
  return Math.min(asked, nCtx - estimateTokens(prompt) - 16);
}

/* ---------- Chat page: sending ---------- */

// Starts a turn: opens a new chat if a saved one is on screen, then shows the question.
function beginTurn(text) {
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
}

async function onSubmit(event) {
  event.preventDefault();
  const text = el.userInput.value.trim();
  if (!text || replyBusy) return;

  // Questions about Sol never reach the model, so they work before a download.
  if (SOL_QUESTION.test(text)) {
    beginTurn(text);
    return answerSol();
  }

  if (!modelReady) {
    setLoaderText(`Download the ${MODE_LABEL[currentMode]} model first. It only happens once.`);
    nudgeLoader();
    return;
  }

  const mode = loadedMode ?? currentMode;
  const prompt = buildPrompt(text, mode, referenceBlock());
  const limit = replyLimit(prompt, mode);
  if (limit < MIN_REPLY_TOKENS) {
    toast("These reference documents are too long for this device. Shorten them or clear them.");
    return;
  }

  beginTurn(text);
  return streamReply(prompt, limit);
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

async function streamReply(prompt, limit) {
  const tempValue = Number(window.SOLANCE_SETTINGS.temp);
  const { row, bubble } = addMessage("assistant");
  row.classList.add("streaming");
  replyBusy = true;
  scrollToLatest(false);
  syncComposer();

  let latest = "";
  let failure = null;
  try {
    await wllama.createCompletion(prompt, {
      nPredict: limit,
      sampling: {
        temp: Number.isFinite(tempValue) ? tempValue : 0.1,
        top_p: 0.9,
        penalty_repeat: 1.08,
      },
      stopTokens: STOP_TOKENS,
      onNewToken: (_token, _piece, currentText) => {
        latest = currentText;
        updateBubble(bubble, latest);
      },
    });
  } catch (err) {
    console.error(err);
    failure = err;
  } finally {
    row.classList.remove("streaming");
    const parts = splitThink(latest);
    const note = failure
      ? `Solance couldn’t finish that reply. ${failure.message ?? ""}`.trim()
      : parts.answer ? ""
      : parts.hasThink ? "The reasoning ran out before an answer was written. Try a higher Max tokens setting in Advanced."
      : "No reply was produced. Try rephrasing.";
    renderAssistant(bubble, finishRaw(latest, note));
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

// An error that records which step failed: check, import, create or load.
class EngineError extends Error {
  constructor(stage, message, cause) {
    super(message, cause ? { cause } : undefined);
    this.name = "EngineError";
    this.stage = stage;
  }
}

const ENGINE_HINTS = {
  check: "Check the model file names and WLLAMA_VERSION in ui.js.",
  import: "The engine script didn’t load. Check your connection, then reload the page.",
  create: "The engine couldn’t start on this device. Reload the page and try again.",
  load: "The model didn’t finish loading. Check your connection, then try again.",
};

const MEMORY_HINT =
  "This device couldn’t hold the model. Close other tabs and try again, or use a device with more memory.";

// Messages that point to running out of memory or a buffer that is too large.
const MEMORY_ERROR = /length out of range|out of memory|cannot allocate|allocation failed|memory/i;

// True when the failure came from the device running out of memory.
function isMemoryFailure(err) {
  const root = err?.cause ?? err;
  if (root instanceof RangeError) return true;
  return MEMORY_ERROR.test(String(root?.message ?? root ?? ""));
}

// Runs one step. Errors that aren't already EngineErrors are tagged with the step name.
async function engineStep(stage, work) {
  try {
    return await work();
  } catch (err) {
    if (err instanceof EngineError) throw err;
    throw new EngineError(stage, err?.message || String(err), err);
  }
}

function setLoaderText(message) {
  el.loaderText.textContent = message;
}

const idleText = (mode) => mode === "deep"
  ? "Deep Research mode. It reasons first, then answers. Download its model once, then chat on this device."
  : "Fast mode. Download the model once, then chat on this device.";

function environmentReport() {
  return {
    secureContext: window.isSecureContext,
    crossOriginIsolated: window.crossOriginIsolated === true,
    sharedArrayBuffer: typeof SharedArrayBuffer !== "undefined",
    webAssembly: typeof WebAssembly === "object",
    deviceMemory: navigator.deviceMemory ?? null,
    mobileOrTablet: isMobileOrTablet,
    userAgent: navigator.userAgent,
  };
}

// Returns a description of the problem, or null when the link looks right.
function checkModelUrl(url, label) {
  if (url.includes("FILL_IN")) {
    return `${label} isn’t set yet. Add its file name to MODEL_FILES in ui.js.`;
  }
  if (!url.startsWith("https://")) return `${label} isn’t a valid web address.`;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return `${label} isn’t a valid web address.`;
  }
  if (parsed.pathname.includes("/blob/")) {
    return `${label} uses /blob/, which is the Hugging Face web page. It should use /resolve/ so it points at the file.`;
  }
  if (!parsed.pathname.includes("/resolve/")) {
    return `${label} should contain /resolve/main/ for a Hugging Face file.`;
  }
  if (!/\.gguf$/i.test(parsed.pathname)) return `${label} must end in a .gguf file name.`;
  return null;
}

// Confirms the single-thread engine file exists at the versioned URL before anything loads.
async function probeEngineFile() {
  const url = WASM_PATHS["single-thread/wllama.wasm"];
  let res;
  try {
    res = await fetch(url, { method: "HEAD" });
  } catch (err) {
    throw new EngineError("check", "Couldn’t reach the engine file on jsDelivr. Check your connection.", err);
  }
  if (!res.ok) {
    throw new EngineError(
      "check",
      `The engine file returned ${res.status}. WLLAMA_VERSION in ui.js may not match a published @wllama/wllama version.`,
    );
  }
  console.info("[Solance] engine file found:", url);
}

// Checks every file in the list. Only a clear "not found" or "forbidden" stops the load here.
async function probeModels(urls) {
  await Promise.all(urls.map(async (url) => {
    let res;
    try {
      res = await fetch(url, { method: "HEAD" });
    } catch (err) {
      console.warn("[Solance] Couldn’t pre-check a model file. Loading will still be tried.", err);
      return;
    }
    if ([401, 403, 404].includes(res.status)) {
      throw new EngineError(
        "check",
        `A model file returned ${res.status}. Check its name in the Hugging Face repository, and make sure the repository is public.`,
      );
    }
    console.info("[Solance] model file responded:", res.status, url);
  }));
}

// Loads the module and returns the Wllama class.
async function importEngine() {
  const mod = await engineStep("import", () => import(WLLAMA_MODULE_URL));
  if (typeof mod.Wllama !== "function") {
    throw new EngineError("import", "The engine script loaded but doesn’t export Wllama. Check WLLAMA_VERSION in ui.js.");
  }
  return mod.Wllama;
}

// exit() only makes sense on an engine that started. Errors are logged, never thrown, so cleanup
// can't replace the error that actually caused the failure.
async function safeExit(engine, reason) {
  if (!engine || typeof engine.exit !== "function") return;
  try {
    await engine.exit();
  } catch (err) {
    console.warn(`[Solance] exit() after ${reason} failed. Ignored, so the real error is shown instead.`, err);
  }
}

// Removes any cached copy of one model file, so a failed attempt doesn't leave hundreds of megabytes behind.
async function clearPartialModel(url) {
  const fileName = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
  if (!fileName) return;

  try {
    if (typeof caches !== "undefined") {
      for (const cacheName of await caches.keys()) {
        const cache = await caches.open(cacheName);
        for (const request of await cache.keys()) {
          if (request.url.includes(fileName)) await cache.delete(request);
        }
      }
    }
  } catch (err) {
    console.warn("[Solance] Couldn’t clear the Cache Storage copy.", err);
  }

  try {
    const root = await navigator.storage?.getDirectory?.();
    if (root?.values) {
      const names = [];
      for await (const entry of root.values()) {
        if (entry.name.includes(fileName)) names.push(entry.name);
      }
      for (const name of names) await root.removeEntry(name, { recursive: true });
    }
  } catch (err) {
    console.warn("[Solance] Couldn’t clear the private file copy.", err);
  }
}

async function clearPartialModels(urls) {
  for (const url of urls) await clearPartialModel(url);
}

// The attempts for one load, in order. A device that needed the fallback for this mode before
// goes straight to it.
function planAttempts(mode) {
  const urls = sourceUrls(mode, isMobileOrTablet);
  const primary = {
    name: `${MODE_LABEL[mode]} model`,
    urls,
    source: isMobileOrTablet ? urls : urls[0],
    nCtx: isMobileOrTablet ? N_CTX_MOBILE : N_CTX_DESKTOP,
    lowRam: false,
  };
  const fallback = {
    name: "smaller low-memory model",
    urls: [FALLBACK_LOW_RAM],
    source: FALLBACK_LOW_RAM,
    nCtx: N_CTX_FALLBACK,
    lowRam: true,
  };
  return store.get(lowRamKey(mode)) === "1" ? [fallback] : [primary, fallback];
}

// Creates a new engine and loads one model into it. A failed engine is dropped, never reused.
async function createAndLoad(Wllama, attempt) {
  console.info(`[Solance] loading the ${attempt.name} with n_ctx ${attempt.nCtx}`, attempt.urls);
  const engine = await engineStep("create", async () => new Wllama(WASM_PATHS));
  try {
    setLoaderText(`Downloading the ${attempt.name}…`);
    await engineStep("load", () => engine.loadModelFromUrl(attempt.source, {
      n_ctx: attempt.nCtx,
      ...MEMORY_OPTIONS,
      progressCallback: ({ loaded, total }) => {
        const pct = total ? Math.min(100, (loaded / total) * 100) : 0;
        el.progressBar.style.width = `${pct.toFixed(1)}%`;
        setLoaderText(`Downloading the ${attempt.name}… ${Math.round(pct)}%`);
      },
    }));
    return engine;
  } catch (err) {
    await safeExit(engine, "a failed load");
    throw err;
  }
}

// Tries the attempts in order. A memory failure clears that model's partial files and moves on.
// Other errors are thrown at once.
async function loadWithFallback(Wllama, attempts, mode) {
  for (let i = 0; i < attempts.length; i += 1) {
    const attempt = attempts[i];
    try {
      const engine = await createAndLoad(Wllama, attempt);
      loadedAttempt = { name: attempt.name, nCtx: attempt.nCtx, lowRam: attempt.lowRam };
      if (attempt.lowRam) store.set(lowRamKey(mode), "1");
      return engine;
    } catch (err) {
      if (!isMemoryFailure(err)) throw err;
      await clearPartialModels(attempt.urls);
      el.progressBar.style.width = "0%";
      const next = attempts[i + 1];
      if (!next) throw err;
      console.warn(`[Solance] The ${attempt.name} ran out of memory. Trying the ${next.name} at n_ctx ${next.nCtx}.`, err);
      setLoaderText("This device can’t hold that model. Trying the smaller one…");
    }
  }
  throw new EngineError("load", "No model could be loaded.");
}

async function loadModel() {
  if (modelLoading || modelReady) return;

  const mode = currentMode;
  modelLoading = true;
  el.loadBtn.disabled = true;
  el.loadBtn.textContent = "Downloading…";
  el.loaderBanner.classList.add("is-loading");
  setLoaderText(`Checking the ${MODE_LABEL[mode]} model…`);

  try {
    const attempts = planAttempts(mode);
    console.info("[Solance] environment", {
      ...environmentReport(),
      mode,
      lowRamDevice: store.get(lowRamKey(mode)) === "1",
    });

    for (const attempt of attempts) {
      attempt.urls.forEach((url, i) => {
        const label = attempt.urls.length > 1 ? `${attempt.name}, part ${i + 1}` : `${attempt.name} file`;
        const problem = checkModelUrl(url, label);
        if (problem) throw new EngineError("check", problem);
      });
    }

    await probeEngineFile();
    await probeModels(attempts[0].urls);

    const Wllama = await importEngine();

    // Before loading, drop any engine left over from an earlier load.
    if (wllama) await safeExit(wllama, "reloading");
    wllama = null;
    loadedMode = null;
    modelReady = false;

    const engine = await loadWithFallback(Wllama, attempts, mode);

    // Stored only after a successful load, so a failed engine is never reused.
    wllama = engine;
    loadedMode = mode;
    modelReady = true;
    el.progressBar.style.width = "100%";
    el.statusDot.classList.add("ready");
    el.loaderBanner.classList.add("is-ready");
    const smaller = loadedAttempt?.lowRam ? " This device is using the smaller model." : "";
    setLoaderText(`Ready in ${MODE_LABEL[mode]} mode. Replies are generated on this device.${smaller}`);
    console.info("[Solance] model loaded", loadedAttempt);
    toast("Model ready on this device");
  } catch (err) {
    const failure = err instanceof EngineError
      ? err
      : new EngineError("unknown", err?.message || String(err), err);
    const memory = isMemoryFailure(failure);

    console.error(`[Solance] Model load failed at the "${failure.stage}" step: ${failure.message}`);
    console.error("[Solance] Underlying error:", failure.cause ?? failure);

    const hint = memory ? MEMORY_HINT : (ENGINE_HINTS[failure.stage] ?? "");
    setLoaderText(`Couldn’t load the model at the ${failure.stage} step. ${failure.message} ${hint}`.trim());
    el.loadBtn.disabled = false;
    el.loadBtn.textContent = "Try again";
  } finally {
    modelLoading = false;
    el.loaderBanner.classList.remove("is-loading");
  }
}

/* ---------- Chat page: Fast and Deep Research modes ---------- */

function renderMode() {
  if (!el.modeFast || !el.modeDeep) return;
  el.modeFast.setAttribute("aria-pressed", String(currentMode === "fast"));
  el.modeDeep.setAttribute("aria-pressed", String(currentMode === "deep"));
}

// Changing mode closes the loaded engine and resets its state. If a model was loaded, the new
// mode's model loads straight away. Otherwise the banner just describes the choice.
async function switchMode(next) {
  if (next === currentMode) return;
  if (replyBusy) {
    toast("Wait for the reply to finish");
    renderMode();
    return;
  }
  if (modelLoading) {
    toast("Wait for the model to finish loading");
    renderMode();
    return;
  }

  const wasReady = modelReady;
  currentMode = next;
  store.set(KEYS.mode, next);
  renderMode();

  if (wllama) await safeExit(wllama, "switching modes");
  wllama = null;
  loadedMode = null;
  loadedAttempt = null;
  modelReady = false;
  el.statusDot.classList.remove("ready");
  el.loaderBanner.classList.remove("is-ready");
  el.progressBar.style.width = "0%";
  el.loadBtn.disabled = false;
  el.loadBtn.textContent = "Download model";
  syncComposer();

  if (wasReady) {
    toast(`Loading the ${MODE_LABEL[next]} model…`);
    await loadModel();
  } else {
    setLoaderText(idleText(next));
  }
}

/* ---------- Chat page: setup ---------- */

function initChat() {
  currentMode = readMode();
  live = readDraft();
  showTitle(live.title);
  renderProfile();
  syncGreeting();
  renderMode();
  setLoaderText(idleText(currentMode));
  renderTranscript(live.messages);
  renderChats();
  initRefs();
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

  // Mode
  if (el.modeFast && el.modeDeep) {
    el.modeFast.addEventListener("click", () => switchMode("fast"));
    el.modeDeep.addEventListener("click", () => switchMode("deep"));
  }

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
  const profile = readProfile();
  paintAvatar(el.settingsAvatar, profile);
  el.settingsName.textContent = displayName() || "Account";
  el.settingsSub.textContent = "Stored only in this browser";
  el.profileRemove.disabled = !profile.picture;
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
    writeProfile({ picture: await squarePhoto(file, 160) });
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
    writeProfile({ name });
    setProfileStatus(name ? "Name saved on this device." : "Name cleared.");
    renderSettingsProfile();
  });
  el.profilePhoto.addEventListener("change", onPhotoPicked);
  el.profileRemove.addEventListener("click", () => {
    writeProfile({ picture: "" });
    setProfileStatus("Photo removed.");
    renderSettingsProfile();
  });

  // Signing out and deleting the account are gone. The two buttons below reset local data instead.
  el.profileSignout.textContent = "Reset name and photo";
  el.profileSignout.addEventListener("click", () => armButton(el.profileSignout, () => {
    store.remove(KEYS.profile);
    el.profileName.value = "";
    setProfileStatus("Name and photo reset.");
    renderSettingsProfile();
  }));
  el.profileDelete.textContent = "Delete all local data";
  el.profileDelete.addEventListener("click", () => armButton(el.profileDelete, () => {
    [
      KEYS.profile, KEYS.chats, KEYS.draft, KEYS.systemPrompt, KEYS.mode, KEYS.refDocs,
      KEYS.lowRam, lowRamKey("fast"), lowRamKey("deep"),
    ].forEach((key) => store.remove(key));
    toast("Local data deleted");
    setTimeout(() => location.replace("index.html"), 600);
  }));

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
const boot = { chat: initChat, settings: initSettings, advanced: initAdvanced };
boot[PAGE]?.();
