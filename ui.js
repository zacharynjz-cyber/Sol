/* ui.js — Sol
   One script for three pages, chosen by body[data-page]:
   "setup" (name, then both models download), "chat" and "settings".
   Phoenix B (fast) and Ton 2.3 (deep). Each runs on the GPU where the browser allows it,
   and otherwise on the 4-shard CPU build. No sign-in, no build step, no dependencies. */

/* ---------- Models ---------- */

const hfFile = (repo, file) => `https://huggingface.co/${repo}/resolve/main/${file}`;

const MODELS = {
  fast: {
    name: "Phoenix B",
    summary: "Quickest answers for everyday questions.",
    prompt:
      "You are Solance, an accurate, helpful, and low-hallucination AI assistant. Answer clearly using your own knowledge when no reference documents are provided. When reference documents ([Doc 1], [Doc 2], etc.) are provided, ground your answer strictly in those documents, cite each claim inline as [Doc N], and clearly state when the documents do not contain the answer.",
    webgpu: { id: "solance-3b-v2-fast-MLC", repo: "Sol-ance/solance-3b-v2-fast-MLC" },
    cpu: {
      repo: "Sol-ance/solance-3b-v2-fast-GGUF",
      desktop: "solance-3b-v2-fast-Q4_K_M.gguf",
      shards: [1, 2, 3, 4].map((n) => `solance-3b-v2-fast-IQ3_M-0000${n}-of-00004.gguf`),
    },
  },
  deep: {
    name: "Ton 2.3",
    summary: "Reasons step by step before it answers. Slower, more careful.",
    prompt:
      "You are Solance Deep Research, a rigorous analytical AI assistant. Before answering, carefully verify every claim inside <think>...</think> tags. When reference documents ([Doc 1], [Doc 2], etc.) are provided, cross-check all sources, resolve contradictions, cite every claim inline as [Doc N], and explicitly refuse any detail not supported by the text.",
    webgpu: { id: "solance-3b-v2-deep-MLC", repo: "Sol-ance/solance-3b-v2-deep-MLC" },
    cpu: {
      repo: "Sol-ance/solance-3b-v2-deep-GGUF",
      desktop: "solance-3b-v2-deep-Q4_K_M.gguf",
      shards: [1, 2, 3, 4].map((n) => `solance-3b-v2-deep-IQ3_M-0000${n}-of-00004.gguf`),
    },
  },
};

const MODE_ORDER = ["fast", "deep"];
const WEBGPU_LIB = "Qwen2.5-3B-Instruct-q4f16_1_cs1k-webgpu.wasm";
const WEBLLM_URL = "https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm/+esm";

// The small fallback for devices that run out of memory.
const LOW_RAM = { name: "Sol 1.1", repo: "Sol-ance/solance-1.5b-v1.1-GGUF", file: "solance-1.5b-v1.1-Q4_K_M.gguf" };

// One version for the JavaScript and the WebAssembly files. They must match.
const WLLAMA_VERSION = "2.3.7";
const WLLAMA_BASE = `https://cdn.jsdelivr.net/npm/@wllama/wllama@${WLLAMA_VERSION}/esm`;
const WLLAMA_MODULE_URL = `${WLLAMA_BASE}/index.js`;
const WASM_PATHS = {
  "single-thread/wllama.wasm": `${WLLAMA_BASE}/single-thread/wllama.wasm`,
  "multi-thread/wllama.wasm": `${WLLAMA_BASE}/multi-thread/wllama.wasm`,
};

const N_CTX = { desktop: 2048, mobile: 1024, lowRam: 512, webgpu: 4096 };
const MEMORY_OPTIONS = { n_batch: 256, cache_type_k: "q8_0", cache_type_v: "q8_0" };

/* ---------- Generation ---------- */

// Qwen ChatML end-of-turn and end-of-text ids. The text markers cut the reply as well.
const STOP_TOKENS = [151645, 151643];
const STOP_MARKERS = ["<|im_end|>", "<|im_start|>", "<|endoftext|>"];
const THINK_OPEN = "<think>";
const THINK_CLOSE = "</think>";
const DEEP_PREFIX = "<think>\n"; // Ton 2.3 starts already reasoning, so the drawer shows it live

const CHARS_PER_TOKEN = 3;
const MIN_REPLY_TOKENS = 64;
const MIN_TOKENS = 64;
const DEEP_MIN_TOKENS = 1024;

const TIMEOUTS = {
  firstToken: 120000,  // no first word within two minutes
  stall: 60000,        // silent for a minute mid-reply
  maxReply: 240000,    // whole reply longer than four minutes
  stopGrace: 1500,     // time the engine gets to honour a stop before it is reset
  downloadStall: 60000,
};

const DEFAULTS = { temp: 0.1, maxTokens: 512 };
const MAX_SAVED_CHATS = 50;

// Tokens per message. These are the replies' length limits, shown in Settings.
const LENGTHS = [
  { value: 64, label: "Low", desc: "Short answers. Fastest." },
  { value: 256, label: "Medium", desc: "A paragraph or two." },
  { value: 512, label: "Normal", desc: "Most answers fit comfortably." },
  { value: 1024, label: "High", desc: "Longer explanations." },
  { value: 2048, label: "Maximum", desc: "Long-form replies. Slowest." },
];

// Creativity, which sets the temperature. Shown in the model menu under the message box.
const CREATIVITY = [
  { value: 0.1, label: "Low", desc: "Steady and precise." },
  { value: 0.3, label: "Medium", desc: "A little more variety." },
  { value: 0.5, label: "Normal", desc: "Balanced." },
  { value: 0.7, label: "High", desc: "More varied and inventive." },
  { value: 0.9, label: "Maximum", desc: "Most varied. Can drift." },
];

const TONES = [
  { value: "standard", label: "Standard", desc: "Clear and neutral." },
  { value: "playful", label: "Playful", desc: "Warm and witty." },
];
const TONE_TEXT =
  "Tone: be warm, witty and playful in your wording. Keep every factual claim accurate, keep inline [Doc N] citations, keep refusing anything the documents do not support, and keep any <think> reasoning as instructed.";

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
  },
  afternoon: {
    fast: ["Afternoon, {name}. What can I help with?", "How’s the day going, {name}?", "Whenever you’re ready, {name}."],
    deep: ["Afternoon, {name}. Which problem should we work through?", "Good afternoon, {name}. Share the details and we will go step by step.", "Ready to reason it through, {name}?"],
  },
  evening: {
    fast: ["Evening, {name}. What are we working on?", "Good evening, {name}. Ask away.", "Anything you’d like to figure out tonight, {name}?"],
    deep: ["Good evening, {name}. Shall we review something carefully?", "Evening, {name}. A considered answer is one question away.", "What needs a careful answer tonight, {name}?"],
  },
  night: {
    fast: ["Late night chat, {name}?", "Still up, {name}? I’m here.", "Whenever you’re ready, {name}."],
    deep: ["Late night, {name}. Something you want to think through properly?", "Still up, {name}? Let’s take it slowly.", "Quiet hours, {name}. What should we examine?"],
  },
};

/* ---------- Words that cannot be used in a name or typed to Sol ---------- */

const BLOCKED = new Set([
  "fuck", "fucker", "fucking", "motherfucker", "shit", "shitty", "bullshit", "bitch", "bastard",
  "asshole", "ass", "dick", "dickhead", "cock", "pussy", "cunt", "whore", "slut", "wanker",
  "piss", "retard", "faggot", "fag", "nigger", "nigga", "chink", "kike", "spic", "tranny",
]);
const LEET = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i" };
const NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}' .-]{1,39}$/u;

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
  tone: "solance.tone",
  refDocs: "solance.refDocs",
});
const readyKey = (mode) => `solance.ready.${mode}`;
const lowRamKey = (mode) => `solance.lowRam.${mode}`;

/* ---------- Page setup ---------- */

const PAGE = document.body.dataset.page || "chat";
const html = document.documentElement;
const mobileMedia = window.matchMedia("(max-width: 820px)");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const isMobileOrTablet =
  /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const $ = (id) => document.getElementById(id);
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
  chatForm: $("chat-form"),
  composerBox: $("composer-box"),
  userInput: $("user-input"),
  pickerBtn: $("picker-btn"),
  pickerLabel: $("picker-label"),
  pickerMenu: $("picker-menu"),
  micBtn: $("mic-btn"),
  sendBtn: $("send-btn"),
  stopBtn: $("stop-btn"),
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
  lengthPresets: $("length-presets"),
  lengthDesc: $("length-desc"),
  systemPrompt: $("system-prompt"),
  systemReset: $("system-reset"),
  clearChats: $("settings-clear-chats"),
  profileDelete: $("profile-delete"),
};

/* ---------- Small helpers ---------- */

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const round1 = (n) => Math.round(n * 10) / 10;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const nearestOption = (list, value) =>
  list.reduce((best, option) => (Math.abs(option.value - value) < Math.abs(best.value - value) ? option : best));
const dateLabel = (ts) =>
  new Date(ts).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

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
    img
