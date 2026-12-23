/* ui.js — Solance
   Runs the on-device model (@wllama/wllama) and every interaction in index.html:
   chat, titles, the sidebar, settings, profile, saved chats and the sign-in pop-up.
   Zero build step. index.html loads this as a module before app.js. */

/* ---------- Model configuration: swap models here ---------- */

// Must be a direct link to a .gguf file, for example
// https://huggingface.co/<owner>/<repo>/resolve/main/<file>.gguf
const MODEL_URL = "https://huggingface.co";

// Engine and WASM binaries, pinned to the 2.x line on jsDelivr.
const WLLAMA_MODULE_URL = "https://cdn.jsdelivr.net/npm/@wllama/wllama@2/esm/index.js";
const WASM_PATHS = {
  "single-thread/wllama.wasm": "https://cdn.jsdelivr.net/npm/@wllama/wllama@2/esm/single-thread/wllama.wasm",
  "multi-thread/wllama.wasm": "https://cdn.jsdelivr.net/npm/@wllama/wllama@2/esm/multi-thread/wllama.wasm",
};

// Qwen ChatML end-of-turn and end-of-text token ids.
const STOP_TOKENS = [151645, 151643];

// Used when the Settings system prompt is empty.
const DEFAULT_PERSONA = "You are Solance, a helpful, accurate, and grounded AI assistant.";

const MAX_SAVED_CHATS = 50;
const LOGIN_PAGE = "login.html?embed=1";

const KEYS = Object.freeze({
  theme: "solance.theme",
  temp: "solance.temp",
  maxTokens: "solance.maxTokens",
  systemPrompt: "solance.systemPrompt",
  profile: "solance.profile",
  chats: "solance.chats",
  currentChat: "solance.currentChat",
  sidebar: "solance.sidebar",
});

/* ---------- Element references ---------- */

const $ = (id) => document.getElementById(id);

const el = {
  app: $("app"),
  html: document.documentElement,
  themeMeta: document.querySelector('meta[name="theme-color"]'),
  sidebar: $("sidebar"),
  sidebarToggle: $("sidebar-toggle"),
  menuBtn: $("menu-btn"),
  scrim: $("scrim"),
  newChat: $("clear-btn"),
  settingsBtn: $("settings-btn"),
  settingsGroup: $("settings-group"),
  chatsList: $("saved-chats"),
  chatsClear: $("chats-clear"),
  profileBtn: $("profile-btn"),
  profileAvatar: $("profile-avatar"),
  profileLabel: $("profile-label"),
  profileSub: $("profile-sub"),
  stage: document.querySelector(".stage"),
  heroEyebrow: $("hero-eyebrow"),
  heroTitle: $("hero-title"),
  chips: document.querySelectorAll(".chip"),
  chatTitle: $("chat-title"),
  loaderBanner: $("loader-banner"),
  statusDot: $("status-dot"),
  loaderText: $("loader-text"),
  loadBtn: $("load-btn"),
  progressBar: $("progress-bar"),
  chatLog: $("chat-log"),
  scrollBtn: $("scroll-bottom"),
  chatForm: $("chat-form"),
  composerBox: document.querySelector(".composer-box"),
  composerLabel: $("composer-label"),
  userInput: $("user-input"),
  sendBtn: $("send-btn"),
  themeInputs: document.querySelectorAll('input[name="theme"]'),
  tempSlider: $("temp-slider"),
  tempOut: $("temp-value"),
  maxSlider: $("max-tokens-slider"),
  maxOut: $("max-tokens-value"),
  systemPrompt: $("system-prompt"),
  systemReset: $("system-reset"),
  loginDialog: $("login-dialog"),
  loginFrame: $("login-frame"),
  loginClose: $("login-close"),
  profileDialog: $("profile-dialog"),
  profileClose: $("profile-close"),
  profileDialogAvatar: $("profile-dialog-avatar"),
  profileDialogName: $("profile-dialog-name"),
  profileDialogSub: $("profile-dialog-sub"),
  profileName: $("profile-name"),
  profilePhoto: $("profile-photo"),
  profileRemove: $("profile-remove"),
  profileStatus: $("profile-status"),
  profileSignout: $("profile-signout"),
};

const mobileMedia = window.matchMedia("(max-width: 820px)");

/* ---------- Small helpers ---------- */

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const round1 = (n) => Math.round(n * 10) / 10;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const formatDate = (ts) =>
  new Date(ts).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// localStorage never throws out of these helpers.
const store = {
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch { /* full or disabled */ }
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

// Static markup only. User content is never put into these strings.
const ICON_COPY = '<svg class="ico ico-copy" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V7.5A2.5 2.5 0 0 1 7.5 5H15"/></svg>';
const ICON_CHECK = '<svg class="ico ico-check" viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="M5 12.6l4.1 4.1L19 7.2"/></svg>';
const ICON_TRASH = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9.5 7V4.8h5V7M6.5 7l.9 12.2h9.2L17.5 7"/></svg>';
const ICON_USER = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="9" r="3.6"/><path d="M4.9 20c1.4-3.6 4-5.4 7.1-5.4s5.7 1.8 7.1 5.4"/></svg>';

function initialsOf(name) {
  const words = (name || "").trim().split(/\s+/).filter(Boolean).slice(0, 2);
  return words.map((w) => [...w][0]).join("").toUpperCase();
}

function paintAvatar(node, profile) {
  node.replaceChildren();
  if (profile.picture) {
    const img = new Image();
    img.alt = "";
    img.decoding = "async";
    img.onerror = () => paintAvatar(node, { ...profile, picture: "" });
    img.src = profile.picture;
    node.append(img);
    return;
  }
  const initials = initialsOf(profile.name);
  if (initials) node.textContent = initials;
  else node.innerHTML = ICON_USER;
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

// Two-step confirmation: the first press arms the button for three seconds.
function armButton(btn, action) {
  if (btn.classList.contains("armed")) {
    btn._disarm?.();
    action();
    return;
  }
  const restore = btn.innerHTML;
  btn.classList.add("armed");
  btn.textContent = btn.dataset.confirm || "Confirm?";
  const timer = setTimeout(disarm, 3000);
  function disarm() {
    clearTimeout(timer);
    btn.classList.remove("armed");
    btn.innerHTML = restore;
    btn._disarm = null;
  }
  btn._disarm = disarm;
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

/* ---------- Settings bridge: window.SOLANCE_SETTINGS ---------- */

function readSettings() {
  const temp = parseFloat(store.get(KEYS.temp));
  const maxTokens = parseFloat(store.get(KEYS.maxTokens));
  return {
    temp: round1(clamp(Number.isFinite(temp) ? temp : 0.1, 0, 1)),
    maxTokens: Math.round(clamp(Number.isFinite(maxTokens) ? maxTokens : 512, 128, 2048)),
    systemPrompt: (store.get(KEYS.systemPrompt) ?? "").trim(),
  };
}

// The same object is mutated in place, so references app.js keeps stay live.
window.SOLANCE_SETTINGS = readSettings();

function emitSettings() {
  window.dispatchEvent(new CustomEvent("solance:settings", { detail: { ...window.SOLANCE_SETTINGS } }));
}

// Update the live object, persist it, and notify listeners.
function commit(patch) {
  Object.assign(window.SOLANCE_SETTINGS, patch);
  for (const [name, value] of Object.entries(patch)) store.set(KEYS[name], String(value));
  emitSettings();
}

// Push the live object into the controls. Never writes to storage.
function reflectSettings() {
  const s = window.SOLANCE_SETTINGS;
  el.tempSlider.value = s.temp;
  el.tempOut.textContent = s.temp.toFixed(1);
  el.maxSlider.value = s.maxTokens;
  el.maxOut.textContent = String(s.maxTokens);
  if (document.activeElement !== el.systemPrompt) el.systemPrompt.value = s.systemPrompt;
}

/* ---------- Theme ---------- */

const readTheme = () => (store.get(KEYS.theme) === "light" ? "light" : "dark");

function applyTheme(theme, persist = true) {
  const next = theme === "light" ? "light" : "dark";
  el.html.dataset.theme = next;
  el.themeMeta?.setAttribute("content", next === "light" ? "#F6F7F9" : "#0D1117");
  el.themeInputs.forEach((input) => { input.checked = input.value === next; });
  if (persist) store.set(KEYS.theme, next);
}

/* ---------- Sidebar ---------- */

function setSidebar(open) {
  el.app.dataset.sidebar = open ? "expanded" : "collapsed";
  const label = open ? "Collapse sidebar" : "Expand sidebar";
  el.sidebarToggle.setAttribute("aria-expanded", String(open));
  el.sidebarToggle.setAttribute("aria-label", label);
  el.sidebarToggle.title = label;
  el.menuBtn.setAttribute("aria-expanded", String(open));
  // On desktop the choice is remembered. On phones the sidebar always starts closed.
  if (!mobileMedia.matches) store.set(KEYS.sidebar, open ? "expanded" : "collapsed");
}

function initSidebar() {
  setSidebar(!mobileMedia.matches && store.get(KEYS.sidebar) !== "collapsed");
}

/* ---------- Greeting ---------- */

function greetingFor(hour) {
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 17) return "Good afternoon";
  if (hour >= 17 && hour < 22) return "Good evening";
  return "Good night";
}

function syncGreeting() {
  const name = (readProfile().name || "").trim();
  el.heroEyebrow.textContent = greetingFor(new Date().getHours());
  el.heroTitle.textContent = name ? `Whenever you’re ready, ${name}.` : "Whenever you’re ready.";
}

/* ---------- Profile ---------- */

const readProfile = () => store.getJSON(KEYS.profile, null) ?? {};
const isSignedIn = () => Boolean(readProfile().provider);

function writeProfile(patch) {
  store.setJSON(KEYS.profile, { ...readProfile(), ...patch });
  renderProfile();
}

function setProfileStatus(message) {
  el.profileStatus.textContent = message;
}

function renderProfile() {
  const profile = readProfile();
  const name = (profile.name || "").trim();
  const signed = isSignedIn();

  paintAvatar(el.profileAvatar, profile);
  paintAvatar(el.profileDialogAvatar, profile);

  el.profileLabel.textContent = name || (signed ? "Guest" : "Sign in");
  el.profileSub.textContent = signed
    ? (profile.provider === "google" ? "Google account" : "Guest · this device")
    : "Save your name and photo";
  el.profileBtn.setAttribute("aria-label", signed ? `Profile${name ? `: ${name}` : ""}` : "Sign in");

  el.profileDialogName.textContent = name || "Guest";
  el.profileDialogSub.textContent = profile.provider === "google"
    ? "Signed in with Google"
    : "Stored only on this device";

  if (document.activeElement !== el.profileName) el.profileName.value = profile.name || "";
  el.profileRemove.disabled = !profile.picture;

  syncGreeting();
}

function openLogin() {
  el.loginFrame.src = LOGIN_PAGE;
  if (!el.loginDialog.open) el.loginDialog.showModal();
}

function openProfile() {
  setProfileStatus("");
  renderProfile();
  if (!el.profileDialog.open) el.profileDialog.showModal();
}

// Downscale to a square JPEG so localStorage stays small.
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
  } catch {
    setProfileStatus("That image could not be read. Try another one.");
  }
}

function signOut() {
  store.remove(KEYS.profile);
  el.profileDialog.close();
  renderProfile();
  toast("Signed out on this device");
}

/* ---------- Saved chats and the open session ---------- */

const blankSession = () => ({ title: "", messages: [], date: 0 });

let session = blankSession();  // the chat that is open for writing
let viewing = null;            // a saved chat shown read-only, or null
let replyBusy = false;         // true while a reply is streaming
let draftTimer = 0;

const readChats = () => {
  const list = store.getJSON(KEYS.chats, []);
  return Array.isArray(list) ? list : [];
};

function titleFrom(messages) {
  const first = messages.find((m) => m.role === "user")?.text ?? "";
  return first.replace(/\s+/g, " ").trim().slice(0, 60) || "Untitled chat";
}

function archiveRecord({ title, date, messages }) {
  const chats = readChats();
  chats.unshift({
    id: newId(),
    title: (title || titleFrom(messages)).slice(0, 80),
    date: date || Date.now(),
    messages,
  });
  store.setJSON(KEYS.chats, chats.slice(0, MAX_SAVED_CHATS));
}

// Moves the open chat into the saved list. Chats without a user message are dropped.
function archiveSession() {
  clearTimeout(draftTimer);
  if (!viewing) session.messages = readTranscript();
  const live = session;
  session = blankSession();
  store.remove(KEYS.currentChat);
  if (live.messages.some((m) => m.role === "user")) archiveRecord(live);
}

function scheduleDraftSave() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 400);
}

// Writes the open chat to storage. Runs after each reply, on title edits, and when the page is hidden.
function saveDraft() {
  clearTimeout(draftTimer);
  if (viewing) return;
  session.messages = readTranscript();
  if (session.messages.length) {
    store.setJSON(KEYS.currentChat, {
      date: session.date || Date.now(),
      title: session.title,
      messages: session.messages,
    });
  } else {
    store.remove(KEYS.currentChat);
  }
}

// The log starts empty on every load, so an unfinished chat is archived here.
function recoverPreviousSession() {
  const previous = store.getJSON(KEYS.currentChat, null);
  store.remove(KEYS.currentChat);
  const messages = Array.isArray(previous?.messages) ? previous.messages : [];
  if (messages.some((m) => m.role === "user")) {
    archiveRecord({ title: previous.title, date: previous.date, messages });
  }
}

function formatChatItem({ id, title, date, count, active, live }) {
  const item = document.createElement("li");
  item.className = `chat-item${active ? " active" : ""}${live ? " live" : ""}`;

  const open = document.createElement("button");
  open.type = "button";
  open.className = "chat-open";
  open.dataset.id = id;
  if (active) open.setAttribute("aria-current", "true");

  const titleNode = document.createElement("span");
  titleNode.className = "chat-title";
  titleNode.textContent = title;

  const meta = document.createElement("small");
  meta.className = "chat-meta";
  meta.textContent = live ? "Current chat" : `${formatDate(date)} · ${count} messages`;

  open.append(titleNode, meta);
  item.append(open);

  if (!live) {
    const del = document.createElement("button");
    del.type = "button";
    del.className = "chat-del";
    del.dataset.id = id;
    del.title = "Delete";
    del.setAttribute("aria-label", `Delete ${title}`);
    del.innerHTML = ICON_TRASH;
    item.append(del);
  }
  return item;
}

function renderSavedChats() {
  const chats = readChats();
  el.chatsList.replaceChildren();

  if (session.messages.length) {
    el.chatsList.append(formatChatItem({
      id: "live",
      title: session.title || titleFrom(session.messages),
      count: session.messages.length,
      live: true,
      active: !viewing,
    }));
  }

  for (const chat of chats) {
    el.chatsList.append(formatChatItem({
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

function openChat(id) {
  if (replyBusy) {
    toast("Wait for the reply to finish");
    return;
  }
  if (id === "live") {
    if (viewing) showLive();
  } else if (viewing?.id !== id) {
    const chat = readChats().find((c) => c.id === id);
    if (!chat) return;
    archiveSession(); // keeps the open chat in the list before switching
    viewing = chat;
    el.chatTitle.value = chat.title || "";
    el.chatTitle.readOnly = true;
    renderTranscript(chat.messages);
  }
  if (mobileMedia.matches) setSidebar(false);
  syncComposer();
  renderSavedChats();
}

function showLive() {
  viewing = null;
  el.chatTitle.readOnly = false;
  el.chatTitle.value = session.title;
  renderTranscript(session.messages);
}

function deleteChat(id) {
  store.setJSON(KEYS.chats, readChats().filter((c) => c.id !== id));
  if (viewing?.id === id) showLive();
  renderSavedChats();
  syncComposer();
}

function newChat() {
  if (replyBusy) {
    toast("Wait for the reply to finish");
    return;
  }
  archiveSession();
  viewing = null;
  el.chatTitle.readOnly = false;
  el.chatTitle.value = "";
  renderTranscript([]);
  if (mobileMedia.matches) setSidebar(false);
  else el.userInput.focus({ preventScroll: true });
  syncComposer();
  renderSavedChats();
}

/* ---------- Messages ---------- */

function readTranscript() {
  return [...el.chatLog.querySelectorAll(".msg.user, .msg.assistant")]
    .map((node) => ({
      role: node.classList.contains("user") ? "user" : "assistant",
      text: node.textContent.trim(),
    }))
    .filter((m) => m.text);
}

const CITATION_SPLIT = /(\[Doc \d+\])/g;
const CODE_BLOCK_SPLIT = /(```[\s\S]*?```)/g;
const INLINE_CODE_SPLIT = /(`[^`\n]+`)/g;

// Builds DOM nodes only (no innerHTML), so model output can never inject markup.
function renderMessageText(node, text, isAssistant) {
  node.replaceChildren();
  if (!isAssistant) {
    node.append(text);
    return;
  }

  for (const block of text.split(CODE_BLOCK_SPLIT)) {
    if (!block) continue;

    if (block.startsWith("```") && block.endsWith("```") && block.length >= 6) {
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      // Drops an optional language tag on the first line.
      code.textContent = block.slice(3, -3).replace(/^[^\n]*\n/, "").replace(/\n$/, "");
      pre.append(code);
      node.append(pre);
      continue;
    }

    for (const span of block.split(INLINE_CODE_SPLIT)) {
      if (!span) continue;

      if (span.length > 2 && span.startsWith("`") && span.endsWith("`")) {
        const code = document.createElement("code");
        code.textContent = span.slice(1, -1);
        node.append(code);
        continue;
      }

      for (const part of span.split(CITATION_SPLIT)) {
        if (!part) continue;
        if (/^\[Doc \d+\]$/.test(part)) {
          const cite = document.createElement("span");
          cite.className = "cite";
          cite.textContent = part;
          node.append(cite);
        } else {
          node.append(part);
        }
      }
    }
  }
}

function makeCopyButton(bubble) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "copy-btn";
  btn.title = "Copy";
  btn.setAttribute("aria-label", "Copy message");
  btn.innerHTML = ICON_COPY + ICON_CHECK;

  let timer = 0;
  btn.addEventListener("click", async () => {
    const ok = await copyText(bubble.textContent.trim());
    if (!ok) {
      toast("Copy failed. Select the text instead.");
      return;
    }
    btn.classList.add("copied");
    btn.setAttribute("aria-label", "Copied");
    clearTimeout(timer);
    timer = setTimeout(() => {
      btn.classList.remove("copied");
      btn.setAttribute("aria-label", "Copy message");
    }, 1600);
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
  actions.append(makeCopyButton(bubble));

  row.append(bubble, actions);
  return { row, bubble };
}

function appendMessage(role, text = "") {
  const message = createMessage(role, text);
  el.chatLog.append(message.row);
  syncStage();
  return message;
}

function renderTranscript(messages) {
  el.chatLog.replaceChildren(...messages.map((m) => createMessage(m.role, m.text).row));
  el.chatLog.scrollTop = el.chatLog.scrollHeight;
  syncStage();
}

const distanceFromBottom = () =>
  el.chatLog.scrollHeight - el.chatLog.scrollTop - el.chatLog.clientHeight;

function scrollToLatest(smooth = false) {
  el.chatLog.scrollTo({ top: el.chatLog.scrollHeight, behavior: smooth ? "smooth" : "auto" });
}

function updateScrollButton() {
  el.scrollBtn.classList.toggle(
    "show",
    el.chatLog.children.length > 0 && distanceFromBottom() > 160,
  );
}

// Switches between the hero and the conversation, and refreshes the jump button.
function syncStage() {
  el.stage.dataset.state = el.chatLog.children.length ? "chat" : "empty";
  updateScrollButton();
}

// Keeps the view pinned to the newest text, unless the reader has scrolled up.
function updateBubble(bubble, text) {
  const pinned = distanceFromBottom() < 80;
  renderMessageText(bubble, text, true);
  if (pinned) el.chatLog.scrollTop = el.chatLog.scrollHeight;
  updateScrollButton();
}

/* ---------- On-device engine (wllama) ---------- */

let wllama = null;        // the Wllama instance, once the module has loaded
let wllamaReady = null;   // promise for the module import and instance
let modelLoading = false;
let modelReady = false;

// The module is fetched on the first Download press, so the rest of the app works offline.
function getEngine() {
  if (!wllamaReady) {
    wllamaReady = import(WLLAMA_MODULE_URL)
      .then(({ Wllama }) => {
        wllama = new Wllama(WASM_PATHS);
        return wllama;
      })
      .catch((err) => {
        wllamaReady = null; // allows a retry
        throw err;
      });
  }
  return wllamaReady;
}

function setLoaderText(message) {
  el.loaderText.textContent = message;
}

async function loadModel() {
  if (modelLoading || modelReady) return;

  if (!/\.gguf([?#]|$)/i.test(MODEL_URL)) {
    setLoaderText("Set MODEL_URL in ui.js to a direct link to a .gguf file.");
    return;
  }

  modelLoading = true;
  el.loadBtn.disabled = true;
  el.loadBtn.textContent = "Downloading…";
  el.loaderBanner.classList.add("is-loading");
  setLoaderText("Starting the engine…");

  try {
    wllama = await getEngine();
    await wllama.loadModelFromUrl(MODEL_URL, {
      n_ctx: 2048,
      progressCallback: ({ loaded, total }) => {
        const pct = total ? Math.min(100, (loaded / total) * 100) : 0;
        el.progressBar.style.width = `${pct.toFixed(1)}%`;
        setLoaderText(`Downloading model… ${Math.round(pct)}%`);
      },
    });
    onModelReady();
  } catch (err) {
    console.error(err);
    setLoaderText(`Could not load the model. ${err?.message ?? "Check your connection and try again."}`);
    el.loadBtn.disabled = false;
    el.loadBtn.textContent = "Try again";
  } finally {
    modelLoading = false;
    el.loaderBanner.classList.remove("is-loading");
  }
}

function onModelReady() {
  modelReady = true;
  el.progressBar.style.width = "100%";
  el.statusDot.classList.add("ready");
  el.loaderBanner.classList.add("is-ready");
  setLoaderText("Ready. Replies are generated on this device.");
  syncComposer();
  toast("Model ready on this device");
}

// Every request is one ChatML turn: system, then user, then the open assistant turn.
function buildPrompt(userText) {
  const system = window.SOLANCE_SETTINGS.systemPrompt || DEFAULT_PERSONA;
  return `<|im_start|>system\n${system}<|im_end|>\n<|im_start|>user\n${userText}<|im_end|>\n<|im_start|>assistant\n`;
}

/* ---------- Composer ---------- */

function autoGrow(textarea) {
  const MAX_LINES = 5;
  const px = (v) => parseFloat(v) || 0;
  textarea.style.height = "auto";
  const cs = getComputedStyle(textarea);
  const border = px(cs.borderTopWidth) + px(cs.borderBottomWidth);
  const chrome = px(cs.paddingTop) + px(cs.paddingBottom) + border;
  const lineHeight = px(cs.lineHeight) || px(cs.fontSize) * 1.5;
  const maxHeight = lineHeight * MAX_LINES + chrome;
  const needed = textarea.scrollHeight + border;
  textarea.style.height = `${Math.min(needed, maxHeight)}px`;
  textarea.style.overflowY = needed > maxHeight ? "auto" : "hidden";
}

function syncComposer() {
  const canType = modelReady && !viewing;
  el.userInput.disabled = !canType;
  el.userInput.placeholder = !modelReady
    ? "Download the model to start"
    : viewing
      ? "Start a new chat to keep talking"
      : "Message Solance";

  el.sendBtn.disabled = !canType || replyBusy || !el.userInput.value.trim();
  el.sendBtn.classList.toggle("busy", replyBusy);
  el.composerBox.classList.toggle("is-busy", replyBusy);

  el.composerLabel.textContent = !modelReady
    ? "Download the model first"
    : viewing
      ? "Saved chat · read only"
      : replyBusy
        ? "Solance is replying…"
        : "Type here";
}

function submitComposer() {
  if (typeof el.chatForm.requestSubmit === "function") el.chatForm.requestSubmit();
  else el.chatForm.dispatchEvent(new Event("submit", { cancelable: true }));
}

async function onSubmit(event) {
  event.preventDefault();
  const userText = el.userInput.value.trim();
  if (!modelReady || viewing || replyBusy || !userText) return;

  const prompt = buildPrompt(userText);
  const { temp, maxTokens } = window.SOLANCE_SETTINGS; // read live, for every message
  const tempValue = Number(temp);

  replyBusy = true;
  el.userInput.value = "";
  autoGrow(el.userInput);
  appendMessage("user", userText);
  const { row, bubble } = appendMessage("assistant");
  row.classList.add("streaming");
  scrollToLatest();
  syncComposer();
  renderSavedChats();

  let latest = "";
  let failure = null;
  try {
    await wllama.createCompletion(prompt, {
      nPredict: Number(maxTokens) || 512,
      sampling: {
        temp: Number.isFinite(tempValue) ? tempValue : 0.1,
        top_p: 0.9,
        penalty_repeat: 1.08,
      },
      stopTokens: STOP_TOKENS,
      onNewToken: (_token, _piece, currentText) => {
        latest = currentText.replace(/<\|im_end\|>/g, "");
        updateBubble(bubble, latest);
      },
    });
  } catch (err) {
    console.error(err);
    failure = err;
  } finally {
    row.classList.remove("streaming");
    const finalText = latest.trim();
    if (finalText) {
      renderMessageText(bubble, finalText, true);
    } else if (failure) {
      renderMessageText(bubble, `Solance couldn't finish that reply. ${failure.message ?? ""}`.trim(), true);
    } else {
      renderMessageText(bubble, "No reply was produced. Try rephrasing.", true);
    }
    replyBusy = false;
    syncComposer();
    saveDraft(); // the finished reply is stored here
    renderSavedChats();
    updateScrollButton();
  }
}

/* ---------- Sign-in and profile dialogs ---------- */

function dismissOnBackdrop(dialog) {
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
}

/* ---------- Other tabs ---------- */

function onStorage(e) {
  if (!e.key || !e.key.startsWith("solance.")) return;
  if (e.key === KEYS.theme) applyTheme(readTheme(), false);
  if (e.key === KEYS.chats) renderSavedChats();
  if (e.key === KEYS.profile) renderProfile();
  if (e.key === KEYS.temp || e.key === KEYS.maxTokens || e.key === KEYS.systemPrompt) {
    Object.assign(window.SOLANCE_SETTINGS, readSettings());
    reflectSettings();
    emitSettings();
  }
}

/* ---------- Wiring ---------- */

// Sidebar
el.sidebarToggle.addEventListener("click", () => setSidebar(false));
el.menuBtn.addEventListener("click", () => setSidebar(true));
el.scrim.addEventListener("click", () => setSidebar(false));
el.settingsBtn.addEventListener("click", () => {
  setSidebar(true);
  el.settingsGroup.open = true;
  requestAnimationFrame(() => el.settingsGroup.scrollIntoView({ behavior: "smooth", block: "nearest" }));
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && mobileMedia.matches && el.app.dataset.sidebar === "expanded") setSidebar(false);
});
mobileMedia.addEventListener("change", initSidebar);

// Chat
el.newChat.addEventListener("click", newChat);
el.loadBtn.addEventListener("click", loadModel);
el.chatForm.addEventListener("submit", onSubmit);

el.userInput.addEventListener("input", () => {
  autoGrow(el.userInput);
  syncComposer();
});
el.userInput.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
  e.preventDefault(); // Enter sends; Shift+Enter inserts a newline
  if (!el.sendBtn.disabled) submitComposer();
});

el.chips.forEach((chip) => {
  chip.addEventListener("click", () => {
    if (!modelReady) {
      setLoaderText("Download the model first, then try a suggestion.");
      el.loadBtn.focus();
      return;
    }
    el.userInput.value = chip.dataset.prompt || "";
    submitComposer();
  });
});

el.chatLog.addEventListener("scroll", updateScrollButton, { passive: true });
el.scrollBtn.addEventListener("click", () => scrollToLatest(true));
window.addEventListener("resize", () => autoGrow(el.userInput));

el.chatTitle.addEventListener("input", () => {
  session.title = el.chatTitle.value.trim().slice(0, 80);
  renderSavedChats();
  scheduleDraftSave();
});
el.chatTitle.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    el.chatTitle.blur();
  }
});

// Settings
el.themeInputs.forEach((input) => {
  input.addEventListener("change", () => applyTheme(input.value));
});
el.tempSlider.addEventListener("input", () => {
  const temp = round1(Number(el.tempSlider.value));
  el.tempOut.textContent = temp.toFixed(1);
  commit({ temp });
});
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
});

// Profile
profileBtnWiring();
function profileBtnWiring() {
  el.profileBtn.addEventListener("click", () => (isSignedIn() ? openProfile() : openLogin()));
}
el.profileName.addEventListener("input", () => {
  writeProfile({ name: el.profileName.value.trim().slice(0, 40) });
});
el.profilePhoto.addEventListener("change", onPhotoPicked);
el.profileRemove.addEventListener("click", () => {
  writeProfile({ picture: "" });
  setProfileStatus("Photo removed.");
});
el.profileSignout.addEventListener("click", () => armButton(el.profileSignout, signOut));
el.profileClose.addEventListener("click", () => el.profileDialog.close());
dismissOnBackdrop(el.profileDialog);

// Sign-in pop-up
el.loginClose.addEventListener("click", () => el.loginDialog.close());
el.loginDialog.addEventListener("close", () => {
  el.loginFrame.src = "about:blank";
});
dismissOnBackdrop(el.loginDialog);

// login.html posts this message from the same origin after a successful sign-in.
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || event.data?.type !== "solance:signed-in") return;
  el.loginDialog.close();
  renderProfile();
  const name = readProfile().name;
  toast(name ? `Signed in as ${name}` : "Signed in");
});

// Saved chats
el.chatsList.addEventListener("click", (e) => {
  const openBtn = e.target.closest(".chat-open");
  if (openBtn) {
    openChat(openBtn.dataset.id);
    return;
  }
  const delBtn = e.target.closest(".chat-del");
  if (delBtn) armButton(delBtn, () => deleteChat(delBtn.dataset.id));
});
el.chatsClear.addEventListener("click", () => armButton(el.chatsClear, () => {
  store.remove(KEYS.chats);
  if (viewing) showLive();
  renderSavedChats();
  syncComposer();
}));

window.addEventListener("storage", onStorage);
window.addEventListener("pagehide", saveDraft);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) saveDraft();
});

/* ---------- Init ---------- */

applyTheme(readTheme(), false);
initSidebar();
reflectSettings();
renderProfile();
recoverPreviousSession();
renderSavedChats();
syncStage();
syncComposer();
autoGrow(el.userInput);

new MutationObserver(() => {
  syncStage();
  if (viewing) return;
  if (el.chatLog.children.length) {
    session.messages = readTranscript();
    if (!session.date && session.messages.length) session.date = Date.now();
    scheduleDraftSave();
  }
}).observe(el.chatLog, { childList: true, subtree: true, characterData: true });

setInterval(syncGreeting, 60_000);
