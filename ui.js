/* ui.js — Sol
   One script for every page. body[data-page] picks what runs: "chat", "settings" or "advanced".
   Two models, Fast and Deep Research, chosen from the Model menu under the message box.
   Reference documents go to the model in the trained [Doc N] format.
   No sign-in. Chats and settings stay in this browser. No build step, no dependencies. */

/* ---------- Models ---------- */

// The engine. It is set only after a model loads, and it is never reused after a failed load.
let wllama = null;

// True while the engine is still finishing a reply, including one the user has stopped.
let engineBusy = false;

// Phones and tablets load the sharded files, which avoid Safari's single-buffer limit.
const isMobileOrTablet =
  /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

// Builds a Hugging Face file link. The /resolve/main/ form points at the file itself.
const hfFile = (repo, fileName) => ["https:/", "huggingface.co", repo, "resolve", "main", fileName].join("/");

const MODEL_REPOS = {
  fast: "Sol-ance/solance-3b-v2-fast-GGUF",
  deep: "Sol-ance/solance-3b-v2-deep-GGUF",
};

// Paste your working MODEL_FILES block here. The placeholders below stop loading on purpose.
// Desktop uses one file per mode. Phones and tablets use four shards per mode, in order.
const MODEL_FILES = {
  fast: {
    desktop: "FILL_IN_fast_Q4_K_M.gguf",
    mobile: [
      "FILL_IN_fast_IQ3_M-00001-of-00004.gguf",
      "FILL_IN_fast_IQ3_M-00002-of-00004.gguf",
      "FILL_IN_fast_IQ3_M-00003-of-00004.gguf",
      "FILL_IN_fast_IQ3_M-00004-of-00004.gguf",
    ],
  },
  deep: {
    desktop: "FILL_IN_deep_Q4_K_M.gguf",
    mobile: [
      "FILL_IN_deep_IQ3_M-00001-of-00004.gguf",
      "FILL_IN_deep_IQ3_M-00002-of-00004.gguf",
      "FILL_IN_deep_IQ3_M-00003-of-00004.gguf",
      "FILL_IN_deep_IQ3_M-00004-of-00004.gguf",
    ],
  },
};

// Used automatically when a device runs out of memory.
const FALLBACK_LOW_RAM = hfFile("Sol-ance/solance-1.5b-v1.1-GGUF", "solance-1.5b-v1.1-Q4_K_M.gguf");

// The file links for one mode and device, in the order they must load.
function sourceUrls(mode, mobile) {
  const files = mobile ? MODEL_FILES[mode].mobile : [MODEL_FILES[mode].desktop];
  return files.map((file) => hfFile(MODEL_REPOS[mode], file));
}

const MODE_OPTIONS = [
  { value: "fast", label: "Fast", desc: "Quickest answers for everyday questions." },
  { value: "deep", label: "Deep Research", desc: "Reasons step by step before it answers. Slower, more careful." },
];
const DEFAULT_MODE = "fast";
const modeLabel = (mode) => MODE_OPTIONS.find((m) => m.value === mode)?.label ?? "Fast";

// Temperature menu. Each option sets the real value.
const TEMP_OPTIONS = [
  { value: 0.1, label: "Low", desc: "Steady and precise. Best for facts and code." },
  { value: 0.3, label: "Medium", desc: "A little more variety in wording." },
  { value: 0.5, label: "Normal", desc: "Balanced for most questions." },
  { value: 0.7, label: "High", desc: "More varied and inventive." },
  { value: 0.9, label: "Maximum", desc: "Most varied. Can drift off topic." },
];
const DEFAULT_TEMP = 0.1;

// Trained system prompts. They keep the name "Solance" because the models were trained with that wording.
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

// Several CPU threads need cross-origin isolation (coi-serviceworker). Without it, one thread.
const engineThreads = () =>
  window.crossOriginIsolated === true ? Math.min(4, navigator.hardwareConcurrency || 4) : 1;

// Matches a load error that is caused by threads or SharedArrayBuffer.
const THREAD_ERROR = /thread|sharedarray/i;

/* ---------- Generation ---------- */

// Qwen ChatML end-of-turn and end-of-text token ids. The text markers stop the stream as well.
const STOP_TOKENS = [151645, 151643];
const STOP_MARKERS = ["<|im_end|>", "<|im_start|>", "<|endoftext|>"];
const THINK_OPEN = "<think>";
const THINK_CLOSE = "</think>";

// The lowest reply length in Advanced, and the floor used only by Deep Research.
const MIN_TOKENS = 64;
const DEEP_MIN_TOKENS = 1024;

// Rough characters per token. Lower is more cautious about fitting the context window.
const CHARS_PER_TOKEN = 3;

// The shortest reply worth starting. A prompt that leaves less room is refused before it is sent.
const MIN_REPLY_TOKENS = 64;

// Reply watchdogs, in milliseconds. Each one stops the reply and explains why.
const FIRST_TOKEN_TIMEOUT_MS = 120_000;
const STALL_TIMEOUT_MS = 60_000;
const MAX_REPLY_MS = 240_000;

// Download watchdog. After this long without progress, the banner warns instead of looking frozen.
const DOWNLOAD_STALL_MS = 60_000;

const OFFLINE_MESSAGE =
  "You’re offline. Sol needs the internet once to download its model. After that, Sol runs on this device.";

const MAX_SAVED_CHATS = 50;

// Questions about Sol play the introduction, then answer with SOL_ANSWER. The model is not called.
const SOL_QUESTION = /\b(who|what)('s|’s|\s+is|\s+are|\s+was)?\s+(sol|solance)\b|\b(about|introduce|explain)\s+(sol|solance)\b/i;

const SOL_ANSWER =
  "Sol is a private assistant that runs entirely on this device. It answers from its own knowledge, and your conversations stay in this browser.";

// Scene changes for the 15-second introduction, in milliseconds. Scene 1 starts at once.
const INTRO_TIMELINE = [
  [2000, "2"], [4000, "3"], [6000, "4"], [9000, "5"], [12000, "6"], [13000, "7"], [15000, "end"],
];

// Storage keys keep the "solance." prefix, so chats saved by earlier versions still load.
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
});

// Each mode remembers its own low-memory fallback, so one mode never affects the other.
const lowRamKey = (mode) => `solance.lowRam.${mode}`;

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
  modeBtn: $("mode-btn"),
  modeName: $("mode-name"),
  modeMenu: $("mode-menu"),
  tempBtn: $("temp-btn"),
  tempName: $("temp-name"),
  tempMenu: $("temp-menu"),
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
  stopBtn: $("stop-btn"),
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
  copy:
    '<span class="copy-ico">' +
    '<svg class="ico ico-copy" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V7.5A2.5 2.5 0 0 1 7.5 5H15"/></svg>' +
    '<svg class="ico ico-check" viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="M5 12.6l4.1 4.1L19 7.2"/></svg>' +
    "</span>",
  tick: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.6l4.1 4.1L19 7.2"/></svg>',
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
  toastTimer = setTimeout(() => node.classList.remove("show"), 2800);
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

// Light is the default. Dark is chosen in Settings.
const readTheme = () => (store.get(KEYS.theme) === "dark" ? "dark" : "light");

function applyTheme(theme, persist = true) {
  const next = theme === "dark" ? "dark" : "light";
  html.dataset.theme = next;
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", next === "dark" ? "#111720" : "#FFFFFF");
  document.querySelectorAll('input[name="theme"]').forEach((input) => {
    input.checked = input.value === next;
  });
  if (persist) store.set(KEYS.theme, next);
}

function readSettings() {
  const temp = parseFloat(store.get(KEYS.temp));
  const maxTokens = parseFloat(store.get(KEYS.maxTokens));
  return {
    temp: round1(clamp(Number.isFinite(temp) ? temp : DEFAULT_TEMP, 0, 1)),
    maxTokens: Math.round(clamp(Number.isFinite(maxTokens) ? maxTokens : 512, MIN_TOKENS, 2048)),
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

let live = blankChat();          // the chat being written
let viewing = null;              // a saved chat shown read-only, or null
let replyBusy = false;
let draftTimer = 0;
let modelReady = false;
let modelLoading = false;
let introFinish = null;          // ends the cutscene early when set
let currentMode = DEFAULT_MODE;  // the mode the user has selected
let loadedMode = null;           // the mode of the engine that is loaded
let loadedAttempt = null;        // { name, nCtx, lowRam } for the loaded engine
let activeHalt = null;           // stops the reply in progress, when there is one
let renderFrame = 0;             // the animation frame that is redrawing a streaming reply
let pendingRender = null;        // the newest text waiting to be drawn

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
  document.title = value ? `${value} · Sol` : "Sol";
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

// Removes the chat markers, and hides a marker that is still arriving at the end of the text.
function cleanModelText(raw) {
  let text = String(raw ?? "");
  for (const marker of STOP_MARKERS) text = text.split(marker).join("");
  return text.replace(/<\|[^|>\n]*$/, "");
}

// The position of the earliest stop marker, or -1. Used to cut the reply the moment the model ends.
function firstMarker(text) {
  let best = -1;
  for (const marker of STOP_MARKERS) {
    const at = text.indexOf(marker);
    if (at !== -1 && (best === -1 || at < best)) best = at;
  }
  return best;
}

// Splits raw model output into reasoning and answer. Works while the reply is still streaming.
function splitThink(raw) {
  const text = cleanModelText(raw);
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
// closes when the answer starts. The drawer keeps its place between updates.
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
    if (wasThinking && !parts.thinking) drawer.open = false;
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
  let text = cleanModelText(raw);
  if (splitThink(text).thinking) text += THINK_CLOSE;
  if (note) text = text ? `${text}\n\n${note}` : note;
  return text;
}

function copyButton(bubble) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "copy-btn";
  btn.setAttribute("aria-label", "Copy message");
  btn.innerHTML = `${ICON.copy}<span class="copy-label">Copy</span>`;

  let timer = 0;
  btn.addEventListener("click", async () => {
    if (!(await copyText(copyableText(bubble)))) {
      toast("Couldn’t copy. Select the text instead.");
      return;
    }
    const label = btn.querySelector(".copy-label");
    btn.classList.add("copied");
    label.textContent = "Copied";
    clearTimeout(timer);
    timer = setTimeout(() => {
      btn.classList.remove("copied");
      label.textContent = "Copy";
    }, 1600);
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

// Redraws at most once per frame while a reply streams. Redrawing on every token is slow on phones.
function queueRender(bubble, raw) {
  pendingRender = { bubble, raw };
  if (!renderFrame) renderFrame = requestAnimationFrame(flushRender);
}

function flushRender() {
  renderFrame = 0;
  const job = pendingRender;
  pendingRender = null;
  if (job) updateBubble(job.bubble, job.raw);
}

function cancelQueuedRender() {
  if (renderFrame) cancelAnimationFrame(renderFrame);
  renderFrame = 0;
  pendingRender = null;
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

// Shows Send or Stop, and keeps the pickers in step with the settings.
function syncComposer() {
  el.sendBtn.hidden = replyBusy;
  el.stopBtn.hidden = !replyBusy;
  el.sendBtn.disabled = replyBusy || !el.userInput.value.trim();
  el.composerBox.classList.toggle("is-busy", replyBusy);
  el.composerLabel.textContent = replyBusy ? "Sol is replying…"
    : viewing ? "Saved chat · send to start a new one"
    : "Type here";
  el.userInput.placeholder = viewing ? "Send a message to start a new chat" : "Ask Sol anything…";
  renderPickers();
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

// The largest reply that still fits after the prompt. The Deep Research floor applies only in Deep.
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
    setLoaderText(`Download the ${modeLabel(currentMode)} model first. It only happens once.`);
    nudgeLoader();
    return;
  }

  if (engineBusy) {
    toast("Sol is still finishing the last reply. Try again in a moment.");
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

// Streams one reply. It stops on its own at the model's end marker, when the user presses Stop,
// or when a watchdog fires. Every stop path ends with a clear message or a clean answer.
async function streamReply(prompt, limit) {
  const tempValue = Number(window.SOLANCE_SETTINGS.temp);
  const { row, bubble } = addMessage("assistant");
  row.classList.add("streaming");
  replyBusy = true;
  syncComposer();
  scrollToLatest(false);

  const controller = new AbortController();
  const aborted = new Promise((resolve) => controller.signal.addEventListener("abort", resolve, { once: true }));
  let stopReason = null;           // "user" | "marker" | "stalled" | "slow"
  let closed = false;              // true once this reply's UI has been finished
  let failure = null;
  let latest = "";
  let tokens = 0;

  const halt = (reason) => {
    if (stopReason) return;
    stopReason = reason;
    controller.abort();
  };
  activeHalt = halt;

  const started = performance.now();
  let firstAt = 0;
  let lastAt = started;

  const watchdog = setInterval(() => {
    const now = performance.now();
    if (!firstAt && now - started > FIRST_TOKEN_TIMEOUT_MS) halt("stalled");
    else if (firstAt && now - lastAt > STALL_TIMEOUT_MS) halt("stalled");
    else if (now - started > MAX_REPLY_MS) halt("slow");
  }, 1000);

  const clearEngineBusy = () => { engineBusy = false; };

  try {
    const completion = wllama.createCompletion(prompt, {
      nPredict: limit,
      sampling: {
        temp: Number.isFinite(tempValue) ? tempValue : DEFAULT_TEMP,
        top_p: 0.9,
        penalty_repeat: 1.08,
      },
      stopTokens: STOP_TOKENS,
      abortSignal: controller.signal,
      onNewToken: (_token, _piece, currentText) => {
        if (closed) return;
        const now = performance.now();
        if (!firstAt) firstAt = now;
        lastAt = now;
        tokens += 1;

        const cut = firstMarker(currentText);
        if (cut !== -1) {
          latest = currentText.slice(0, cut);
          queueRender(bubble, latest);
          halt("marker");
          return;
        }
        latest = currentText;
        queueRender(bubble, latest);
      },
    });

    engineBusy = true;
    completion.then(clearEngineBusy, clearEngineBusy);

    // Resolves when the engine finishes or when we stop. Stopping never waits on the engine.
    await Promise.race([completion, aborted]);
  } catch (err) {
    if (!stopReason) failure = err;
  } finally {
    closed = true;
    clearInterval(watchdog);
    cancelQueuedRender();
    activeHalt = null;
    row.classList.remove("streaming");

    const decodeSeconds = firstAt ? (performance.now() - firstAt) / 1000 : 0;
    const perSecond = decodeSeconds > 0 ? (tokens / decodeSeconds).toFixed(2) : "0";
    const totalSeconds = ((performance.now() - started) / 1000).toFixed(1);
    console.info(`[Sol] ${tokens} tokens in ${totalSeconds} s, ${perSecond} tokens/s after the first. Stop: ${stopReason ?? "finished"}.`);

    const parts = splitThink(latest);
    renderAssistant(bubble, finishRaw(latest, replyNote({ failure, stopReason, parts })));

    replyBusy = false;
    syncComposer();
    saveDraft();
    renderChats();
    updateScrollButton();
  }
}

// The note shown at the end of a reply that did not finish cleanly. Empty when nothing needs saying.
function replyNote({ failure, stopReason, parts }) {
  if (failure) return `Sol couldn’t finish that reply. ${failure.message ?? ""}`.trim();
  if (stopReason === "stalled") {
    return "Sol stopped responding. This device may be busy or short on memory. Close other tabs and try again, or lower Max tokens in Advanced.";
  }
  if (stopReason === "slow") {
    return "This reply took longer than four minutes, so it was stopped. Try a lower Max tokens setting in Advanced, or close other tabs.";
  }
  if (stopReason === "user") return parts.answer ? "" : "Stopped.";
  if (parts.answer) return "";
  if (parts.hasThink) return "The reasoning ran out before an answer was written. Try a higher Max tokens setting in Advanced.";
  return "No reply was produced. Try rephrasing.";
}

/* ---------- Chat page: pickers for model and temperature ---------- */

function closeMenus() {
  document.querySelectorAll(".picker .menu").forEach((menu) => { menu.hidden = true; });
  document.querySelectorAll(".picker .pill").forEach((btn) => btn.setAttribute("aria-expanded", "false"));
}

function togglePicker(button, menu) {
  const opening = menu.hidden;
  closeMenus();
  if (opening) {
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    menu.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
  }
}

// Builds one menu from its options. Choosing an item closes the menu and calls onPick with its value.
function buildMenu(menu, options, onPick) {
  menu.replaceChildren(...options.map((opt) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "menu-item";
    item.setAttribute("role", "menuitemradio");
    item.dataset.value = String(opt.value);

    const text = document.createElement("span");
    text.className = "mi-text";
    const title = document.createElement("span");
    title.className = "mi-title";
    title.textContent = opt.label;
    const desc = document.createElement("span");
    desc.className = "mi-desc";
    desc.textContent = opt.desc;
    text.append(title, desc);

    const check = document.createElement("span");
    check.className = "mi-check";
    check.innerHTML = ICON.tick;

    item.append(text, check);
    item.addEventListener("click", () => {
      closeMenus();
      onPick(opt.value);
    });
    return item;
  }));
}

// Shows the current choice on each pill and ticks it in its menu.
function renderPickers() {
  if (!el.modeName || !el.tempName) return;
  el.modeName.textContent = modeLabel(currentMode);
  el.modeMenu.querySelectorAll(".menu-item").forEach((item) => {
    item.setAttribute("aria-checked", String(item.dataset.value === currentMode));
  });

  const temp = window.SOLANCE_SETTINGS.temp;
  const nearest = TEMP_OPTIONS.reduce((best, t) => (Math.abs(t.value - temp) < Math.abs(best.value - temp) ? t : best));
  el.tempName.textContent = nearest.label;
  el.tempMenu.querySelectorAll(".menu-item").forEach((item) => {
    item.setAttribute("aria-checked", String(item.dataset.value === String(nearest.value)));
  });
}

function setTemp(value) {
  const temp = round1(clamp(Number(value), 0, 1));
  commit({ temp });
  renderPickers();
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
  if (url.includes("FILL_IN")) return `${label} isn’t set yet. Add its file name to MODEL_FILES in ui.js.`;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return `${label} isn’t a valid web address.`;
  }
  if (parsed.protocol !== "https:") return `${label} must start with https://.`;
  if (parsed.pathname.includes("/blob/")) {
    return `${label} uses /blob/, which is the Hugging Face web page. It should use /resolve/ so it points at the file.`;
  }
  if (!parsed.pathname.includes("/resolve/")) return `${label} should contain /resolve/main/ for a Hugging Face file.`;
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
    throw new EngineError(
      "check",
      navigator.onLine
        ? "Couldn’t reach the engine file on jsDelivr. Check the connection and try again."
        : OFFLINE_MESSAGE,
      err,
    );
  }
  if (!res.ok) {
    throw new EngineError(
      "check",
      `The engine file returned ${res.status}. WLLAMA_VERSION in ui.js may not match a published @wllama/wllama version.`,
    );
  }
  console.info("[Sol] engine file found:", url);
}

// Checks every file in the list. Only a clear "not found" or "forbidden" stops the load here.
async function probeModels(urls) {
  await Promise.all(urls.map(async (url) => {
    let res;
    try {
      res = await fetch(url, { method: "HEAD" });
    } catch (err) {
      console.warn("[Sol] Couldn’t pre-check a model file. Loading will still be tried.", err);
      return;
    }
    if ([401, 403, 404].includes(res.status)) {
      throw new EngineError(
        "check",
        `A model file returned ${res.status}. Check its name in the Hugging Face repository, and make sure the repository is public.`,
      );
    }
    console.info("[Sol] model file responded:", res.status, url);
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
    console.warn(`[Sol] exit() after ${reason} failed. Ignored, so the real error is shown instead.`, err);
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
    console.warn("[Sol] Couldn’t clear the Cache Storage copy.", err);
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
    console.warn("[Sol] Couldn’t clear the private file copy.", err);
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
    name: `${modeLabel(mode)} model`,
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

let lastProgressAt = 0;
let downloadWatch = 0;

function startDownloadWatch() {
  stopDownloadWatch();
  lastProgressAt = performance.now();
  downloadWatch = setInterval(() => {
    if (performance.now() - lastProgressAt > DOWNLOAD_STALL_MS) {
      setLoaderText(navigator.onLine
        ? "The download has stalled. Sol is still trying. Check your connection if this continues."
        : OFFLINE_MESSAGE);
    }
  }, 5000);
}

function stopDownloadWatch() {
  clearInterval(downloadWatch);
  downloadWatch = 0;
}

// Creates a new engine and loads one model into it. A failed engine is dropped, never reused.
// If a multi-thread load fails, it is retried once on a single thread.
async function createAndLoad(Wllama, attempt, threads) {
  console.info(`[Sol] loading the ${attempt.name} with n_ctx ${attempt.nCtx} and ${threads} thread(s)`, attempt.urls);
  const engine = await engineStep("create", async () => new Wllama(WASM_PATHS));
  try {
    setLoaderText(`Downloading the ${attempt.name}…`);
    await engineStep("load", () => engine.loadModelFromUrl(attempt.source, {
      n_ctx: attempt.nCtx,
      n_threads: threads,
      ...MEMORY_OPTIONS,
      progressCallback: ({ loaded, total }) => {
        lastProgressAt = performance.now();
        const pct = total ? Math.min(100, (loaded / total) * 100) : 0;
        el.progressBar.style.width = `${pct.toFixed(1)}%`;
        setLoaderText(`Downloading the ${attempt.name}… ${Math.round(pct)}%`);
      },
    }));
    return engine;
  } catch (err) {
    await safeExit(engine, "a failed load");
    if (threads > 1 && THREAD_ERROR.test(`${err?.cause?.message ?? ""} ${err?.message ?? ""}`)) {
      console.warn("[Sol] Multi-thread load failed. Retrying on one thread.", err);
      return createAndLoad(Wllama, attempt, 1);
    }
    throw err;
  }
}

// Tries the attempts in order. A memory failure clears that model's partial files and moves on.
// Other errors are thrown at once.
async function loadWithFallback(Wllama, attempts, mode, threads) {
  for (let i = 0; i < attempts.length; i += 1) {
    const attempt = attempts[i];
    try {
      const engine = await createAndLoad(Wllama, attempt, threads);
      loadedAttempt = { name: attempt.name, nCtx: attempt.nCtx, lowRam: attempt.lowRam };
      if (attempt.lowRam) store.set(lowRamKey(mode), "1");
      return engine;
    } catch (err) {
      if (!isMemoryFailure(err)) throw err;
      await clearPartialModels(attempt.urls);
      el.progressBar.style.width = "0%";
      const next = attempts[i + 1];
      if (!next) throw err;
      console.warn(`[Sol] The ${attempt.name} ran out of memory. Trying the ${next.name} at n_ctx ${next.nCtx}.`, err);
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
  setLoaderText(`Checking the ${modeLabel(mode)} model…`);
  startDownloadWatch();

  try {
    if (!navigator.onLine) throw new EngineError("check", OFFLINE_MESSAGE);

    const attempts = planAttempts(mode);
    const threads = engineThreads();
    console.info("[Sol] environment", {
      ...environmentReport(),
      mode,
      threads,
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

    const engine = await loadWithFallback(Wllama, attempts, mode, threads);

    // Stored only after a successful load, so a failed engine is never reused.
    wllama = engine;
    loadedMode = mode;
    modelReady = true;
    el.progressBar.style.width = "100%";
    el.statusDot.classList.add("ready");
    el.loaderBanner.classList.add("is-ready");
    const smaller = loadedAttempt?.lowRam ? " This device is using the smaller model." : "";
    setLoaderText(`Ready in ${modeLabel(mode)} mode. Replies are generated on this device.${smaller}`);
    console.info("[Sol] model loaded", loadedAttempt);
    toast("Model ready on this device");
  } catch (err) {
    const failure = err instanceof EngineError
      ? err
      : new EngineError("unknown", err?.message || String(err), err);

    console.error(`[Sol] Model load failed at the "${failure.stage}" step: ${failure.message}`);
    console.error("[Sol] Underlying error:", failure.cause ?? failure);

    if (!navigator.onLine) {
      setLoaderText(OFFLINE_MESSAGE);
    } else {
      const hint = isMemoryFailure(failure) ? MEMORY_HINT : (ENGINE_HINTS[failure.stage] ?? "");
      setLoaderText(`Couldn’t load the model at the ${failure.stage} step. ${failure.message} ${hint}`.trim());
    }
    el.loadBtn.disabled = false;
    el.loadBtn.textContent = "Try again";
  } finally {
    stopDownloadWatch();
    modelLoading = false;
    el.loaderBanner.classList.remove("is-loading");
  }
}

/* ---------- Chat page: switching models ---------- */

// Changing model closes the loaded engine and resets its state. If a model was loaded, the new
// model loads straight away. Otherwise the banner describes the choice.
async function switchMode(next) {
  if (next === currentMode) return;
  if (replyBusy) return toast("Wait for the reply to finish");
  if (modelLoading) return toast("Wait for the model to finish loading");
  if (engineBusy) return toast("Sol is still finishing the last reply");

  const wasReady = modelReady;
  currentMode = next;
  store.set(KEYS.mode, next);
  renderPickers();

  if (wllama) await safeExit(wllama, "switching models");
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
    toast(`Loading the ${modeLabel(next)} model…`);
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
  setLoaderText(idleText(currentMode));
  renderTranscript(live.messages);
  renderChats();
  initRefs();

  // Model and temperature menus
  buildMenu(el.modeMenu, MODE_OPTIONS, (value) => switchMode(value));
  buildMenu(el.tempMenu, TEMP_OPTIONS, (value) => setTemp(value));
  el.modeBtn.addEventListener("click", () => togglePicker(el.modeBtn, el.modeMenu));
  el.tempBtn.addEventListener("click", () => togglePicker(el.tempBtn, el.tempMenu));
  renderPickers();
  syncComposer();
  autoGrow();
  setInterval(syncGreeting, 60_000);

  // Sidebar
  setSidebar(html.dataset.sidebar === "open", { remember: false });
  el.sidebarToggle.addEventListener("click", () => setSidebar(false));
  el.menuBtn.addEventListener("click", () => setSidebar(true));
  el.scrim.addEventListener("click", () => setSidebar(false));
  mobileMedia.addEventListener("change", () => {
    setSidebar(!mobileMedia.matches && store.get(KEYS.sidebar) !== "closed", { remember: false });
  });

  // Escape closes an open menu first, then stops a reply, then closes the sidebar on phones.
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (document.querySelector(".picker .menu:not([hidden])")) closeMenus();
    else if (replyBusy) activeHalt?.("user");
    else if (mobileMedia.matches) setSidebar(false);
  });

  // Clicking anywhere outside a menu closes it.
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".picker")) closeMenus();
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
    document.title = live.title ? `${live.title} · Sol` : "Sol";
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
  el.stopBtn.addEventListener("click", () => activeHalt?.("user"));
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

  // Introduction and model
  el.csSkip.addEventListener("click", () => introFinish?.());
  el.csContinue.addEventListener("click", () => introFinish?.());
  el.loadBtn.addEventListener("click", loadModel);
  el.chatLog.addEventListener("scroll", updateScrollButton, { passive: true });
  el.scrollBtn.addEventListener("click", () => scrollToLatest(true));
  window.addEventListener("resize", autoGrow);

  // Connection changes. Replies run on the device, so only downloads need the network.
  window.addEventListener("offline", () => {
    if (modelLoading) setLoaderText(OFFLINE_MESSAGE);
  });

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

  // There are no accounts. These two buttons reset local data instead.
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
      lowRamKey("fast"), lowRamKey("deep"),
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
