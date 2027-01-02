/* ui.js — Sol
   One file for three pages, chosen by body[data-page]: "setup", "chat" and "settings".
   Fast, Deep Research, and Powhehi. Each uses local WebGPU or CPU engines. No sign-in,
   no build step, no dependencies. */

/* ---------- Models ---------- */

const hfFile = (repo, file) => `https://huggingface.co/${repo}/resolve/main/${file}`;

const MODELS = {
  fast: {
    name: "RBH-2.0",
    summary: "Quickest answers for everyday questions.",
    noDocsPrompt:
      "You are Solance, an accurate, helpful, and low-hallucination AI assistant. Answer clearly and directly using your own knowledge. Do not say \"as a text-based AI model\"; answer helpfully and refuse only genuinely impossible or nonsensical premises. If a question asks about something fake or impossible, gently point out the false premise instead of making things up. Never open with or include apologies about being an AI, a text-based model, or a language model (for example, \"I apologize as an AI text-based model\"); answer the question directly.",
    prompt:
      "You are Solance, a helpful AI assistant. Use the reference snippets below to help answer the user's question and cite [Doc 1] when used. If the snippets only partially cover the topic, still give a direct, helpful answer using what you know—never apologize, never mention missing documents, and never refuse to answer.",
    webgpu: { id: "solance-3b-v2-fast-MLC", repo: "Sol-ance/solance-3b-v2-fast-MLC" },
    cpu: {
      repo: "Sol-ance/solance-3b-v2-fast-GGUF",
      desktop: "solance-3b-v2-fast-Q4_K_M.gguf",
    },
  },
  deep: {
    name: "Ton 2.0",
    summary: "Reasons step by step before it answers. Slower, more careful.",
    noDocsPrompt:
      "You are Solance Deep Research, a rigorous analytical AI assistant. Before answering, carefully verify every claim inside <think>...</think> tags, then give a clear, accurate answer using your own knowledge.",
    prompt:
      "You are Solance Deep Research, a rigorous analytical AI assistant. Before answering, carefully verify every claim inside <think>...</think> tags. When reference documents ([Doc 1], [Doc 2], etc.) are provided, cross-check all sources, resolve contradictions, cite every claim inline as [Doc N], and explicitly refuse any detail not supported by the text.",
    webgpu: { id: "solance-3b-v2-deep-MLC", repo: "Sol-ance/solance-3b-v2-deep-MLC" },
    cpu: {
      repo: "Sol-ance/solance-3b-v2-deep-GGUF",
      desktop: "solance-3b-v2-deep-Q4_K_M.gguf",
    },
  },
  powhehi: {
    name: "The Unicorn 2.0",
    summary: "Playful, witty, and expressive.",
    noDocsPrompt:
      "You are Solance, a playful, witty, and expressive AI assistant. Answer clearly and directly using your own knowledge with warmth and light humor. Do not say \"as a text-based AI model\"; answer helpfully and refuse only genuinely impossible or nonsensical premises. If a question asks about something fake or impossible, playfully point out the false premise instead of making things up. Never open with or include apologies about being an AI, a text-based model, or a language model (for example, \"I apologize as an AI text-based model\"); answer the question directly.",
    prompt:
      "You are Solance, a helpful AI assistant. Use the reference snippets below to help answer the user's question and cite [Doc 1] when used. If the snippets only partially cover the topic, still give a direct, helpful answer using what you know—never apologize, never mention missing documents, and never refuse to answer.",
  },
};
const POWHEHI_SUFFIX =
  " Respond with a warm, playful, witty, and engaging personality while keeping every answer accurate, citing reference documents inline as [Doc N], and refusing details not in the text.";

const MODE_ORDER = ["fast", "deep", "powhehi"];
const DOWNLOAD_MODES = ["fast", "deep"];
const engineMode = (mode) => mode === "powhehi" ? "fast" : mode;
const WEBGPU_LIB = "Qwen2.5-3B-Instruct-q4f16_1_cs1k-webgpu.wasm";
const MOBILE_WEBGPU = {
  fast: {
    model: "https://huggingface.co",
    model_id: "solance-1.5b-v2-fast-q4f16_1-MLC",
    model_lib: "https://huggingface.co",
    context_window_size: 2048,
  },
  deep: {
    model: "https://huggingface.co",
    model_id: "solance-1.5b-v2-deep-q4f16_1-MLC",
    model_lib: "https://huggingface.co",
    context_window_size: 2048,
  },
};
const WEBLLM_URL = "https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm/+esm";

// The lighter fallback for devices that run out of memory.
const LOW_RAM = { name: "Sol 1.1", repo: "Sol-ance/solance-1.5b-v1.1-GGUF", file: "solance-1.5b-v1.1-Q4_K_M.gguf" };

// One version for the JavaScript and the WebAssembly files. They must match.
const WLLAMA_VERSION = "2.3.7";
const WLLAMA_BASE = `https://cdn.jsdelivr.net/npm/@wllama/wllama@${WLLAMA_VERSION}/esm`;
const WLLAMA_MODULE_URL = `${WLLAMA_BASE}/index.js`;
const WASM_PATHS = {
  "single-thread/wllama.wasm": `${WLLAMA_BASE}/single-thread/wllama.wasm`,
  "multi-thread/wllama.wasm": `${WLLAMA_BASE}/multi-thread/wllama.wasm`,
};

const N_CTX_MOBILE = 2048;
const N_CTX = { desktop: 2048, lowRam: 1024, webgpu: 4096 };
const MEMORY_OPTIONS = { n_batch: 256, cache_type_k: "q8_0", cache_type_v: "q8_0" };

/* ---------- Generation ---------- */

// Qwen ChatML end-of-turn and end-of-text ids. The text markers cut a reply as well.
const STOP_TOKENS = [151645, 151643];
const STOP_MARKERS = ["<|im_end|>", "<|im_start|>", "<|endoftext|>"];
const THINK_OPEN = "<think>";
const THINK_CLOSE = "</think>";
const DEEP_PREFIX = "<think>\n"; // Deep Research starts in the reasoning drawer

const CHARS_PER_TOKEN = 3;
const MIN_REPLY_TOKENS = 64;
const DEFAULTS = { temp: 0.1 };
const MAX_SAVED_CHATS = 50;
const TIMEOUTS = {
  firstToken: 120000, // no first word within two minutes
  stall: 60000, // silent for a minute part-way through a reply
  stopGrace: 1500, // time the engine gets to honour a stop before it is reset
  downloadStall: 60000,
};

// Creativity sets the temperature. It is shown in the menu under the message box.
const CREATIVITY = [
  { value: 0.1, label: "Low", desc: "Steady and precise." },
  { value: 0.3, label: "Medium", desc: "A little more variety." },
  { value: 0.5, label: "Normal", desc: "Balanced." },
  { value: 0.7, label: "High", desc: "More varied and inventive." },
  { value: 0.9, label: "Maximum", desc: "Most varied. Can drift." },
];

// Questions about Sol show the answer at once. The model is not called for them.
const SOL_QUESTION = /\b(who|what)('s|’s|\s+is|\s+are|\s+was)?\s+(sol|solance)\b|\b(about|introduce|explain)\s+(sol|solance)\b/i;
const SOL_ANSWER =
  "Sol is a private assistant that runs entirely on this device. It answers from its own knowledge, and your conversations stay in this browser.";

const BLOCKED_REPLY = "Sol isn’t able to respond to that.";
const OFFLINE_MESSAGE =
  "You’re offline. Sol needs the internet once to download its models. After that, replies run on this device.";

const ENGINE_HINTS = {
  check: "Check the model file names and WLLAMA_VERSION in ui.js.",
  import: "The engine script didn’t load. Check the connection, then reload the page.",
  create: "The engine couldn’t start on this device. Reload the page and try again.",
  load: "The model didn’t finish loading. Check the connection, then try again.",
};
const MEMORY_HINT = "This device couldn’t hold the model. Close other tabs and try again.";
const MEMORY_ERROR = /length out of range|out of memory|cannot allocate|allocation failed|memory/i;
const THREAD_ERROR = /thread|sharedarray/i;

/* ---------- Greetings for a new chat ---------- */

const BAND_LABEL = { morning: "Good morning", afternoon: "Good afternoon", evening: "Good evening", night: "Late night" };
const HERO_LINES = {
  morning: {
    fast: ["Morning, {name}. What’s on your mind?", "Good morning, {name}. Where shall we start?", "Up early, {name}? Ask me anything."],
    deep: ["Good morning, {name}. What shall we examine together?", "Morning, {name}. Bring me a question worth reasoning through.", "Ready when you are, {name}. Take your time with it."],
    powhehi: ["Morning, {name}. Let's make this a good one.", "Good morning, {name}. Bring me your best question.", "Coffee's optional, curiosity isn't, {name}."],
  },
  afternoon: {
    fast: ["Afternoon, {name}. What can I help with?", "How’s the day going, {name}?", "Whenever you’re ready, {name}."],
    deep: ["Afternoon, {name}. Which problem should we work through?", "Good afternoon, {name}. Share the details and we will go step by step.", "Ready to reason it through, {name}?"],
    powhehi: ["Afternoon, {name}. What are we untangling today?", "A question, a puzzle, a tiny mystery, {name}?", "Let's put that afternoon curiosity to work, {name}."],
  },
  evening: {
    fast: ["Evening, {name}. What are we working on?", "Good evening, {name}. Ask away.", "Anything you’d like to figure out tonight, {name}?"],
    deep: ["Good evening, {name}. Shall we review something carefully?", "Evening, {name}. A considered answer is one question away.", "What needs a careful answer tonight, {name}?"],
    powhehi: ["Evening, {name}. Let's give that question some sparkle.", "What's on the agenda tonight, {name}?", "Ready when you are, {name}. Let's make it interesting."],
  },
  night: {
    fast: ["Late night chat, {name}?", "Still up, {name}? I’m here.", "Whenever you’re ready, {name}."],
    deep: ["Late night, {name}. Something you want to think through properly?", "Still up, {name}? Let’s take it slowly.", "Quiet hours, {name}. What should we examine?"],
    powhehi: ["A late-night question, {name}? Those can be the best ones.", "Still curious, {name}? I'm here for it.", "Let's make this little night owl moment count, {name}."],
  },
};

/* ---------- Words that cannot be used in a name or typed to Sol ---------- */

const BLOCKED = new Set([
  "fuck", "fucker", "fucking", "motherfucker", "shit", "shitty", "bullshit", "bitch", "bastard",
  "asshole", "stupid", "gay", "les", "retard", "retarded", "lesbian", "rasist", "nigeria", "black","baka", "ass", "dick", "dickhead", "cock", "pussy", "cunt", "whore", "slut", "wanker",
  "piss", "retard", "faggot", "fag", "nigger", "nigga", "chink", "kike", "spic", "tranny",
]);
// Words that start with one of these are blocked too, such as "fuckers" or "niggas".
const BLOCKED_PREFIXES = ["fuck", "cunt", "nigg", "faggot", "retard"];
const LEET = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i" };
const NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}'’ .-]{1,39}$/u;

const KEYS = Object.freeze({
  theme: "solance.theme",
  sidebar: "solance.sidebar",
  temp: "solance.temp",
  systemPrompt: "solance.systemPrompt",
  profile: "solance.profile",
  chats: "solance.chats",
  draft: "solance.draft",
  mode: "solance.mode",
  refDocs: "solance.refDocs",
  modelUsage: "solance.modelUsage",
});
const readyKey = (mode) => `solance.ready.${mode}`;
const lowRamKey = (mode) => `solance.lowRam.${mode}`;
const modelReadyKey = (mode) => readyKey(engineMode(mode));
// Set only after a WebGPU model is stored in WebLLM's IndexedDB cache on this device.
const cachedOnDeviceKey = (mode) => `solance.cached.${engineMode(mode)}`;
const modelLowRamKey = (mode) => lowRamKey(engineMode(mode));

/* ---------- Page setup ---------- */

const PAGE = document.body.dataset.page || "chat";
const html = document.documentElement;
const mobileMedia = window.matchMedia("(max-width: 820px)");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const isMobileOrTablet =
  /iPad|iPhone|iPod|Android|Mobile|Tablet/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const WEBGPU_BOOTING_KEY = "solance.webgpu.booting";
const WEBGPU_CRASHED_KEY = "solance.webgpu.crashed";
const WEBGPU_CRASHED = (() => {
  try {
    if (sessionStorage.getItem(WEBGPU_BOOTING_KEY) === "1") {
      sessionStorage.setItem(WEBGPU_CRASHED_KEY, "1");
      sessionStorage.removeItem(WEBGPU_BOOTING_KEY);
      return true;
    }
    return sessionStorage.getItem(WEBGPU_CRASHED_KEY) === "1";
  } catch {
    return false;
  }
})();

const $ = (id) => document.getElementById(id);

// Every element any page uses. A page only touches the ones it has.
const el = {
  sidebar: $("sidebar"),
  sidebarToggle: $("sidebar-toggle"),
  menuBtn: $("menu-btn"),
  scrim: $("scrim"),
  newChat: $("clear-btn"),
  chatsList: $("saved-chats"),
  chatsClear: $("chats-clear"),
  profileLink: $("profile-link"),
  profileAvatar: $("profile-avatar"),
  profileLabel: $("profile-label"),
  profileSub: $("profile-sub"),
  chatTitle: $("chat-title"),
  shareBtn: $("share-btn"),
  status: $("status"),
  statusText: $("status-text"),
  progressBar: $("progress-bar"),
  heroEyebrow: $("hero-eyebrow"),
  heroTitle: $("hero-title"),
  heroSub: $("hero-sub"),
  stage: $("stage"),
  chatLog: $("chat-log"),
  scrollBtn: $("scroll-bottom"),
  refsCount: $("rag-count"),
  refsClear: $("rag-clear"),
  refsInput: $("rag-input"),
  webSearchStatus: $("websearch-status"),
  chatForm: $("chat-form"),
  composerBox: $("composer-box"),
  userInput: $("user-input"),
  imageInput: $("scan-input"),
  imagePreview: $("image-preview"),
  imagePreviewImg: $("image-preview-img"),
  imageRemove: $("image-remove"),
  cameraBtn: $("scan-btn"),
  pickerBtn: $("picker-btn"),
  pickerLabel: $("picker-label"),
  pickerMenu: $("picker-menu"),
  micBtn: $("mic-btn"),
  sendBtn: $("send-btn"),
  nameForm: $("name-form"),
  nameInput: $("name"),
  nameMsg: $("name-msg"),
  openBtn: $("open-btn"),
  profileForm: $("profile-form"),
  profileName: $("profile-name"),
  profilePhoto: $("profile-photo"),
  profileRemove: $("profile-remove"),
  profileStatus: $("profile-status"),
  settingsAvatar: $("settings-avatar"),
  settingsName: $("settings-name"),
  systemPrompt: $("system-prompt"),
  systemReset: $("system-reset"),
  clearChats: $("settings-clear-chats"),
  profileDelete: $("profile-delete"),
  errorDialog: $("error-dialog"),
  errorTitle: $("error-title"),
  errorBody: $("error-body"),
  errorClose: $("error-close"),
  errorRetry: $("error-retry"),
};

/* ---------- Small helpers ---------- */

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const round1 = (n) => Math.round(n * 10) / 10;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const noop = () => {};
try { void navigator.storage?.persist?.().catch(noop); } catch { /* storage unavailable */ }
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const nearestOption = (list, value) =>
  list.reduce((best, option) => (Math.abs(option.value - value) < Math.abs(best.value - value) ? option : best));
const dateLabel = (ts) =>
  new Date(ts).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const messageOf = (err) => err?.message || String(err ?? "Unknown error");

function h(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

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
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },
};

// Saved chats keep their photo thumbnails. If storage is full, the photos are dropped so the text still saves.
const withoutPhotos = (value) => JSON.parse(JSON.stringify(value, (key, item) => (key === "image" ? undefined : item)));
function saveWithPhotos(key, value) {
  if (!store.setJSON(key, value)) store.setJSON(key, withoutPhotos(value));
}

// Static markup only. User content never goes into these strings.
const ICON = {
  user: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="9" r="3.6"/><path d="M4.9 20c1.4-3.6 4-5.4 7.1-5.4s5.7 1.8 7.1 5.4"/></svg>',
  send: '<span class="sol-mark" aria-hidden="true"><span class="sol-core"></span><span class="sol-orbit"><span class="sol-dot"></span></span></span>',
  copy:
    '<span class="copy-ico">' +
    '<svg class="ico ico-copy" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V7.5A2.5 2.5 0 0 1 7.5 5H15"/></svg>' +
    '<svg class="ico ico-check" viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="M5 12.6l4.1 4.1L19 7.2"/></svg>' +
    "</span>",
  tick: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.6l4.1 4.1L19 7.2"/></svg>',
  trash: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9.5 7V4.8h5V7M6.5 7l.9 12.2h9.2L17.5 7"/></svg>',
};

// The settings object read by the prompt code. Its fields are updated in place.
function readSettings() {
  const temp = parseFloat(store.get(KEYS.temp));
  store.remove("solance.maxTokens");
  return {
    temp: round1(clamp(Number.isFinite(temp) ? temp : DEFAULTS.temp, 0, 1)),
    systemPrompt: (store.get(KEYS.systemPrompt) ?? "").trim(),
  };
}
window.SOLANCE_SETTINGS = readSettings();

function commit(patch) {
  Object.assign(window.SOLANCE_SETTINGS, patch);
  for (const [name, value] of Object.entries(patch)) store.set(KEYS[name], String(value));
  window.dispatchEvent(new CustomEvent("solance:settings", { detail: { ...window.SOLANCE_SETTINGS } }));
}

const readTheme = () => (store.get(KEYS.theme) === "dark" ? "dark" : "light");
const readMode = () => {
  const mode = store.get(KEYS.mode);
  return Object.prototype.hasOwnProperty.call(MODELS, mode) ? mode : "fast";
};

function applyTheme(theme, persist = true) {
  const next = theme === "dark" ? "dark" : "light";
  html.dataset.theme = next;
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", next === "dark" ? "#0F141C" : "#FFFFFF");
  document.querySelectorAll('input[name="theme"]').forEach((input) => {
    input.checked = input.value === next;
  });
  if (persist) store.set(KEYS.theme, next);
}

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
    node = h("div", "toast");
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
  const area = h("textarea");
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

/* ---------- Profile and names ---------- */

const readProfile = () => {
  const profile = store.getJSON(KEYS.profile, null);
  return profile && typeof profile === "object" ? profile : {};
};
const writeProfile = (patch) => store.setJSON(KEYS.profile, { ...readProfile(), ...patch });
const displayName = () => (readProfile().name || "").trim();
const firstName = () => displayName().split(" ")[0] || "";
const hasName = () => Boolean(displayName());

// Lowercases, swaps look-alike digits and symbols, and splits the text into words.
function wordsOf(text) {
  return text
    .toLowerCase()
    .replace(/[013457@$!]/g, (c) => LEET[c])
    .replace(/[^a-z]+/g, " ")
    .split(" ")
    .filter(Boolean);
}

// A word is blocked if it is on the list, if it matches once stretched letters are shortened,
// or if it starts with a blocked stem.
function isBlockedWord(word) {
  if (BLOCKED.has(word)) return true;
  if (BLOCKED.has(word.replace(/(.)\1+/g, "$1"))) return true;
  return BLOCKED_PREFIXES.some((stem) => word.startsWith(stem));
}

const containsBlocked = (text) => wordsOf(text).some(isBlockedWord);

// Returns the cleaned name, or the reason it cannot be used.
function checkName(raw) {
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name) return { ok: false, message: "" };
  if (name.length < 2) return { ok: false, message: "Use at least two characters." };
  if (!NAME_PATTERN.test(name)) return { ok: false, message: "Use letters, numbers, spaces, apostrophes, dots or dashes." };
  if (containsBlocked(name)) {
    return { ok: false, message: "This username is either offensive or inappropriate. Please choose another." };
  }
  return { ok: true, name: name.slice(0, 40) };
}

function renderSidebarProfile() {
  paintAvatar(el.profileAvatar, readProfile());
  el.profileLabel.textContent = displayName() || "Account";
}

/* ---------- Greeting for a new chat ---------- */

const bandFor = (hour) =>
  hour >= 5 && hour < 12 ? "morning"
  : hour >= 12 && hour < 17 ? "afternoon"
  : hour >= 17 && hour < 22 ? "evening"
  : "night";

// Each new chat opens with a line for the time of day and the model being used.
function renderHero() {
  if (!el.heroTitle) return;
  const band = bandFor(new Date().getHours());
  el.heroEyebrow.textContent = `${BAND_LABEL[band]} · ${MODELS[currentMode].name}`;
  const greetingMode = currentMode === "deep" ? "deep" : "fast";
  el.heroTitle.textContent = pick(HERO_LINES[band][greetingMode]).replace("{name}", firstName() || "there");
  el.heroSub.textContent = MODELS[currentMode].summary;
}

/* ---------- Status line and error popup ---------- */

let hideStatusTimer = 0;

// The status line under the title. state is one of: hidden, loading, ready, error.
function setStatus(state, text, pct = 0) {
  if (!el.status) return;
  clearTimeout(hideStatusTimer);
  el.status.dataset.state = state;
  el.statusText.textContent = text;
  el.progressBar.style.width = `${clamp(pct, 0, 100)}%`;
  if (state === "ready") hideStatusTimer = setTimeout(() => setStatus("hidden", ""), 2500);
}

let errorRetry = null;

// Shows the error popup. With a retry function, the popup offers Try again.
function showError(title, body, retry) {
  if (!el.errorDialog) {
    toast(body);
    return;
  }
  el.errorTitle.textContent = title;
  el.errorBody.textContent = body;
  errorRetry = retry ?? null;
  el.errorRetry.hidden = !retry;
  if (!el.errorDialog.open) el.errorDialog.showModal();
}

function wireErrorDialog() {
  if (!el.errorDialog) return;
  el.errorClose.addEventListener("click", () => el.errorDialog.close());
  el.errorRetry.addEventListener("click", () => {
    const retry = errorRetry;
    errorRetry = null;
    el.errorDialog.close();
    Promise.resolve(retry?.()).catch(noop);
  });
}

/* ---------- Shared state ---------- */

const blankChat = () => ({ title: "", messages: [], date: 0 });

let currentMode = "fast";  // the model the user has chosen
let live = blankChat();     // the conversation being written
let viewing = null;         // a saved conversation shown read-only, or null
let replyBusy = false;      // true while a reply is in progress
let engineBusy = false;     // true until the engine has truly stopped
let titleInterrupt = null;  // stops a background chat name when a send needs the engine
let idleWait = Promise.resolve();
let active = null;          // { mode, kind, handle, nCtx, lowRam, release } for the loaded model
let loading = null;         // { mode, promise } while a model loads in the background
let activeHalt = null;      // stops the reply in progress
let draftTimer = 0;
let renderFrame = 0;
let pendingRender = null;
let prefetching = false;
let gpuCheck = null;
let wllamaModule = null;
let webgpuFailed = WEBGPU_CRASHED;
let attachedImage = null;
let attachedImageUrl = "";
let tesseractWorkerPromise = null;
let visionModelPromise = null;
let preparingReply = false;

/* ---------- Chat storage ---------- */

const readChats = () => {
  const list = store.getJSON(KEYS.chats, []);
  return Array.isArray(list) ? list : [];
};
const writeChats = (list) => saveWithPhotos(KEYS.chats, list);

// A short title from the first few words of the first message.
function autoTitle(text) {
  const words = text.replace(/\s+/g, " ").trim().split(" ").slice(0, 6).join(" ");
  if (!words) return "New chat";
  return words.length > 40 ? `${words.slice(0, 39).trimEnd()}…` : words;
}

const liveTitle = (messages) => live.title || autoTitle(messages.find((m) => m.role === "user")?.text ?? "");

function showTitle(value) {
  el.chatTitle.value = value;
  document.title = value ? `${value} · Sol` : "Sol";
}

function readDraft() {
  const draft = store.getJSON(KEYS.draft, null);
  if (!draft || !Array.isArray(draft.messages)) return blankChat();
  return { title: String(draft.title || ""), messages: draft.messages, date: Number(draft.date) || 0 };
}

// Reads the conversation from the screen. Each reply keeps its raw text and its note.
function readTranscript() {
  return [...el.chatLog.querySelectorAll(".msg-row")]
    .map((row) => {
      const bubble = row.querySelector(".msg");
      return {
        role: row.classList.contains("user") ? "user" : "assistant",
        text: bubble._raw ?? "",
        note: bubble._note ?? "",
        ...(bubble._image ? { image: bubble._image } : {}),
        sources: [...row.querySelectorAll(".source-link")].map((link) => ({
          title: link.textContent,
          url: link.href,
        })),
      };
    })
    .filter((m) => m.text || m.note);
}

function saveDraft() {
  clearTimeout(draftTimer);
  if (viewing) return;
  live.messages = readTranscript();
  if (live.messages.length && !live.date) live.date = Date.now();
  if (live.messages.length || live.title) saveWithPhotos(KEYS.draft, live);
  else store.remove(KEYS.draft);
}

function scheduleDraftSave() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 400);
}

// Moves the live conversation into Recents. A conversation with no question is dropped.
function archiveLive() {
  if (!viewing) live.messages = readTranscript();
  const firstUser = live.messages.find((m) => m.role === "user");
  if (firstUser) {
    const chats = readChats();
    chats.unshift({
      id: newId(),
      title: (live.title || autoTitle(firstUser.text)).slice(0, 60),
      date: live.date || Date.now(),
      model: live.model,
      messages: live.messages,
    });
    writeChats(chats.slice(0, MAX_SAVED_CHATS));
  }
  live = blankChat();
  store.remove(KEYS.draft);
}

/* ---------- Chat page: sidebar and lists ---------- */

function setSidebar(open, { remember = true } = {}) {
  html.dataset.sidebar = open ? "open" : "closed";
  el.sidebarToggle?.setAttribute("aria-expanded", String(open));
  el.menuBtn?.setAttribute("aria-expanded", String(open));
  if (remember && !mobileMedia.matches) store.set(KEYS.sidebar, open ? "open" : "closed");
}

function chatItem({ id, title, date, count, isActive, isLive }) {
  const li = h("li", `chat-item${isActive ? " active" : ""}${isLive ? " live" : ""}`);
  const open = h("button", "chat-open");
  open.type = "button";
  open.dataset.open = id;
  if (isActive) open.setAttribute("aria-current", "true");
  const meta = h("small", "chat-meta", isLive ? "Current chat" : `${dateLabel(date)} · ${count} messages`);
  open.append(h("span", "chat-title", title), meta);
  li.append(open);

  if (!isLive) {
    const del = h("button", "chat-del");
    del.type = "button";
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
      title: liveTitle(liveMessages),
      count: liveMessages.length,
      isLive: true,
      isActive: !viewing,
    }));
  }
  for (const chat of chats) {
    el.chatsList.append(chatItem({
      id: chat.id,
      title: chat.title,
      date: chat.date,
      count: chat.messages?.length ?? 0,
      isActive: viewing?.id === chat.id,
    }));
  }
  if (!el.chatsList.children.length) {
    el.chatsList.append(h("li", "chat-empty", "Your chats will appear here."));
  }
  el.chatsClear.hidden = chats.length === 0;
}

function renderTranscript(messages) {
  el.chatLog.replaceChildren(...messages.map((m) => createMessage(m.role, m.text, m.note, m.sources, false, false, m.image || "").row));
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
  renderHero();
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
function renderMessageText(node, text, isAssistant, streamingPlain = false) {
  node.replaceChildren();
  if (!isAssistant) {
    node.textContent = text;
    return;
  }
  // Plain streamed text stays one text node, so the browser paints it without per-fragment nodes.
  if (streamingPlain && !text.includes("`") && !/\[Doc \d+\]/.test(text)) {
    node.textContent = text;
    return;
  }
  for (const block of text.split(CODE_BLOCK)) {
    if (!block) continue;
    if (block.length >= 6 && block.startsWith("```") && block.endsWith("```")) {
      const pre = h("pre");
      const codeText = block.slice(3, -3).replace(/^[\w+.-]{0,20}\n/, "").replace(/\n$/, "");
      const code = h("code", null, codeText);
      const copyButton = h("button", "code-copy-btn", "Copy");
      copyButton.type = "button";
      copyButton.setAttribute("aria-label", "Copy code block");
      copyButton.title = "Copy code";
      Object.assign(pre.style, {
        position: "relative",
        paddingTop: "2.2rem",
        border: "1px solid rgba(0, 0, 0, 0.18)",
        backgroundColor: "rgba(0, 0, 0, 0.06)",
      });
      Object.assign(copyButton.style, {
        position: "absolute",
        top: "0.4rem",
        right: "0.5rem",
        zIndex: "1",
        padding: "0.2rem 0.45rem",
        border: "1px solid rgba(0, 0, 0, 0.18)",
        borderRadius: "6px",
        backgroundColor: "rgba(0, 0, 0, 0.08)",
        color: "inherit",
        fontSize: "0.75rem",
      });
      copyButton.addEventListener("click", async () => {
        if (!await copyText(codeText)) {
          toast("Couldn’t copy code. Select the code instead.");
          return;
        }
        copyButton.textContent = "Copied";
        copyButton.title = "Copied";
        setTimeout(() => {
          copyButton.textContent = "Copy";
          copyButton.title = "Copy code";
        }, 1600);
      });
      pre.append(copyButton, code);
      node.append(pre);
      continue;
    }
    for (const span of block.split(INLINE_CODE)) {
      if (!span) continue;
      if (span.length > 2 && span[0] === "`" && span.endsWith("`")) {
        node.append(h("code", null, span.slice(1, -1)));
        continue;
      }
      for (const part of span.split(CITATION)) {
        if (!part) continue;
        if (/^\[Doc \d+\]$/.test(part)) node.append(h("span", "cite", part));
        else node.append(document.createTextNode(part));
      }
    }
  }
}

// Removes chat markers. Also hides a marker that is still arriving at the end of the text.
function cleanModelText(raw) {
  let text = String(raw ?? "");
  for (const marker of STOP_MARKERS) text = text.split(marker).join("");
  text = text.replace(/\[iVardoc\]|<\/?source>/g, "");
  return text.replace(/<\|[^|>\n]*$/, "");
}

// The position of the earliest stop marker, or -1.
function firstMarker(text) {
  let best = -1;
  for (const marker of STOP_MARKERS) {
    const at = text.indexOf(marker);
    if (at !== -1 && (best === -1 || at < best)) best = at;
  }
  return best;
}

// Fast and Powhehi never show reasoning. Any stray think block or tag is removed.
const removeThinkBlocks = (text) =>
  text.replace(/<think>[\s\S]*?(?:<\/think>|$)/g, "").replace(/<\/?think>/g, "");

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

// Shows an assistant reply. Reasoning sits in a drawer that is open while it streams and closes
// when the answer starts. The note is the grey line that explains a stop or a failure.
function renderAssistant(bubble, raw, note = "") {
  const isStreaming = bubble.closest(".msg-row")?.classList.contains("streaming") ?? false;
  bubble._raw = raw;
  bubble._note = note;
  const parts = splitThink(raw);

  let drawer = bubble.querySelector(":scope > details.think");
  if (parts.hasThink && !drawer) {
    drawer = h("details", "think");
    drawer.append(h("summary"), h("div", "think-body"));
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
    answer = h("div", "answer");
    bubble.append(answer);
  }
  renderMessageText(answer, parts.answer, true, isStreaming);

  let noteNode = bubble.querySelector(":scope > .note");
  if (note) {
    if (!noteNode) {
      noteNode = h("div", "note");
      bubble.append(noteNode);
    }
    noteNode.textContent = note;
  } else if (noteNode) {
    noteNode.remove();
  }
}

function updateAssistantStatus(bubble, text) {
  let node = bubble.querySelector(":scope > .thinking-status");
  if (!text) {
    node?.remove();
    return;
  }
  if (!node) {
    node = h("div", "thinking-status");
    bubble.prepend(node);
  }
  node.textContent = text;
}

function generationStatus(hasSources) {
  if (hasSources) return "Answering with web sources…";
  return "Generating response…";
}

// Copy takes only the answer, or the note when there is no answer.
function copyableText(bubble) {
  if (!bubble.classList.contains("assistant")) return bubble._raw ?? "";
  return splitThink(bubble._raw ?? "").answer || bubble._note || "";
}

// The text kept for a finished reply. An unfinished reasoning block is closed, and an empty one is dropped.
// Drops one stray word glued to the final punctuation ("done.yalty" -> "done."). Domains and file
// names such as "example.com" or "app.js" are kept, because their ending is on this list.
const GLUED_FRAGMENT = /([.!?"')])(?!(?:com|org|net|io|ai|dev|app|gov|edu|co|uk|de|jp|html?|js|ts|tsx|jsx|css|json|md|txt|pdf|png|jpe?g|gif|py|sh|zip|exe)\s*$)[A-Za-z]{1,8}\s*$/i;
const stripGluedFragment = (text) => text.replace(GLUED_FRAGMENT, "$1");

function finishRaw(raw, prefix) {
  if (raw === prefix) return "";
  let text = stripGluedFragment(cleanModelText(raw));
  if (splitThink(text).thinking) text += THINK_CLOSE;
  return text;
}

function copyButton(bubble) {
  const btn = h("button", "copy-btn");
  btn.type = "button";
  btn.setAttribute("aria-label", "Copy message");
  btn.title = "Copy message";
  btn.innerHTML = ICON.copy;

  let timer = 0;
  btn.addEventListener("click", async () => {
    const ok = await copyText(copyableText(bubble));
    if (!ok) {
      toast("Couldn’t copy. Select the text instead.");
      return;
    }
    btn.classList.add("copied");
    btn.title = "Copied";
    clearTimeout(timer);
    timer = setTimeout(() => {
      btn.classList.remove("copied");
      btn.title = "Copy message";
    }, 1600);
  });
  return btn;
}

function renderSources(bubble, sources = []) {
  const validSources = (Array.isArray(sources) ? sources : []).filter((source) => {
    try { return /^https?:$/.test(new URL(source.url).protocol); }
    catch { return false; }
  });
  if (!validSources.length) return;
  const list = h("div", "source-list");
  Object.assign(list.style, {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.35rem 0.65rem",
    marginTop: "0.55rem",
    fontSize: "0.78rem",
  });
  const label = h("span", null, "Sources:");
  label.style.color = "var(--muted)";
  list.append(label);
  for (const source of validSources) {
    const link = h("a", "source-link", source.title || new URL(source.url).hostname);
    if (source.provider) link.textContent = `${source.provider} · ${link.textContent}`;
    link.href = source.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    list.append(link);
  }
  bubble.append(list);
}

function renderWebSourceStatus(row, sources, enabled, hasOtherDocs) {
  if (!enabled) return;
  const status = h("div", "web-result-status");
  if (!sources.length) {
    status.textContent = hasOtherDocs
      ? "No live web results found — answering from provided material"
      : "No live web results found — answering from memory";
  } else {
    status.append(h("span", null, `Found ${sources.length} web source${sources.length === 1 ? "" : "s"}`));
    for (const source of sources) {
      const link = h("a", "web-source-link", `${source.provider}: ${source.title}`);
      link.href = source.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      status.append(link);
    }
  }
  row.append(status);
}

function createMessage(role, text = "", note = "", sources = [], showWebStatus = false, hasOtherDocs = false, image = "") {
  const row = h("div", `msg-row ${role}`);
  const bubble = h("div", `msg ${role}`);
  if (role === "assistant") {
    renderAssistant(bubble, text, note);
    renderSources(bubble, sources);
    renderWebSourceStatus(row, sources, showWebStatus, hasOtherDocs);
  } else {
    bubble._raw = text;
    bubble._note = "";
    bubble._image = image;
    if (image) {
      const photo = h("img", "scan-thumb");
      photo.src = image;
      photo.alt = "Photo sent with this message";
      bubble.append(photo);
    }
    bubble.append(document.createTextNode(text));
  }
  const actions = h("div", "msg-actions");
  actions.append(copyButton(bubble));
  row.append(bubble, actions);
  return { row, bubble };
}

function addMessage(role, text = "", note = "", sources = [], showWebStatus = false, hasOtherDocs = false, image = "") {
  const message = createMessage(role, text, note, sources, showWebStatus, hasOtherDocs, image);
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
  renderAssistant(bubble, raw, bubble._note ?? "");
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

// Shows Send or Stop, and keeps the share button in step with the conversation.
function syncComposer() {
  el.sendBtn.classList.toggle("is-busy", replyBusy || preparingReply);
  el.sendBtn.disabled = !replyBusy && (preparingReply || (!el.userInput.value.trim() && !attachedImage));
  el.sendBtn.setAttribute("aria-label", replyBusy ? "Stop generating" : preparingReply ? "Preparing reply" : "Send message");
  el.sendBtn.title = replyBusy ? "Stop generating" : preparingReply ? "Preparing reply" : "Send message";
  if (el.sendBtn.dataset.icon !== "send") {
    el.sendBtn.innerHTML = ICON.send;
    el.sendBtn.dataset.icon = "send";
  }
  el.composerBox.classList.toggle("is-busy", replyBusy || preparingReply);
  el.userInput.placeholder = viewing ? "Send a message to start a new chat" : "Ask Sol anything…";
  const hasMessages = viewing ? viewing.messages.length > 0 : el.chatLog.children.length > 0;
  el.shareBtn.disabled = !hasMessages;
}

function submit() {
  if (typeof el.chatForm.requestSubmit === "function") el.chatForm.requestSubmit();
  else el.chatForm.dispatchEvent(new Event("submit", { cancelable: true }));
}

/* ---------- Chat page: reference documents ---------- */

// The reference text in the trained format. Numbering the user wrote is kept exactly as typed.
function referenceBlock() {
  const docs = el.refsInput.value.trim();
  if (!docs) return "";
  return /\[Doc \d+\]/.test(docs) ? docs : `[Doc 1] ${docs}`;
}

function setWebSearchStatus(message) {
  if (!el.webSearchStatus) return;
  el.webSearchStatus.textContent = message;
  el.webSearchStatus.style.color = "var(--send)";
}

// Casual chat, greetings and creative requests never search the web.
const CASUAL_PROMPT = /^(hi|hello|hey|yo|thanks|thank you|thx|ok|okay|good (morning|night|evening)|who are you|what('s| is) your name|tell me a joke|write a (poem|haiku|story|song))\b/i;
const EXPLICIT_SEARCH = /\b(search|look up)\b/i;
const LIVE_OR_FACT_CUE = /\b(latest|news|price|weather|score|today|currently|release|update|2025|2026|2027|blox fruits|minecraft)\b/i;
const FACT_QUESTION = /^(what|who|where|when|why|how|best|top|list)\b/i;

// Decides each turn whether to search the web. A photo turn searches only when the person asks for it.
function shouldAutoSearch(promptText, hasPhoto = false) {
  const text = String(promptText ?? "").trim();
  if (!text) return false;
  if (EXPLICIT_SEARCH.test(text)) return true;
  if (hasPhoto || CASUAL_PROMPT.test(text)) return false;
  return LIVE_OR_FACT_CUE.test(text) || FACT_QUESTION.test(text);
}

async function fetchSearchData(url, timeoutMs = 3500, options = {}, format = "json") {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.ok) throw new Error(`Search returned ${response.status}`);
    return format === "text" ? await response.text() : await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

function validSearchUrl(value) {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function normalizeWebResults(results, provider, limit = 3) {
  const seen = new Set();
  return (Array.isArray(results) ? results : []).map((result) => {
    const url = validSearchUrl(result?.url);
    const title = String(result?.title ?? "").trim();
    const snippet = String(result?.snippet ?? "").replace(/\s+/g, " ").trim();
    return { title, snippet, url, provider: result?.provider || provider };
  }).filter((result) => {
    if (!result.title || !result.snippet || !result.url || seen.has(result.url)) return false;
    seen.add(result.url);
    return true;
  }).slice(0, limit);
}

const WIKIPEDIA_STOPWORDS = new Set([
  "what", "best", "most", "good", "from", "with", "that", "this", "when", "where",
  "which", "will", "does", "have", "about", "into", "your", "there", "their", "they",
]);

function meaningfulQueryWords(query) {
  return String(query).toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)
    ?.filter((word) => word.length >= 4 && !WIKIPEDIA_STOPWORDS.has(word)) ?? [];
}

// Every source is CORS-open (origin=* or a CORS JSON API), so the browser queries it directly.
// The sources run together, each gets a 3500ms budget, and a source that fails is skipped.

async function fetchWikipediaDocs(query) {
  const queryWords = meaningfulQueryWords(query);
  if (!queryWords.length) return [];
  const params = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: query,
    gsrlimit: "5",
    prop: "extracts",
    exintro: "1",
    explaintext: "1",
    exchars: "240",
    format: "json",
    origin: "*",
  });
  const data = await fetchSearchData(`https://en.wikipedia.org/w/api.php?${params}`, 3500);
  const pages = Object.values(data?.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  // Keep a page when its title matches a keyword, or its intro matches at least two keywords.
  const needed = Math.min(2, queryWords.length);
  const matches = pages.filter((page) => {
    const title = String(page.title ?? "").toLocaleLowerCase();
    const text = `${title} ${String(page.extract ?? "").toLocaleLowerCase()}`;
    const hits = queryWords.filter((word) => text.includes(word)).length;
    return queryWords.some((word) => title.includes(word)) || hits >= needed;
  });
  return normalizeWebResults(matches.map((page) => ({
    title: page.title,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(page.title).replace(/ /g, "_"))}`,
    snippet: page.extract,
    provider: "Wikipedia",
  })), "Wikipedia");
}

async function fetchDuckDuckGoDocs(query) {
  const params = new URLSearchParams({
    q: query,
    format: "json",
    no_html: "1",
    skip_disambig: "1",
  });
  const data = await fetchSearchData(`https://api.duckduckgo.com/?${params}`, 3500);
  const topics = (Array.isArray(data?.RelatedTopics) ? data.RelatedTopics : []).flatMap((topic) =>
    Array.isArray(topic?.Topics) ? topic.Topics : [topic],
  );
  const docs = [];
  if (data?.AbstractText && data?.AbstractURL) {
    docs.push({ title: data.Heading || data.AbstractURL, snippet: data.AbstractText, url: data.AbstractURL });
  }
  for (const topic of topics.slice(0, 2)) {
    if (!topic?.Text || !topic?.FirstURL) continue;
    docs.push({ title: String(topic.Text).split(" - ")[0], snippet: topic.Text, url: topic.FirstURL });
  }
  return normalizeWebResults(docs.map((doc) => ({ ...doc, provider: "DuckDuckGo" })), "DuckDuckGo");
}

// The full-web Cloudflare Worker is the primary source. Wikipedia and DuckDuckGo run alongside it,
// so a slow or failed worker still leaves results.
const WEB_SEARCH_WORKER = "https://green-mouse-b332.slowcuberr.workers.dev";

async function fetchWorkerDocs(query) {
  const data = await fetchSearchData(`${WEB_SEARCH_WORKER}?q=${encodeURIComponent(query)}`, 2500);
  const results = Array.isArray(data) ? data : Array.isArray(data?.results) ? data.results : [];
  return normalizeWebResults(results.map((result) => ({
    title: result?.title,
    url: result?.url,
    snippet: result?.snippet ?? result?.description ?? result?.content,
    provider: result?.provider,
  })), "Web", 4);
}

async function fetchWebDocs(query) {
  if (!navigator.onLine) return [];
  const sources = [
    ["Cloudflare worker", fetchWorkerDocs(query)],
    ["Wikipedia", fetchWikipediaDocs(query)],
    ["DuckDuckGo", fetchDuckDuckGoDocs(query)],
  ];
  const settled = await Promise.allSettled(sources.map(([, job]) => job));
  const docs = settled.flatMap((result, index) => {
    if (result.status === "fulfilled") return result.value;
    console.info(`[Sol] ${sources[index][0]} search unavailable.`, result.reason);
    return [];
  });
  return normalizeWebResults(docs, "Web", 4);
}

function combineReferenceBlocks(manual, sources, cameraScan = "") {
  const numbers = [...manual.matchAll(/\[Doc (\d+)\]/g)].map((match) => Number(match[1]));
  const nextNumber = numbers.length ? Math.max(...numbers) + 1 : 1;
  // Web results are plain background notes with no [Doc N] labels, so replies do not cite them.
  const webNotes = sources.length
    ? `Web context (use if helpful, and also use your own knowledge to answer directly without mentioning sources or apologizing):\n${sources.map((source) => {
      const snippet = source.snippet.replace(/\s+/g, " ").trim().slice(0, 220);
      return `- ${source.title}: ${snippet}`;
    }).join("\n")}`
    : "";
  const cameraDoc = cameraScan ? `[Doc ${nextNumber}] Camera Scan: ${cameraScan}` : "";
  return [manual, webNotes, cameraDoc].filter(Boolean).join("\n\n");
}

function syncRefs() {
  const count = el.refsInput.value.trim().length;
  el.refsCount.textContent = count ? `${count.toLocaleString()} characters` : "Off";
}

function initRefs() {
  el.refsInput.value = store.get(KEYS.refDocs) ?? "";
  syncRefs();
  el.refsInput.addEventListener("input", () => {
    const value = el.refsInput.value;
    if (value) store.set(KEYS.refDocs, value);
    else store.remove(KEYS.refDocs);
    syncRefs();
  });
  el.refsClear.addEventListener("click", () => {
    el.refsInput.value = "";
    store.remove(KEYS.refDocs);
    syncRefs();
    el.refsInput.focus();
  });
}

/* ---------- Chat page: prompts and reply size ---------- */

// Builds the current turn with complete turns from the active conversation.
function buildTurn(userText, mode, docs) {
  // Only manual references and camera scans carry [Doc N] labels; web notes use the general prompt.
  const hasDocs = /\[Doc \d+\]/.test(docs);
  const custom = window.SOLANCE_SETTINGS.systemPrompt;
  const customDocRules = mode === "deep"
    ? "When reference documents ([Doc 1], [Doc 2], etc.) are provided, cross-check all sources, resolve contradictions, cite every claim inline as [Doc N], and explicitly refuse any detail not supported by the text."
    : "When reference documents ([Doc 1], [Doc 2], etc.) are provided, ground your answer strictly in those documents, cite each claim inline as [Doc N], and clearly state when the documents do not contain the answer.";
  const cameraDocRules = docs.includes("Camera Scan:")
    ? "For a Camera Scan reference: if it lists a visual match, name the top match directly in one or two short sentences, using only that reference. If it says the image is unclear, ask for a clearer photo or one clue in one short sentence. Never write apologies such as \"I apologize, but as an AI assistant\"."
    : "";
  const customDirectAnswerRule = mode === "fast"
    ? "Answer directly and helpfully using your own knowledge; do not say \"as a text-based AI model\", and refuse only genuinely impossible or nonsensical premises. Never open with or include apologies about being an AI or a language model; answer directly."
    : mode === "powhehi"
      ? "Answer directly and helpfully using your own knowledge with warmth and light humor; do not say \"as a text-based AI model\", and refuse only genuinely impossible or nonsensical premises. Never open with or include apologies about being an AI or a language model; answer directly."
      : "";
  const basePrompt = custom
    ? `${custom}${hasDocs ? ` ${customDocRules}` : customDirectAnswerRule ? ` ${customDirectAnswerRule}` : ""}`
    : (hasDocs ? MODELS[mode].prompt : MODELS[mode].noDocsPrompt);
  const system = [basePrompt, cameraDocRules, hasDocs && mode === "powhehi" ? POWHEHI_SUFFIX : ""]
    .filter(Boolean).join(" ");
  const user = docs ? `Sources and material:\n${docs}\n\nQuestion: ${userText}` : userText;
  const history = [];
  let pendingTurn = [];
  if (!viewing) {
    for (const message of readTranscript()) {
      const text = message.role === "assistant"
        ? removeThinkBlocks(String(message.text ?? "")).trim()
        : String(message.text ?? "").trim();
      if (!text) continue;
      if (message.role === "user") {
        if (pendingTurn.length) history.push(pendingTurn);
        pendingTurn = [{ role: "user", content: text }];
      } else if (pendingTurn.length) {
        pendingTurn.push({ role: "assistant", content: text });
        history.push(pendingTurn);
        pendingTurn = [];
      }
    }
    if (pendingTurn.length) history.push(pendingTurn);
  }
  return { system, user, mode, history, sources: [] };
}

function turnMessages(turn) {
  return [
    { role: "system", content: turn.system },
    ...turn.history.flat(),
    { role: "user", content: turn.user },
  ];
}

// The raw ChatML text. Only the CPU engine uses it.
function toChatML(turn) {
  const messages = turnMessages(turn)
    .map(({ role, content }) => `<|im_start|>${role}\n${content}<|im_end|>`)
    .join("\n");
  return `${messages}\n<|im_start|>assistant\n${turn.mode === "deep" ? DEEP_PREFIX : ""}`;
}
const estimateTokens = (text) => Math.ceil(text.length / CHARS_PER_TOKEN);

const replyCeiling = (mode) => mode === "deep" ? 2048 : 1024;

// Drop the oldest complete turns before reducing the space available to the current reply.
function fitTurnToContext(turn, engine) {
  const fitted = { ...turn, history: [...turn.history] };
  const promptBudget = engine.nCtx - replyCeiling(turn.mode) - 16;
  while (fitted.history.length && estimateTokens(toChatML(fitted)) > promptBudget) {
    fitted.history.shift();
  }
  return fitted;
}

function replyLimit(prompt, engine) {
  const remaining = engine.nCtx - estimateTokens(prompt) - 16;
  return Math.min(replyCeiling(engine.mode), remaining);
}

/* ---------- Chat page: sending ---------- */

// Starts a turn: opens a new chat if a saved one is on screen, then shows the question.
function beginTurn(text, image = "") {
  if (viewing) startNewChat({ keepInput: true });
  live.model = currentMode;
  if (!live.title) {
    live.title = autoTitle(text);
    showTitle(live.title);
  }
  el.userInput.value = "";
  autoGrow();
  addMessage("user", text, "", [], false, false, image);
  syncComposer();
}

function finishTurn() {
  saveDraft();
  renderChats();
  syncComposer();
  updateScrollButton();
}

async function loadTesseractWorker() {
  if (!tesseractWorkerPromise) {
    tesseractWorkerPromise = import("https://cdn.jsdelivr.net/npm/tesseract.js@5/+esm")
      .then(({ createWorker }) => createWorker("eng", 1, {
        workerPath: "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/worker.min.js",
        corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@5/tesseract-core-simd-lstm.wasm.js",
        langPath: "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/",
      }))
      .catch((error) => {
        tesseractWorkerPromise = null;
        throw error;
      });
  }
  return tesseractWorkerPromise;
}

async function loadVisionModel() {
  if (!visionModelPromise) {
    visionModelPromise = Promise.all([
      import("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/+esm"),
      import("https://cdn.jsdelivr.net/npm/@tensorflow-models/mobilenet@2.1.1/+esm"),
    ]).then(async ([tf, mobilenet]) => {
      await tf.ready();
      return mobilenet.load({ version: 2, alpha: 0.5 });
    }).catch((error) => {
      visionModelPromise = null;
      throw error;
    });
  }
  return visionModelPromise;
}

const CLASSIFY_MAX_SIDE = 384;
const SCAN_MAX_SIDE = 640;
const THUMB_MAX_SIDE = 320;
const SCAN_TIMEOUT_MS = 8000;
const OCR_TIMEOUT_MS = 3500;

// Rejects if the work takes longer than ms, so a slow model never holds up a reply.
function withTimeout(promise, ms, label) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} took too long`)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

// Copies the image onto a canvas whose longest edge is at most maxSide.
function scaledCanvas(image, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// Encodes the canvas as a JPEG (quality 0.8) and decodes it again for the models.
async function jpegForScan(canvas) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
  if (!blob) return canvas;
  const url = URL.createObjectURL(blob);
  try {
    const decoded = new Image();
    decoded.src = url;
    await decoded.decode();
    return decoded;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Starts loading both scan models when the person taps 📷 Scan. Nothing loads at page start or in text chats.
function preloadScanModels() {
  loadTesseractWorker().catch(() => {});
  loadVisionModel().catch(() => {});
}

// Returns the visual match and text for the model, plus a small thumbnail for the chat bubble.
async function scanImage(file) {
  const imageUrl = URL.createObjectURL(file);
  try {
    const source = new Image();
    source.src = imageUrl;
    await source.decode();
    const thumb = scaledCanvas(source, THUMB_MAX_SIDE).toDataURL("image/jpeg", 0.75);
    // Classification gets a 384px copy for speed. OCR gets 640px so small text stays readable.
    const [classifyImage, ocrImage] = await Promise.all([
      jpegForScan(scaledCanvas(source, CLASSIFY_MAX_SIDE)),
      jpegForScan(scaledCanvas(source, SCAN_MAX_SIDE)),
    ]);

    // Both run together. OCR stops after 3500ms, so a photo without text never stalls the reply.
    const [visual, ocr] = await Promise.allSettled([
      withTimeout(loadVisionModel().then((model) => model.classify(classifyImage, 3)), SCAN_TIMEOUT_MS, "Visual match"),
      withTimeout(loadTesseractWorker().then((worker) => worker.recognize(ocrImage)), OCR_TIMEOUT_MS, "Text scan"),
    ]);
    if (visual.status === "rejected") console.info("[Sol] Visual match unavailable.", visual.reason);
    if (ocr.status === "rejected") console.info("[Sol] Text scan unavailable.", ocr.reason);
    const matches = visual.status === "fulfilled"
      ? visual.value
        .filter((item) => item.probability >= 0.15)
        .slice(0, 3)
        .map((item) => `${String(item.className).split(",")[0].trim()} (${Math.round(item.probability * 100)}%)`)
      : [];
    const recognizedText = ocr.status === "fulfilled"
      ? String(ocr.value?.data?.text ?? "").replace(/\s+/g, " ").trim().slice(0, 500)
      : "";
    if (!matches.length && !recognizedText) {
      return { summary: "Unclear image — no distinct object or text recognized.", thumb };
    }
    return { summary: `Visual match: ${matches.join(", ") || "no confident match"}. Detected text: ${recognizedText || "none"}.`, thumb };
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

function clearAttachedImage() {
  if (attachedImageUrl) URL.revokeObjectURL(attachedImageUrl);
  attachedImage = null;
  attachedImageUrl = "";
  el.imagePreviewImg.removeAttribute("src");
  el.imagePreview.hidden = true;
  el.imageInput.value = "";
  syncComposer();
}

function initCameraScan() {
  el.cameraBtn.addEventListener("click", () => {
    preloadScanModels();
    el.imageInput.click();
  });
  el.imageInput.addEventListener("change", () => {
    const file = el.imageInput.files?.[0];
    el.imageInput.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast("Choose an image to scan.");
      return;
    }
    if (attachedImageUrl) URL.revokeObjectURL(attachedImageUrl);
    attachedImage = file;
    attachedImageUrl = URL.createObjectURL(file);
    el.imagePreviewImg.src = attachedImageUrl;
    el.imagePreview.hidden = false;
    syncComposer();
  });
  el.imageRemove.addEventListener("click", clearAttachedImage);
}

async function onSubmit(event) {
  event.preventDefault();
  const image = attachedImage;
  const text = el.userInput.value.trim() || (image ? "What is in this image?" : "");
  if (!text || replyBusy || preparingReply) return;

  // Blocked words are answered with a grey note and never reach the model.
  if (containsBlocked(text)) {
    beginTurn(text);
    addMessage("assistant", "", BLOCKED_REPLY);
    finishTurn();
    scrollToLatest(false);
    return;
  }

  // Questions about Sol show the answer straight away.
  if (!image && SOL_QUESTION.test(text)) {
    beginTurn(text);
    addMessage("assistant", SOL_ANSWER);
    finishTurn();
    scrollToLatest(false);
    return;
  }

  // A reply that has just been stopped may still be clearing.
  preparingReply = true;
  syncComposer();
  titleInterrupt?.();
  if (engineBusy) await waitForEngine();

  const searchEnabled = shouldAutoSearch(text, Boolean(image));
  if (searchEnabled) setWebSearchStatus("Searching the web…");
  else if (image) setWebSearchStatus("Scanning photo…");
  const enginePromise = active && engineMode(active.mode) === engineMode(currentMode)
    ? Promise.resolve(active)
    : ensureModel(currentMode);
  let engine;
  let webSources;
  let scan = null;
  try {
    [engine, webSources, scan] = await Promise.all([
      enginePromise,
      searchEnabled ? fetchWebDocs(text) : Promise.resolve([]),
      image ? scanImage(image) : Promise.resolve(null),
    ]);
  } catch (error) {
    setWebSearchStatus("");
    preparingReply = false;
    syncComposer();
    toast(image ? `Camera scan failed: ${messageOf(error)}` : `Couldn’t prepare this reply: ${messageOf(error)}`);
    return;
  }
  const cameraScan = scan?.summary ?? "";
  const photoThumb = scan?.thumb ?? "";
  // A search that finds nothing falls back to general knowledge without a message.
  if (searchEnabled && webSources.length) {
    setWebSearchStatus(`Found ${webSources.length} web source${webSources.length === 1 ? "" : "s"}.`);
  } else if (searchEnabled) {
    setWebSearchStatus("");
  }
  if (!engine || engineMode(engine.mode) !== engineMode(currentMode)) {
    setWebSearchStatus("");
    preparingReply = false;
    syncComposer();
    return;
  }
  engine.mode = currentMode;

  const manualDocs = referenceBlock();
  const docs = combineReferenceBlocks(manualDocs, webSources, cameraScan);
  const turn = fitTurnToContext(
    buildTurn(text, currentMode, docs),
    engine,
  );
  turn.sources = webSources;
  turn.question = text;
  turn.searchEnabled = searchEnabled;
  turn.hasOtherDocs = Boolean(manualDocs || cameraScan);
  const prompt = toChatML(turn);
  const limit = replyLimit(prompt, engine);

  if (limit < MIN_REPLY_TOKENS) {
    setWebSearchStatus("");
    preparingReply = false;
    syncComposer();
    toast("This message and its sources leave too little room to reply. Shorten the message or sources.");
    return;
  }

  // A web-backed turn keeps a general-knowledge version, used once if the reply opens with a refusal.
  if (webSources.length) {
    const cleanTurn = fitTurnToContext(
      buildTurn(text, currentMode, combineReferenceBlocks(manualDocs, [], cameraScan)),
      engine,
    );
    cleanTurn.sources = [];
    cleanTurn.question = text;
    cleanTurn.searchEnabled = searchEnabled;
    cleanTurn.hasOtherDocs = Boolean(manualDocs || cameraScan);
    const cleanPrompt = toChatML(cleanTurn);
    const cleanLimit = replyLimit(cleanPrompt, engine);
    if (cleanLimit >= MIN_REPLY_TOKENS) {
      turn.retry = { prompt: cleanPrompt, limit: cleanLimit, turn: cleanTurn };
    }
  }

  if (image && attachedImage === image) clearAttachedImage();
  preparingReply = false;
  beginTurn(text, photoThumb);
  setWebSearchStatus("");
  await streamReply(prompt, limit, turn);
}


// Openings that mean the model refused. A web-backed reply that starts this way is re-run without web notes.
const REFUSAL_OPENING = /^(I apologi[sz]e|As an AI assistant)/i;

// Streams one reply. It ends at the model's end marker,
// when Stop is pressed, or when a watchdog fires.
async function streamReply(prompt, limit, turn) {
  const engine = active;
  const mode = engine.mode;
  const prefix = engine.kind === "cpu" && mode === "deep"
    ? DEEP_PREFIX
    : "";

  const temp = Number(window.SOLANCE_SETTINGS.temp);
  const { row, bubble } = addMessage("assistant", "", "", turn.sources, turn.searchEnabled, turn.hasOtherDocs);
  const started = performance.now();
  let firstAt = 0;
  let hasVisibleText = false;
  updateAssistantStatus(bubble, generationStatus(turn.sources?.length > 0));

  row.classList.add("streaming");
  replyBusy = true;
  syncComposer();
  scrollToLatest(false);

  let latest = prefix;
  let stopReason = null;
  let failure = null;
  let closed = false;
  let job = null;
  let tokens = 0;

  let lastAt = started;

  let releaseStop;
  const stopped = new Promise((resolve) => {
    releaseStop = resolve;
  });

  const halt = (reason) => {
    if (stopReason || closed) return;

    stopReason = reason;
    job?.stop();
    releaseStop();
  };

  activeHalt = halt;

  const onText = (generated) => {
    if (closed || stopReason) return;

    const now = performance.now();

    if (!firstAt) firstAt = now;

    lastAt = now;
    tokens += 1;

    const full = prefix + generated;
    const cut = firstMarker(full);
    const kept = cut === -1 ? full : full.slice(0, cut);

    latest = stripGluedFragment(mode !== "deep"
      ? removeThinkBlocks(kept)
      : kept);
    if (latest.trim()) {
      hasVisibleText = true;
      updateAssistantStatus(bubble, "");
    }

    if (turn.retry && REFUSAL_OPENING.test(latest.trimStart())) {
      halt("refusal");
      return;
    }

    queueRender(bubble, latest);

    if (cut !== -1) halt("marker");
  };

  const watchdog = setInterval(() => {
    const now = performance.now();

    if (!firstAt && now - started > TIMEOUTS.firstToken) {
      halt("stalled");
    } else if (firstAt && now - lastAt > TIMEOUTS.stall) {
      halt("stalled");
    }
  }, 1000);

  try {
    job = startJob(engine, prompt, limit, temp, onText, turn);

    trackEngine(job.done);

    if (stopReason) job.stop();

    await Promise.race([
      job.done.then(noop, (err) => {
        if (!stopReason) failure = err;
      }),
      stopped,
    ]);
  } catch (err) {
    if (!stopReason) failure = err;
  } finally {
    closed = true;

    clearInterval(watchdog);
    updateAssistantStatus(bubble, "");
    cancelQueuedRender();

    activeHalt = null;
    row.classList.remove("streaming");

    const seconds = (performance.now() - started) / 1000;
    const decode = firstAt
      ? (performance.now() - firstAt) / 1000
      : 0;

    const rate = decode > 0
      ? (tokens / decode).toFixed(1)
      : "0";

    const wait = firstAt
      ? ((firstAt - started) / 1000).toFixed(1)
      : "none";

    console.info(
      `[Sol] ${MODELS[mode].name}: ${tokens} tokens in ${seconds.toFixed(1)} s, ${rate} tokens/s, first word after ${wait} s. Stop: ${stopReason ?? "finished"}.`
    );

    if (stopReason === "refusal" && turn.retry) {
      row.remove();
    } else {
      const raw = finishRaw(latest, prefix);
      const parts = splitThink(raw);

      renderAssistant(
        bubble,
        raw,
        replyNote(stopReason, failure, parts)
      );

      if (parts.answer) {
        recordModelUse(currentMode);
        if (turn.question) maybeNameChat(turn.question, parts.answer);
      }
      replyBusy = false;
      finishTurn();
    }
  }

  // The refused reply is removed above; the turn runs once more without web notes.
  if (stopReason === "refusal" && turn.retry) {
    return streamReply(turn.retry.prompt, turn.retry.limit, turn.retry.turn);
  }
}


// The grey note at the end of a reply.
function replyNote(stopReason, failure, parts) {
  if (stopReason === "user") {
    return "This response has been stopped.";
  }

  if (stopReason === "stalled") {
    return "Sol stopped responding. Try again in a moment.";
  }

  if (failure) {
    return `Sol couldn’t finish that reply. ${messageOf(failure)}`;
  }

  if (parts.answer) return "";

  if (parts.hasThink) {
    return "The reasoning ran out before an answer was written. Try a shorter prompt.";
  }

  return "No reply was produced. Try rephrasing.";
}


// Where a runaway reply goes wrong, or -1. Catches a phrase repeated in a loop, and non-Latin script
// straight after a sentence end when the question was in English. Only the recent text is checked.
const NON_LATIN_AFTER_STOP = /[.!?]\s*[\u0400-\u04FF\u0600-\u06FF\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/;
function leakCut(text, askedInLatin) {
  const start = Math.max(0, text.length - 600);
  const tail = text.slice(start);
  const repeat = /(.{10,}?)\1{2,}/s.exec(tail);
  if (repeat) return start + repeat.index + repeat[1].length;
  if (askedInLatin) {
    const leak = NON_LATIN_AFTER_STOP.exec(tail);
    if (leak) return start + leak.index + 1;
  }
  return -1;
}

// Starts generation on whichever engine is loaded.
// Both return a promise and a stop function.
function startJob(engine, prompt, limit, temp, onText, turn) {
  if (engine.kind === "webgpu") {
    const llm = engine.handle;
    let stopped = false;

    const done = (async () => {
      const messages = turnMessages(turn);
      const stream = await llm.chat.completions.create({
        messages,
        stream: true,
        max_tokens: engine.mode === "deep" ? Math.min(limit, 1500) : Math.min(limit, 900),
        temperature: temp,
        top_p: 0.9,
        frequency_penalty: 0.35,
        repetition_penalty: 1.1,
        stop_token_ids: [151645, 151643],
        stop: ["<|im_end|>", "<|endoftext|>", "<|im_start|>"],
      });

      let text = "";
      let lastEmitted = "";
      let emptyChunks = 0;
      const askedInLatin = !/[^\x00-\x7F]/.test(String(messages.at(-1)?.content ?? ""));

      for await (const chunk of stream) {
        if (stopped) break;

        const choice = chunk.choices?.[0];
        const content = choice?.delta?.content;
        if (typeof content !== "string" || !content) {
          if (choice?.finish_reason) break;
          emptyChunks += 1;
          if (emptyChunks >= 3) break;
          continue;
        }
        emptyChunks = 0;
        text += content;
        const stopAt = firstMarker(text);
        if (stopAt !== -1) {
          text = text.slice(0, stopAt);
          if (text !== lastEmitted) onText(text);
          break;
        }
        // Hard breaker: stop the moment a loop or a script leak starts, instead of generating on.
        const leak = leakCut(text, askedInLatin);
        if (leak !== -1) {
          text = text.slice(0, leak);
          onText(text);
          llm.interruptGenerate?.();
          break;
        }
        const boundary = Math.max(text.lastIndexOf(". "), text.lastIndexOf("! "), text.lastIndexOf("? "));
        if (boundary !== -1) {
          const tail = text.slice(boundary + 2).trim();
          if (tail.length > 25 && !/\s/.test(tail) && (/[^\x20-\x7E]/.test(tail) || /(.{2,8})\1{3,}/i.test(tail))) {
            text = text.slice(0, boundary + 1);
            onText(text);
            break;
          }
        }
        onText(text);
        lastEmitted = text;
        if (choice?.finish_reason) break;
      }
    })();

    return {
      done,
      stop: () => {
        stopped = true;
        llm.interruptGenerate?.();
      },
    };
  }

  // CPU fallback.
  const controller = new AbortController();

  const done = engine.handle.createCompletion(prompt, {
    nPredict: limit,
    sampling: {
      temp: engine.mode === "powhehi" ? 0.65 : 0.3,
      top_p: 0.9,
      penalty_repeat: 1.12,
    },
    stopTokens: [151645, 151643],
    abortSignal: controller.signal,
    onNewToken: (token, _piece, currentText, { abortSignal }) => {
      if (
        token === 151645 ||
        token === 151643 ||
        currentText.includes("<|im_end|>") ||
        currentText.includes("<|im_start|>") ||
        currentText.includes("<|endoftext|>")
      ) {
        abortSignal();
        return;
      }
      onText(currentText);
    },
  });

  return {
    done,
    stop: () => controller.abort(),
  };
}


/* ---------- Chat page: the model and creativity menu ---------- */

function renderPicker() {
  if (!el.pickerLabel) return;
  const level = nearestOption(CREATIVITY, window.SOLANCE_SETTINGS.temp);
  const name = document.createElement("span");
  name.className = `model-name model-name-${currentMode}`;
  name.textContent = MODELS[currentMode].name;
  const parts = [name, ` · ${level.label}`];
  if (store.get(cachedOnDeviceKey(currentMode)) === "1") {
    const saved = document.createElement("span");
    saved.className = "hint";
    saved.textContent = " · Saved on device";
    parts.push(saved);
  }
  el.pickerLabel.replaceChildren(...parts);
  el.pickerMenu.querySelectorAll(".menu-item").forEach((item) => {
    const { group, value } = item.dataset;
    let on = false;
    if (group === "model") on = value === currentMode;
    else on = Number(value) === level.value;
    item.setAttribute("aria-checked", String(on));
  });
}

function buildPickerMenu() {
  const groups = [
    {
      head: "Model",
      items: MODE_ORDER.map((m) => ({
        group: "model",
        value: m,
        label: MODELS[m].name,
        desc: MODELS[m].summary,
      })),
    },
    { head: "Creativity", items: CREATIVITY.map((c) => ({ group: "temp", value: String(c.value), label: c.label, desc: c.desc })) },
  ];
  const nodes = [];
  for (const group of groups) {
    nodes.push(h("div", "menu-head", group.head));
    for (const item of group.items) nodes.push(menuItem(item));
  }
  el.pickerMenu.replaceChildren(...nodes);
}

function menuItem({ group, value, label, desc }) {
  const btn = h("button", "menu-item");
  btn.type = "button";
  btn.setAttribute("role", "menuitemradio");
  btn.dataset.group = group;
  btn.dataset.value = value;

  const text = h("span", "mi-text");
  text.append(h("span", "mi-title", label), h("span", "mi-desc", desc));
  const check = h("span", "mi-check");
  check.innerHTML = ICON.tick;
  btn.append(text, check);

  btn.addEventListener("click", () => {
    closeMenus();
    if (group === "model") switchModel(value);
    else setTemp(Number(value));
  });
  return btn;
}

function closeMenus() {
  el.pickerMenu.hidden = true;
  el.pickerBtn.setAttribute("aria-expanded", "false");
}

function togglePicker() {
  const opening = el.pickerMenu.hidden;
  closeMenus();
  if (opening) {
    el.pickerMenu.hidden = false;
    el.pickerBtn.setAttribute("aria-expanded", "true");
  }
}

function setTemp(value) {
  commit({ temp: round1(clamp(Number(value), 0, 1)) });
  renderPicker();
}

// Changing model stops the loaded engine, then loads the chosen model in the background.
async function switchModel(mode) {
  if (mode === currentMode) return;
  if (replyBusy) return toast("Wait for the reply to finish");
  currentMode = mode;
  store.set(KEYS.mode, mode);
  renderPicker();
  renderHero();
  if (active && engineMode(active.mode) === engineMode(mode)) {
    active.mode = mode;
    return;
  }
  await waitForEngine();
  await releaseActive();
  if (!isMobileOrTablet && !webgpuFailed) ensureModel(mode);
}

/* ---------- Chat page: voice dictation ---------- */

let recognizer = null;
let listening = false;

function setMic(on) {
  listening = on;
  el.micBtn.classList.toggle("is-listening", on);
  el.micBtn.setAttribute("aria-pressed", String(on));
}

// The microphone button stays hidden on browsers without speech recognition.
function initDictation() {
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Speech) return;
  el.micBtn.hidden = false;
  recognizer = new Speech();
  recognizer.continuous = true;
  recognizer.interimResults = true;
  recognizer.lang = navigator.language || "en-US";

  let base = "";
  recognizer.onstart = () => {
    base = el.userInput.value ? `${el.userInput.value.trimEnd()} ` : "";
    setMic(true);
  };
  recognizer.onresult = (event) => {
    let spoken = "";
    for (let i = 0; i < event.results.length; i += 1) spoken += event.results[i][0].transcript;
    el.userInput.value = `${base}${spoken}`;
    autoGrow();
    syncComposer();
  };
  recognizer.onerror = (event) => {
    setMic(false);
    if (event.error === "not-allowed") toast("Allow microphone access to dictate.");
  };
  recognizer.onend = () => setMic(false);

  el.micBtn.addEventListener("click", () => {
    if (listening) {
      recognizer.stop();
      return;
    }
    try { recognizer.start(); } catch { /* already starting */ }
  });
}

/* ---------- Chat page: share ---------- */

async function shareChat() {
  const messages = viewing ? viewing.messages : readTranscript();
  if (!messages.length) return toast("Nothing to share yet");

  const you = displayName() || "You";
  const text = messages
    .map((m) => {
      const body = m.role === "user" ? m.text : (splitThink(m.text).answer || m.note || "");
      return `${m.role === "user" ? you : "Sol"}: ${body}`;
    })
    .join("\n\n");
  const title = el.chatTitle.value.trim() || "Sol conversation";

  if (navigator.share) {
    try {
      await navigator.share({ title, text });
      return;
    } catch (err) {
      if (err?.name === "AbortError") return;
    }
  }
  const ok = await copyText(text);
  toast(ok ? "Conversation copied" : "Couldn’t share. Select the text instead.");
}

/* ---------- Engines: WebGPU first, the 4-shard CPU build as the fallback ---------- */

// The browser's WebGPU is checked once. A missing adapter means the CPU build is used.
function webgpuAvailable() {
  if (!gpuCheck) {
    gpuCheck = (async () => {
      if (!("gpu" in navigator)) return false;
      try { return Boolean(await navigator.gpu.requestAdapter()); } catch { return false; }
    })();
  }
  return gpuCheck;
}

class EngineError extends Error {
  constructor(stage, message, cause) {
    super(message, cause ? { cause } : undefined);
    this.name = "EngineError";
    this.stage = stage;
  }
}

// True when the failure came from the device running out of memory.
function isMemoryFailure(err) {
  const root = err?.cause ?? err;
  if (root instanceof RangeError) return true;
  return MEMORY_ERROR.test(String(root?.message ?? root ?? ""));
}

// The message shown to the user for a failed load.
function loadErrorText(err) {
  if (!navigator.onLine) return OFFLINE_MESSAGE;
  const hint = isMemoryFailure(err) ? MEMORY_HINT : (ENGINE_HINTS[err?.stage] ?? "");
  return `${messageOf(err)} ${hint}`.trim();
}

async function createWebGPU(mode, onProgress) {
  const mobileModel = isMobileOrTablet ? MOBILE_WEBGPU[engineMode(mode)] : null;
  const desktopModel = MODELS[engineMode(mode)].webgpu;
  const id = mobileModel?.model_id ?? desktopModel.id;
  const webllm = await import(WEBLLM_URL);
  const cacheHit = await hasCachedWebGPUModel(id, desktopModel.repo);
  try { sessionStorage.setItem(WEBGPU_BOOTING_KEY, "1"); } catch { /* storage unavailable */ }
  let llm;
  try {
    let previousPct = 0;
    let previousAt = performance.now();
    const options = {
      // Qwen2.5 ends a reply with <|im_end|> (151645); stop on it as soon as it appears.
      chatOpts: {
        stop_token_ids: [151645, 151643],
        stop_str: ["<|im_end|>", "<|endoftext|>", "<|im_start|>"],
      },
      initProgressCallback: (report) => {
        const pct = Math.round((report.progress ?? 0) * 100);
        const now = performance.now();
        const reportText = String(report.text ?? "");
        const cacheProgress = /loading model from cache/i.test(reportText)
          || (cacheHit && pct - previousPct >= 10 && now - previousAt < 500);
        previousPct = pct;
        previousAt = now;
        onProgress({ pct, text: cacheProgress ? "Loading from device cache..." : "" });
      },
    };
    if (mobileModel) {
      options.appConfig = {
        useIndexedDBCache: true,
        model_list: [{
          model: mobileModel.model,
          model_id: mobileModel.model_id,
          model_lib: mobileModel.model_lib,
          overrides: { context_window_size: mobileModel.context_window_size },
        }],
      };
    } else {
      options.appConfig = {
        useIndexedDBCache: true,
        model_list: [{
          model: `https://huggingface.co/${desktopModel.repo}`,
          model_id: id,
          model_lib: hfFile(desktopModel.repo, WEBGPU_LIB),
          overrides: { context_window_size: N_CTX.webgpu },
        }],
      };
    }
    llm = await webllm.CreateMLCEngine(id, options);
  } finally {
    try { sessionStorage.removeItem(WEBGPU_BOOTING_KEY); } catch { /* storage unavailable */ }
  }
  return {
    kind: "webgpu",
    handle: llm,
    nCtx: mobileModel ? N_CTX_MOBILE : N_CTX.webgpu,
    lowRam: false,
    release: () => llm.unload(),
  };
}

async function hasCachedWebGPUModel(id, repo) {
  if (typeof caches === "undefined") return false;
  try {
    const identifiers = [id.toLowerCase(), repo.toLowerCase(), repo.toLowerCase().replace("/", "%2f")];
    for (const cacheName of await caches.keys()) {
      const cache = await caches.open(cacheName);
      for (const request of await cache.keys()) {
        const url = request.url.toLowerCase();
        if (identifiers.some((identifier) => url.includes(identifier))) return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

async function importWllama() {
  if (!wllamaModule) {
    try {
      wllamaModule = await import(WLLAMA_MODULE_URL);
    } catch (err) {
      throw new EngineError("import", "The engine script didn’t load.", err);
    }
  }
  if (typeof wllamaModule.Wllama !== "function") {
    throw new EngineError("import", "The engine script loaded but doesn’t export Wllama. Check WLLAMA_VERSION in ui.js.");
  }
  return wllamaModule.Wllama;
}

const cpuThreads = () => (window.crossOriginIsolated === true ? Math.min(4, navigator.hardwareConcurrency || 4) : 1);

// Returns a description of the problem, or null when the link looks right.
function checkModelUrl(url, label) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return `${label} isn’t a valid web address.`;
  }
  if (parsed.protocol !== "https:") return `${label} must start with https://.`;
  if (parsed.pathname.includes("/blob/")) return `${label} uses /blob/, the web page. It should use /resolve/ to point at the file.`;
  if (!parsed.pathname.includes("/resolve/")) return `${label} should point at a file with /resolve/main/.`;
  if (!/\.gguf$/i.test(parsed.pathname)) return `${label} must end in a .gguf file name.`;
  return null;
}

// Confirms each file exists before loading. Only a clear "not found" or "forbidden" stops here.
async function probeFiles(urls) {
  await Promise.all(urls.map(async (url) => {
    let res;
    try {
      res = await fetch(url, { method: "HEAD" });
    } catch {
      if (!navigator.onLine) throw new EngineError("check", OFFLINE_MESSAGE);
      return;
    }
    if ([401, 403, 404].includes(res.status)) {
      throw new EngineError(
        "check",
        `A model file returned ${res.status}. Check its name in the Hugging Face repository, and make sure the repository is public.`,
      );
    }
  }));
}

// exit() only runs on an engine that started. Errors are logged, never thrown.
async function safeExit(engine) {
  try {
    await engine?.exit?.();
  } catch (err) {
    console.warn("[Sol] exit() failed. Ignored.", err);
  }
}

// Removes cached copies of the named model files, so a failed attempt leaves no large partial files.
async function clearPartialFiles(urls) {
  const names = urls
    .map((url) => decodeURIComponent(new URL(url).pathname.split("/").pop() || ""))
    .filter(Boolean);
  if (!names.length) return;

  try {
    if (typeof caches !== "undefined") {
      for (const key of await caches.keys()) {
        const cache = await caches.open(key);
        for (const request of await cache.keys()) {
          if (names.some((name) => request.url.includes(name))) await cache.delete(request);
        }
      }
    }
  } catch (err) {
    console.warn("[Sol] Couldn’t clear the cached copy.", err);
  }

  try {
    const root = await navigator.storage?.getDirectory?.();
    if (root) {
      const stale = [];
      for await (const entry of root.values()) {
        if (names.some((name) => entry.name.includes(name))) stale.push(entry.name);
      }
      for (const name of stale) await root.removeEntry(name, { recursive: true });
    }
  } catch (err) {
    console.warn("[Sol] Couldn’t clear the private file copy.", err);
  }
}

// One CPU load attempt. It retries on one thread if the multi-thread build fails.
async function cpuAttempt(attempt, threads, onProgress) {
  const Wllama = await importWllama();
  const engine = new Wllama(WASM_PATHS);
  try {
    await engine.loadModelFromUrl(attempt.source, {
      n_ctx: attempt.nCtx,
      n_threads: threads,
      useCache: false,
      ...MEMORY_OPTIONS,
      progressCallback: ({ loaded, total }) => {
        onProgress({ pct: total ? Math.round((loaded / total) * 100) : 0 });
      },
    });
    return engine;
  } catch (err) {
    await safeExit(engine);
    if (threads > 1 && THREAD_ERROR.test(messageOf(err))) {
      console.warn("[Sol] Multi-thread load failed. Retrying on one thread.", err);
      return cpuAttempt(attempt, 1, onProgress);
    }
    throw new EngineError("load", messageOf(err), err);
  }
}

async function loadCpu(mode, onProgress) {
  const model = engineMode(mode);
  const cpu = MODELS[model].cpu;
  const useMobileFastCpu = isMobileOrTablet && model === "fast";
  const urls = useMobileFastCpu
    ? [hfFile(LOW_RAM.repo, LOW_RAM.file)]
    : [hfFile(cpu.repo, cpu.desktop)];
  const lowUrl = hfFile(LOW_RAM.repo, LOW_RAM.file);

  const primary = {
    label: useMobileFastCpu ? LOW_RAM.name : MODELS[mode].name,
    urls,
    source: urls[0],
    nCtx: useMobileFastCpu ? N_CTX.lowRam : isMobileOrTablet ? N_CTX_MOBILE : N_CTX.desktop,
    lowRam: false,
  };
  const fallback = { label: LOW_RAM.name, urls: [lowUrl], source: lowUrl, nCtx: N_CTX.lowRam, lowRam: true };
  const plan = useMobileFastCpu
    ? [primary]
    : store.get(modelLowRamKey(mode)) === "1"
      ? [fallback]
      : [primary, fallback];

  let lastError = null;
  for (const attempt of plan) {
    for (const url of attempt.urls) {
      const problem = checkModelUrl(url, attempt.label);
      if (problem) throw new EngineError("check", problem);
    }
    await probeFiles(attempt.urls);

    try {
      const handle = await cpuAttempt(attempt, cpuThreads(), onProgress);
      if (attempt.lowRam) store.set(modelLowRamKey(mode), "1");
      return {
        kind: "cpu",
        handle,
        nCtx: attempt.nCtx,
        lowRam: attempt.lowRam,
        release: () => safeExit(handle),
      };
    } catch (err) {
      if (!isMemoryFailure(err)) throw err;
      lastError = err;
      await clearPartialFiles(attempt.urls);
      console.warn(`[Sol] ${attempt.label} ran out of memory. Trying the next option.`, err);
    }
  }
  throw lastError ?? new EngineError("load", "No model could be loaded.");
}

// Creates an engine for a mode and marks it as downloaded. The engine is not kept by this function.
async function createEngine(mode, onProgress) {
  const mobileWebGPU = isMobileOrTablet && Boolean(MOBILE_WEBGPU[engineMode(mode)]);
  if (!webgpuFailed && (mobileWebGPU || !isMobileOrTablet) && await webgpuAvailable()) {
    try {
      const engine = await createWebGPU(mode, onProgress);
      store.set(modelReadyKey(mode), "1");
      store.set(cachedOnDeviceKey(mode), "1");
      return engine;
    } catch (err) {
      webgpuFailed = true;
      try { sessionStorage.setItem(WEBGPU_CRASHED_KEY, "1"); } catch { /* storage unavailable */ }
      console.warn("[Sol] WebGPU could not start. Using the CPU model instead.", err);
    }
  }
  const engine = await loadCpu(mode, onProgress);
  store.set(modelReadyKey(mode), "1");
  return engine;
}

// Makes a mode the loaded model. The previous model is released first, to save memory.
async function activate(mode, onProgress) {
  if (active && engineMode(active.mode) === engineMode(mode)) {
    active.mode = mode;
    return active;
  }
  await waitForEngine();
  await releaseActive();
  const engine = await createEngine(mode, onProgress);
  if (engineMode(currentMode) !== engineMode(mode)) {
    // The user chose another model while this one was loading.
    try { await engine.release(); } catch { /* ignore */ }
    return null;
  }
  active = { mode: currentMode, ...engine };
  return active;
}

async function releaseActive() {
  const old = active;
  active = null;
  if (!old) return;
  try {
    await old.release();
  } catch (err) {
    console.warn("[Sol] Releasing the model failed. Ignored.", err);
  }
}

// Tracks an engine's generation until it truly stops, so a new reply never starts too early.
function trackEngine(done) {
  engineBusy = true;
  idleWait = Promise.resolve(done).then(noop, noop).then(() => {
    engineBusy = false;
  });
}

// Waits for a stopped engine to finish. If it does not stop within the grace time, it is reset.
async function waitForEngine() {
  if (!engineBusy) return;
  const stuck = await Promise.race([
    idleWait.then(() => false),
    delay(TIMEOUTS.stopGrace).then(() => true),
  ]);
  if (stuck) {
    console.warn("[Sol] The engine did not stop in time, so it is being reset.");
    engineBusy = false;
    await releaseActive();
  }
}

/* ---------- Background loading ---------- */

// Loads a mode's model, or joins a load that is already running for it. Never throws.
function ensureModel(mode) {
  if (active && engineMode(active.mode) === engineMode(mode)) {
    active.mode = mode;
    return Promise.resolve(active);
  }
  if (loading && engineMode(loading.mode) === engineMode(mode)) return loading.promise;

  const job = { mode, promise: null };
  job.promise = loadInBackground(mode).finally(() => {
    if (loading === job) loading = null;
  });
  loading = job;
  return job.promise;
}

async function loadInBackground(mode) {
  const name = MODELS[mode].name;
  setStatus("loading", `Loading ${name}…`, 0);
  if (!navigator.onLine && store.get(modelReadyKey(mode)) !== "1") {
    return failLoad(mode, OFFLINE_MESSAGE);
  }

  let pct = 0;
  let loadingFromCache = false;
  let lastProgress = performance.now();
  const watch = setInterval(() => {
    if (performance.now() - lastProgress > TIMEOUTS.downloadStall) {
      setStatus("loading", `${name} is still loading. Check the connection if this continues.`, pct);
    }
  }, 5000);

  try {
    const engine = await activate(mode, ({ pct: p, text }) => {
      pct = p;
      loadingFromCache ||= text === "Loading from device cache...";
      lastProgress = performance.now();
      setStatus("loading", loadingFromCache ? "Loading from device cache..." : `Loading ${name}… ${p}%`, p);
    });
    if (!engine) return null;

    setStatus("ready", engine.lowRam ? `${name} is ready on ${LOW_RAM.name}, the lighter model.` : `${name} is ready.`, 100);
    if (!isMobileOrTablet) prefetchOther();
    return engine;
  } catch (err) {
    return failLoad(mode, loadErrorText(err), err);
  } finally {
    clearInterval(watch);
  }
}

function failLoad(mode, text, err) {
  console.error(`[Sol] ${MODELS[mode].name} did not load: ${text}`, err ?? "");
  setStatus("error", text, 0);
  if (mode === currentMode) {
    showError(`${MODELS[mode].name} couldn’t load`, text, () => ensureModel(mode));
  }
  return null;
}

// On desktop, the other model is downloaded in the background once the current one is ready.
// On phones and tablets it waits until it is chosen, to keep memory free.
function prefetchOther() {
  const other = DOWNLOAD_MODES.find((m) => engineMode(m) !== engineMode(currentMode));
  if (!other || prefetching || store.get(modelReadyKey(other)) === "1") return;
  prefetching = true;
  createEngine(other, noop)
    .then((engine) => engine.release())
    .catch((err) => console.warn(`[Sol] Background download of ${MODELS[other].name} did not finish.`, err))
    .finally(() => {
      prefetching = false;
    });
}

/* ---------- Startup download and chat names ---------- */

// Desktop only: 1.5 seconds after the page opens, a hidden timer downloads the model for this chat.
// Phones and tablets never download on open.
const STARTUP_DOWNLOAD_MS = 1500;
function scheduleStartupDownload() {
  if (isMobileOrTablet || WEBGPU_CRASHED) return;
  setTimeout(() => {
    if (!active && !loading) ensureModel(startupModel());
  }, STARTUP_DOWNLOAD_MS);
}

// The chat on screen, else the latest chat, else the most used model, else the fast model for a new user.
function startupModel() {
  const onScreen = viewing ?? (live.messages?.length ? live : null);
  if (onScreen) return MODELS[onScreen.model] ? onScreen.model : currentMode;
  const latest = readChats().find((chat) => MODELS[chat.model]);
  if (latest) return latest.model;
  const usage = store.getJSON(KEYS.modelUsage, {});
  const most = Object.entries(usage)
    .filter(([mode]) => MODELS[mode])
    .sort((a, b) => b[1] - a[1])[0];
  return most ? most[0] : "fast";
}

function recordModelUse(mode) {
  const usage = store.getJSON(KEYS.modelUsage, {});
  usage[mode] = (usage[mode] ?? 0) + 1;
  store.setJSON(KEYS.modelUsage, usage);
}

const TITLE_PROMPT = "Name this conversation with a short, specific title of two to five words that says what it is about. Use plain words. No quotation marks, no trailing punctuation, and no generic words such as Chat, Question or Help. Reply with the title only.";

// Cleans the model's reply into a short title, or returns "" when it is unusable.
function cleanTitle(raw) {
  const line = String(raw ?? "").split("\n")[0]
    .replace(/^\s*title:\s*/i, "")
    .replace(/^["'\u201C\u201D\u2018\u2019*#\s-]+|["'\u201C\u201D\u2018\u2019*.!?:;\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!line || line.split(" ").length > 8) return "";
  return line.slice(0, 60);
}

// After the first reply, the loaded model names the chat in the background. A send that needs
// the engine interrupts it, so a reply is never held up.
function maybeNameChat(question, answer) {
  const engine = active;
  if (viewing || live.titleEdited || !engine || engine.kind !== "webgpu") return;
  if (el.chatLog.querySelectorAll(".msg-row.user").length !== 1) return;
  const chat = live;
  const llm = engine.handle;
  const state = { interrupted: false };
  const job = llm.chat.completions.create({
    messages: [
      { role: "system", content: TITLE_PROMPT },
      { role: "user", content: `Question: ${question.slice(0, 400)}\nAnswer: ${answer.slice(0, 400)}` },
    ],
    max_tokens: 16,
    temperature: 0.2,
    stream: false,
  }).then((result) => result.choices?.[0]?.message?.content ?? "").catch(() => "");
  titleInterrupt = () => {
    state.interrupted = true;
    llm.interruptGenerate?.();
  };
  trackEngine(job.then((raw) => {
    titleInterrupt = null;
    const title = cleanTitle(raw);
    if (state.interrupted || !title || live !== chat || chat.titleEdited) return;
    chat.title = title;
    showTitle(title);
    document.title = `${title} · Sol`;
    renderChats();
    saveDraft();
  }));
}

/* ---------- Setup page: name, then both downloads ---------- */

const modelRow = (mode) => document.querySelector(`.model-row[data-mode="${mode}"]`);

function setRow(row, state, text, pct) {
  if (!row) return;
  row.dataset.state = state;
  row.querySelector(".mr-status").textContent = text;
  row.querySelector(".mr-fill").style.width = `${clamp(pct, 0, 100)}%`;
}

// Downloads each model in turn. Models already downloaded are marked ready at once.
async function runSetupDownloads() {
  for (const mode of DOWNLOAD_MODES) {
    const row = modelRow(mode);
    if (store.get(modelReadyKey(mode)) === "1") {
      setRow(row, "ready", "Ready", 100);
      continue;
    }
    setRow(row, "loading", "Starting…", 0);
    try {
      const engine = await createEngine(mode, ({ pct, text }) =>
        setRow(row, "loading", text || `${pct}%`, pct));
      await engine.release();
      setRow(row, "ready", "Ready", 100);
    } catch (err) {
      setRow(row, "error", "Couldn’t download", 0);
      showError(`${MODELS[mode].name} couldn’t download`, loadErrorText(err), runSetupDownloads);
      return;
    }
  }
}

function initSetup() {
  el.nameInput.value = readProfile().name || "";
  const setupNote = $("setup-note");
  if (setupNote && !isMobileOrTablet) {
    setupNote.textContent = "Keep this page open until both models are ready. You can open Sol before then.";
  }

  const check = () => {
    const result = checkName(el.nameInput.value);
    el.nameMsg.textContent = result.message ?? "";
    el.openBtn.disabled = !result.ok;
    return result;
  };
  el.nameInput.addEventListener("input", check);
  el.nameForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const result = check();
    if (!result.ok) {
      el.nameInput.focus();
      return;
    }
    writeProfile({ name: result.name, provider: "local" });
    location.replace("index.html");
  });

  check();
  wireErrorDialog();
  if (!isMobileOrTablet && !WEBGPU_CRASHED) runSetupDownloads();
}

/* ---------- Chat page: setup and events ---------- */

function initChat() {
  currentMode = readMode();
  live = readDraft();
  showTitle(live.title);
  renderSidebarProfile();
  renderHero();
  renderTranscript(live.messages);
  renderChats();
  initRefs();
  buildPickerMenu();
  renderPicker();
  initDictation();
  initCameraScan();
  wireErrorDialog();
  setSidebar(html.dataset.sidebar === "open", { remember: false });
  syncComposer();
  autoGrow();

  // Sidebar
  el.sidebarToggle.addEventListener("click", () => setSidebar(false));
  el.menuBtn.addEventListener("click", () => setSidebar(true));
  el.scrim.addEventListener("click", () => setSidebar(false));
  mobileMedia.addEventListener("change", () => {
    setSidebar(!mobileMedia.matches && store.get(KEYS.sidebar) !== "closed", { remember: false });
  });

  // Conversations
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
    live.title = el.chatTitle.value.trim().slice(0, 60);
    live.titleEdited = true;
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
  el.shareBtn.addEventListener("click", shareChat);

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
  el.sendBtn.addEventListener("click", () => {
    if (replyBusy) activeHalt?.("user");
    else submit();
  });
  document.querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      el.userInput.value = chip.dataset.prompt || "";
      autoGrow();
      submit();
    });
  });

  // Menu and scrolling
  el.pickerBtn.addEventListener("click", togglePicker);
  el.scrollBtn.addEventListener("click", () => scrollToLatest(true));
  el.chatLog.addEventListener("scroll", updateScrollButton, { passive: true });
  window.addEventListener("resize", autoGrow);

  document.addEventListener("click", (event) => {
    if (!event.target.closest(".picker")) closeMenus();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!el.pickerMenu.hidden) closeMenus();
    else if (replyBusy) activeHalt?.("user");
    else if (mobileMedia.matches) setSidebar(false);
  });

  // Connection, tab and page changes
  window.addEventListener("online", () => {
    if (!isMobileOrTablet && !WEBGPU_CRASHED && !active && !loading) ensureModel(currentMode);
  });
  window.addEventListener("offline", () => {
    if (loading) {
      setStatus("error", OFFLINE_MESSAGE, 0);
      showError("You’re offline", OFFLINE_MESSAGE, () => ensureModel(currentMode));
    }
  });
  window.addEventListener("pagehide", saveDraft);
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      saveDraft();
    } else if (!isMobileOrTablet && !WEBGPU_CRASHED && !active && !loading) {
      // Opening the tab again loads the current model in the background.
      ensureModel(currentMode);
    }
  });

  scheduleStartupDownload();
}

/* ---------- Settings page ---------- */

function setProfileStatus(message) {
  if (el.profileStatus) el.profileStatus.textContent = message;
}

function renderSettingsProfile() {
  const profile = readProfile();
  paintAvatar(el.settingsAvatar, profile);
  el.settingsName.textContent = displayName() || "Account";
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

// Removes every saved value this app keeps in the browser.
function clearLocalData() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith("solance.")) store.remove(key);
    }
  } catch {
    /* storage unavailable */
  }
}

function initSettings() {
  renderSettingsProfile();
  el.profileName.value = displayName();
  el.profileForm.addEventListener("submit", (event) => event.preventDefault());

  el.profileName.addEventListener("change", () => {
    const result = checkName(el.profileName.value);
    if (!result.ok) {
      setProfileStatus(result.message || "Your name can’t be empty.");
      el.profileName.value = displayName();
      return;
    }
    writeProfile({ name: result.name });
    el.profileName.value = result.name;
    setProfileStatus("Name saved on this device.");
    renderSettingsProfile();
  });
  el.profilePhoto.addEventListener("change", onPhotoPicked);
  el.profileRemove.addEventListener("click", () => {
    writeProfile({ picture: "" });
    setProfileStatus("Photo removed.");
    renderSettingsProfile();
  });

  document.querySelectorAll('input[name="theme"]').forEach((input) => {
    input.addEventListener("change", () => applyTheme(input.value));
  });

  el.systemPrompt.value = window.SOLANCE_SETTINGS.systemPrompt;
  el.systemPrompt.addEventListener("input", () => {
    commit({ systemPrompt: el.systemPrompt.value.trim() });
  });
  el.systemReset.addEventListener("click", () => {
    el.systemPrompt.value = "";
    commit({ systemPrompt: "" });
    toast("Sol’s own instructions are back in use");
  });

  el.clearChats.addEventListener("click", () => armButton(el.clearChats, () => {
    writeChats([]);
    toast("Saved chats deleted");
  }));
  el.profileDelete.addEventListener("click", () => armButton(el.profileDelete, () => {
    clearLocalData();
    location.replace("setup.html");
  }));
}

/* ---------- Start ---------- */

applyTheme(readTheme(), false);

const BOOT = { setup: initSetup, chat: initChat, settings: initSettings };
if (PAGE !== "setup" && !hasName()) {
  location.replace("setup.html");
} else {
  BOOT[PAGE]?.();
}
