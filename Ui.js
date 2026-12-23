/* ui.js — Solance
   Runs the on-device model (@wllama/wllama) and every UI control: the composer,
   reference sources, Settings drawer, theme, profile, and saved chats.
   Zero build step. index.html loads it as a module. */

/* ---------- Model configuration (swap models here) ---------- */

// Must be a direct link to a .gguf file, for example
// https://huggingface.co/<owner>/<repo>/resolve/main/<file>.gguf
const MODEL_URL = [
  "https:/",
  "huggingface.co",
  "Sol-ance",
  "solance-1.5b-v1.1-GGUF",
  "resolve",
  "main",
  "solance-1.5b-v1.1-Q4_K_M.gguf",
].join("/");


// Engine and WASM binaries, pinned to the 2.x line on jsDelivr.
const WLLAMA_MODULE_URL = "https://cdn.jsdelivr.net/npm/@wllama/wllama@2/esm/index.js";
const WASM_PATHS = {
  "single-thread/wllama.wasm": "https://cdn.jsdelivr.net/npm/@wllama/wllama@2/esm/single-thread/wllama.wasm",
  "multi-thread/wllama.wasm": "https://cdn.jsdelivr.net/npm/@wllama/wllama@2/esm/multi-thread/wllama.wasm",
};

// Qwen ChatML end-of-turn and end-of-text token ids.
const STOP_TOKENS = [151645, 151643];

const RAG_SYSTEM_PROMPT =
  "You are Solance. Answer strictly using ONLY the provided context. Cite [Doc 1] when referencing the context. If the answer is not explicitly stated in the context, refuse immediately and say 'Insufficient context.' Do NOT guess.";
const DEFAULT_PERSONA = "You are Solance, a helpful, accurate, and grounded AI assistant.";

/* ---------- Other configuration ---------- */

// Optional Google sign-in. Paste your OAuth "Web application" client ID here and add
// https://<your-user>.github.io to "Authorized JavaScript origins" in Google Cloud Console.
const GOOGLE_CLIENT_ID = '';

// Empty string means "no override": the built-in persona is used.
const DEFAULT_SYSTEM_PROMPT = '';

const MAX_SAVED_CHATS = 50;

const KEYS = Object.freeze({
  theme: 'solance.theme',
  temp: 'solance.temp',
  maxTokens: 'solance.maxTokens',
  systemPrompt: 'solance.systemPrompt',
  profile: 'solance.profile',
  chats: 'solance.chats',
  currentChat: 'solance.currentChat',
});

/* ---------- Element references ---------- */

const $ = (id) => document.getElementById(id);

const el = {
  html: document.documentElement,
  themeMeta: document.querySelector('meta[name="theme-color"]'),
  statusDot: $('status-dot'),
  loaderText: $('loader-text'),
  loadBtn: $('load-btn'),
  progressBar: $('progress-bar'),
  ragToggle: $('rag-toggle'),
  ragPanel: $('rag-panel'),
  ragInput: $('rag-input'),
  clearBtn: $('clear-btn'),
  chatLog: $('chat-log'),
  chatForm: $('chat-form'),
  userInput: $('user-input'),
  sendBtn: $('send-btn'),
  settingsBtn: $('settings-btn'),
  profileBtn: $('profile-btn'),
  profileAvatar: $('profile-avatar'),
  settingsDrawer: $('settings-drawer'),
  settingsClose: $('settings-close'),
  themeInputs: document.querySelectorAll('input[name="theme"]'),
  tempSlider: $('temp-slider'),
  tempOut: $('temp-value'),
  maxSlider: $('max-tokens-slider'),
  maxOut: $('max-tokens-value'),
  systemPrompt: $('system-prompt'),
  systemReset: $('system-reset'),
  profileName: $('profile-name'),
  profilePhoto: $('profile-photo'),
  profileRemove: $('profile-remove'),
  profileStatus: $('profile-status'),
  googleSection: $('google-section'),
  googleBox: $('google-box'),
  googleStatus: $('google-status'),
  googleSignout: $('google-signout'),
  chatsList: $('saved-chats'),
  chatsClear: $('chats-clear'),
  transcriptDialog: $('transcript-dialog'),
  transcriptTitle: $('transcript-title'),
  transcriptBody: $('transcript-body'),
  transcriptClose: $('transcript-close'),
};

/* ---------- localStorage (never throws) ---------- */

const store = {
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch { /* full or disabled: keep going */ }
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

/* ---------- Settings bridge: window.SOLANCE_SETTINGS ---------- */

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const round1 = (n) => Math.round(n * 10) / 10;

function readSettings() {
  const temp = parseFloat(store.get(KEYS.temp));
  const maxTokens = parseFloat(store.get(KEYS.maxTokens));
  return {
    temp: round1(clamp(Number.isFinite(temp) ? temp : 0.1, 0, 1)),
    maxTokens: Math.round(clamp(Number.isFinite(maxTokens) ? maxTokens : 512, 128, 2048)),
    systemPrompt: (store.get(KEYS.systemPrompt) ?? DEFAULT_SYSTEM_PROMPT).trim(),
  };
}

// The same object is mutated in place, so references app.js keeps stay live.
window.SOLANCE_SETTINGS = readSettings();

function emitSettings() {
  window.dispatchEvent(new CustomEvent('solance:settings', { detail: { ...window.SOLANCE_SETTINGS } }));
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

const readTheme = () => (store.get(KEYS.theme) === 'light' ? 'light' : 'dark');

function applyTheme(theme, persist = true) {
  const next = theme === 'light' ? 'light' : 'dark';
  el.html.dataset.theme = next;
  el.themeMeta?.setAttribute('content', next === 'light' ? '#F6F7F9' : '#0D1117');
  el.themeInputs.forEach((input) => { input.checked = input.value === next; });
  if (persist) store.set(KEYS.theme, next);
  renderGoogleButton(); // so the Google button matches the theme
}

/* ---------- Composer: auto-grow up to 5 lines ---------- */

function autoGrow(textarea) {
  const MAX_LINES = 5;
  const px = (v) => parseFloat(v) || 0;
  textarea.style.height = 'auto';
  const cs = getComputedStyle(textarea);
  const border = px(cs.borderTopWidth) + px(cs.borderBottomWidth);
  const chrome = px(cs.paddingTop) + px(cs.paddingBottom) + border;
  const lineHeight = px(cs.lineHeight) || px(cs.fontSize) * 1.4;
  const maxHeight = lineHeight * MAX_LINES + chrome;
  const needed = textarea.scrollHeight + border;
  textarea.style.height = `${Math.min(needed, maxHeight)}px`;
  textarea.style.overflowY = needed > maxHeight ? 'auto' : 'hidden';
}

/* ---------- Dialogs ---------- */

// A click on the <dialog> element itself (not its contents) is a click on the backdrop.
function dismissOnBackdrop(dialog) {
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
}

/* ---------- Settings drawer ---------- */

function openSettings() {
  if (!el.settingsDrawer.open) el.settingsDrawer.showModal();
  reflectSettings();
  renderProfileFields();
  renderSavedChats();
  if (GOOGLE_CLIENT_ID && !googleReady) loadGoogleSignIn();
  renderGoogleButton();
}

/* ---------- Profile: local photo, optional Google name and photo ---------- */

const readProfile = () => store.getJSON(KEYS.profile, null) ?? {};

function writeProfile(patch) {
  store.setJSON(KEYS.profile, { ...readProfile(), ...patch });
  renderAvatar();
}

const setProfileStatus = (message) => { el.profileStatus.textContent = message; };

const initialsOf = (name) => {
  const words = (name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2);
  return words.length ? words.map((w) => [...w][0]).join('').toUpperCase() : 'S';
};

function renderAvatar() {
  const profile = readProfile();
  const name = profile.name || '';
  el.profileAvatar.replaceChildren();
  if (profile.picture) {
    const img = new Image();
    img.alt = '';
    img.onerror = () => el.profileAvatar.replaceChildren(initialsOf(name));
    img.src = profile.picture;
    el.profileAvatar.append(img);
  } else {
    el.profileAvatar.textContent = initialsOf(name);
  }
  el.profileBtn.setAttribute('aria-label', name ? `Profile: ${name}` : 'Profile');
}

function renderProfileFields() {
  const profile = readProfile();
  const signedIn = profile.provider === 'google';
  if (document.activeElement !== el.profileName) el.profileName.value = profile.name || '';
  el.profileRemove.disabled = !profile.picture;
  el.googleSection.hidden = !GOOGLE_CLIENT_ID;
  el.googleSignout.hidden = !signedIn;
  el.googleStatus.textContent = signedIn
    ? `Signed in as ${profile.name || 'a Google user'}.`
    : 'Optional. Sign in to use your Google name and photo.';
}

// Downscale to a square JPEG so localStorage stays small.
async function squarePhoto(file, size) {
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    canvas.getContext('2d').drawImage(
      bitmap,
      (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side,
      0, 0, size, size,
    );
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    bitmap.close();
  }
}

async function onPhotoPicked() {
  const file = el.profilePhoto.files[0];
  el.profilePhoto.value = ''; // allows picking the same file again
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    setProfileStatus('Please choose an image file.');
    return;
  }
  try {
    writeProfile({ picture: await squarePhoto(file, 160) });
    setProfileStatus('Photo saved on this device.');
    renderProfileFields();
  } catch {
    setProfileStatus('That image could not be read. Try another one.');
  }
}

/* ---------- Google sign-in (optional; script loads only when configured) ---------- */

let googleReady = false;

function loadGoogleSignIn() {
  if (window.google?.accounts?.id) return initGoogle();
  if (document.getElementById('gsi-script')) return; // already loading
  const script = document.createElement('script');
  script.id = 'gsi-script';
  script.src = 'https://accounts.google.com/gsi/client';
  script.async = true;
  script.onload = initGoogle;
  script.onerror = () => {
    script.remove(); // allows a retry the next time Settings opens
    el.googleStatus.textContent = 'Google sign-in needs an internet connection.';
  };
  document.head.append(script);
}

function initGoogle() {
  if (googleReady || !window.google?.accounts?.id) return;
  google.accounts.id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    callback: onGoogleCredential,
    auto_select: false,
  });
  googleReady = true;
  renderGoogleButton();
}

function renderGoogleButton() {
  el.googleBox.replaceChildren();
  if (!googleReady || readProfile().provider === 'google') return;
  google.accounts.id.renderButton(el.googleBox, {
    type: 'standard',
    theme: el.html.dataset.theme === 'light' ? 'outline' : 'filled_black',
    size: 'large',
    text: 'signin_with',
    shape: 'pill',
    width: 280,
  });
}

function decodeJwtPayload(token) {
  try {
    const base64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

// Display only: the name and picture are read from the ID token and stored locally.
function onGoogleCredential(response) {
  const claims = decodeJwtPayload(response.credential);
  if (!claims) {
    setProfileStatus('Google sign-in failed. Please try again.');
    return;
  }
  const prior = readProfile();
  writeProfile({
    name: claims.name || prior.name || '',
    picture: claims.picture || prior.picture || '',
    provider: 'google',
  });
  setProfileStatus('');
  renderProfileFields();
  renderGoogleButton();
}

function signOut() {
  store.remove(KEYS.profile);
  window.google?.accounts?.id?.disableAutoSelect();
  setProfileStatus('Signed out. The profile was cleared on this device.');
  renderAvatar();
  renderProfileFields();
  renderGoogleButton();
}

/* ---------- Saved chats (archived from #chat-log) ---------- */

let lastTranscript = [];   // in-memory copy of the open chat
let saveTimer = 0;
let emptyCheckTimer = 0;

const readChats = () => {
  const list = store.getJSON(KEYS.chats, []);
  return Array.isArray(list) ? list : [];
};

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const formatDate = (ts) =>
  new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function readTranscript() {
  return [...el.chatLog.querySelectorAll('.msg.user, .msg.assistant')]
    .map((node) => ({
      role: node.classList.contains('user') ? 'user' : 'assistant',
      text: node.textContent.trim(),
    }))
    .filter((m) => m.text);
}

// Runs on every change to #chat-log. Saves shortly after changes settle, and
// archives the chat when the log is emptied (Clear) or on the next page load.
function onChatLogChange() {
  const messages = readTranscript();
  clearTimeout(saveTimer);

  if (messages.length) {
    clearTimeout(emptyCheckTimer);
    lastTranscript = messages;
    saveTimer = setTimeout(() => {
      store.setJSON(KEYS.currentChat, { date: Date.now(), messages: lastTranscript });
    }, 400);
    return;
  }

  // Log is empty. Wait briefly so a transient re-render isn't mistaken for a clear.
  clearTimeout(emptyCheckTimer);
  emptyCheckTimer = setTimeout(() => {
    if (readTranscript().length) return;
    const finished = lastTranscript;
    lastTranscript = [];
    store.remove(KEYS.currentChat);
    if (finished.some((m) => m.role === 'user')) {
      archiveChat({ date: Date.now(), messages: finished });
    }
  }, 150);
}

// Writes the open chat to storage right away. Called after each completed reply
// and when the page is hidden or closed.
function persistCurrentChat() {
  lastTranscript = readTranscript();
  if (lastTranscript.length) {
    store.setJSON(KEYS.currentChat, { date: Date.now(), messages: lastTranscript });
  }
}

// The log starts empty on every load, so an unfinished session from before the
// reload is archived here, where it can still be read from the drawer.
function recoverPreviousSession() {
  const previous = store.getJSON(KEYS.currentChat, null);
  store.remove(KEYS.currentChat);
  const messages = Array.isArray(previous?.messages) ? previous.messages : [];
  if (messages.some((m) => m.role === 'user')) {
    archiveChat({ date: previous.date ?? Date.now(), messages });
  }
}

function archiveChat({ date, messages }) {
  const first = messages.find((m) => m.role === 'user')?.text ?? 'Untitled chat';
  const chats = readChats();
  chats.unshift({ id: newId(), title: first.slice(0, 80), date, messages });
  store.setJSON(KEYS.chats, chats.slice(0, MAX_SAVED_CHATS));
  renderSavedChats();
}

function renderSavedChats() {
  const chats = readChats();
  el.chatsList.replaceChildren();

  if (!chats.length) {
    const empty = document.createElement('li');
    empty.className = 'hint';
    empty.textContent = 'Conversations appear here after you clear them or reload the page.';
    el.chatsList.append(empty);
  }

  for (const chat of chats) {
    const item = document.createElement('li');
    item.className = 'saved-item';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'saved-open';
    openBtn.dataset.action = 'open';
    openBtn.dataset.id = chat.id;

    const title = document.createElement('span');
    title.className = 'saved-title';
    title.textContent = chat.title;

    const meta = document.createElement('small');
    meta.textContent = `${formatDate(chat.date)} · ${chat.messages?.length ?? 0} messages`;
    openBtn.append(title, meta);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'icon-btn';
    delBtn.dataset.action = 'delete';
    delBtn.dataset.id = chat.id;
    delBtn.setAttribute('aria-label', `Delete chat: ${chat.title}`);
    delBtn.textContent = '✕';

    item.append(openBtn, delBtn);
    el.chatsList.append(item);
  }

  el.chatsClear.disabled = chats.length === 0;
}

function onSavedChatsClick(e) {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const chat = readChats().find((c) => c.id === btn.dataset.id);
  if (!chat) return;

  if (btn.dataset.action === 'open') {
    openTranscript(chat);
    return;
  }
  if (confirm('Delete this saved chat?')) {
    store.setJSON(KEYS.chats, readChats().filter((c) => c.id !== chat.id));
    renderSavedChats();
  }
}

function openTranscript(chat) {
  el.transcriptTitle.textContent = chat.title;
  el.transcriptBody.replaceChildren(
    ...chat.messages.map((m) => {
      const bubble = document.createElement('div');
      bubble.className = `msg ${m.role === 'user' ? 'user' : 'assistant'}`;
      renderMessageText(bubble, m.text, m.role === 'assistant');
      return bubble;
    }),
  );
  el.transcriptDialog.showModal();
}

/* ---------- On-device engine (wllama) ---------- */

let wllama = null;          // the Wllama instance, once the module has loaded
let wllamaReady = null;     // promise for the module import + instance
let modelLoading = false;
let modelReady = false;
let replyBusy = false;      // true while a reply is streaming

// The module is fetched on the first Download press, not at page load, so the
// Settings drawer, theme and saved chats keep working if the CDN is unreachable.
function getEngine() {
  if (!wllamaReady) {
    wllamaReady = import(WLLAMA_MODULE_URL)
      .then(({ Wllama }) => {
        wllama = new Wllama(WASM_PATHS);
        return wllama;
      })
      .catch((err) => {
        wllamaReady = null; // allow a retry
        throw err;
      });
  }
  return wllamaReady;
}

const setLoaderText = (message) => { el.loaderText.textContent = message; };

function syncComposer() {
  el.userInput.disabled = !modelReady;
  el.userInput.placeholder = modelReady ? 'Message Solance' : 'Download the model to start chatting';
  el.sendBtn.disabled = !modelReady || replyBusy || !el.userInput.value.trim();
}

async function loadModel() {
  if (modelLoading || modelReady) return;

  if (!/\.gguf([?#]|$)/i.test(MODEL_URL)) {
    setLoaderText('Set MODEL_URL in ui.js to a direct link to a .gguf file.');
    return;
  }

  modelLoading = true;
  el.loadBtn.disabled = true;
  setLoaderText('Starting the engine…');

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
    setLoaderText(`Could not load the model. ${err?.message ?? 'Check your connection and try again.'}`);
    el.loadBtn.disabled = false;
  } finally {
    modelLoading = false;
  }
}

function onModelReady() {
  modelReady = true;
  el.progressBar.style.width = '100%';
  el.statusDot.classList.add('ready');
  el.loadBtn.textContent = 'Ready';
  el.loadBtn.disabled = true;
  setLoaderText('Model ready. Replies are generated on this device.');
  syncComposer();
}

// Every request is one ChatML turn: system, then user, then the open assistant turn.
function buildPrompt(userText) {
  const contextText = el.ragInput.value.trim();
  const customSystem = (window.SOLANCE_SETTINGS.systemPrompt || '').trim();

  const system = customSystem || (contextText ? RAG_SYSTEM_PROMPT : DEFAULT_PERSONA);
  const user = contextText
    ? `Context:\n[Doc 1] ${contextText}\n\nQuestion: ${userText}`
    : userText;

  return `<|im_start|>system\n${system}<|im_end|>\n<|im_start|>user\n${user}<|im_end|>\n<|im_start|>assistant\n`;
}

const CITATION_SPLIT = /(\[Doc \d+\])/;
const CITATION_ONLY = /^\[Doc \d+\]$/;

// Builds text nodes only (no innerHTML), so model output can't inject markup.
function renderMessageText(node, text, highlightCitations) {
  node.replaceChildren();
  const parts = highlightCitations ? text.split(CITATION_SPLIT) : [text];
  for (const part of parts) {
    if (!part) continue;
    if (highlightCitations && CITATION_ONLY.test(part)) {
      const cite = document.createElement('span');
      cite.className = 'cite';
      cite.textContent = part;
      node.append(cite);
    } else {
      node.append(document.createTextNode(part));
    }
  }
}

function appendBubble(role, text = '') {
  const bubble = document.createElement('div');
  bubble.className = `msg ${role}`;
  renderMessageText(bubble, text, role === 'assistant');
  el.chatLog.append(bubble);
  el.chatLog.scrollTop = el.chatLog.scrollHeight;
  return bubble;
}

// Keeps the view pinned to the newest text, unless the reader has scrolled up.
function updateBubble(bubble, text) {
  const log = el.chatLog;
  const pinned = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  renderMessageText(bubble, text, true);
  if (pinned) log.scrollTop = log.scrollHeight;
}

async function onSubmit(event) {
  event.preventDefault();
  const userText = el.userInput.value.trim();
  if (!modelReady || replyBusy || !userText) return;

  const prompt = buildPrompt(userText);
  const { temp, maxTokens } = window.SOLANCE_SETTINGS; // read live, for every message
  const tempValue = Number(temp);

  replyBusy = true;
  el.userInput.value = '';
  autoGrow(el.userInput);
  appendBubble('user', userText);
  const reply = appendBubble('assistant');
  syncComposer();

  let latest = '';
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
        latest = currentText.replace(/<\|im_end\|>/g, '');
        updateBubble(reply, latest);
      },
    });
    updateBubble(reply, latest.trim());
  } catch (err) {
    console.error(err);
    updateBubble(reply, latest.trim() || `Solance could not finish that reply. ${err?.message ?? ''}`.trim());
  } finally {
    replyBusy = false;
    syncComposer();
    persistCurrentChat(); // the finished reply is saved here
  }
}

function clearChat() {
  if (replyBusy) return;
  el.chatLog.replaceChildren(); // the saved-chats observer archives the conversation
}

/* ---------- Other tabs ---------- */

function onStorage(e) {
  if (!e.key || !e.key.startsWith('solance.')) return;
  if (e.key === KEYS.theme) applyTheme(readTheme(), false);
  if (e.key === KEYS.chats) renderSavedChats();
  if (e.key === KEYS.profile) {
    renderAvatar();
    renderProfileFields();
  }
  if (e.key === KEYS.temp || e.key === KEYS.maxTokens || e.key === KEYS.systemPrompt) {
    Object.assign(window.SOLANCE_SETTINGS, readSettings());
    reflectSettings();
    emitSettings();
  }
}

/* ---------- Wiring ---------- */

// Composer
el.userInput.addEventListener('input', () => {
  autoGrow(el.userInput);
  syncComposer();
});
el.userInput.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault(); // Enter sends; Shift+Enter inserts a newline
  if (!el.sendBtn.disabled && el.userInput.value.trim()) el.sendBtn.click();
});
el.chatForm.addEventListener('submit', onSubmit);
el.chatForm.addEventListener('submit', () => setTimeout(() => autoGrow(el.userInput), 0));
window.addEventListener('resize', () => autoGrow(el.userInput));

// Engine and chat controls
el.loadBtn.addEventListener('click', loadModel);
el.clearBtn.addEventListener('click', clearChat);

// Reference sources panel (presentation only; its text is read on send)
el.ragToggle.addEventListener('click', () => {
  const open = el.ragPanel.classList.toggle('hidden') === false;
  el.ragToggle.setAttribute('aria-expanded', String(open));
});

// Settings drawer
el.settingsBtn.addEventListener('click', openSettings);
el.profileBtn.addEventListener('click', openSettings);
el.settingsClose.addEventListener('click', () => el.settingsDrawer.close());
dismissOnBackdrop(el.settingsDrawer);
el.themeInputs.forEach((input) => {
  input.addEventListener('change', () => applyTheme(input.value));
});
el.tempSlider.addEventListener('input', () => {
  const temp = round1(Number(el.tempSlider.value));
  el.tempOut.textContent = temp.toFixed(1);
  commit({ temp });
});
el.maxSlider.addEventListener('input', () => {
  const maxTokens = Math.round(Number(el.maxSlider.value));
  el.maxOut.textContent = String(maxTokens);
  commit({ maxTokens });
});
el.systemPrompt.addEventListener('input', () => {
  commit({ systemPrompt: el.systemPrompt.value.trim() });
});
el.systemReset.addEventListener('click', () => {
  el.systemPrompt.value = DEFAULT_SYSTEM_PROMPT;
  commit({ systemPrompt: DEFAULT_SYSTEM_PROMPT });
});

// Profile
el.profileName.addEventListener('input', () => writeProfile({ name: el.profileName.value }));
el.profilePhoto.addEventListener('change', onPhotoPicked);
el.profileRemove.addEventListener('click', () => {
  writeProfile({ picture: '' });
  setProfileStatus('Photo removed.');
  renderProfileFields();
});
el.googleSignout.addEventListener('click', signOut);

// Saved chats
el.chatsList.addEventListener('click', onSavedChatsClick);
el.chatsClear.addEventListener('click', () => {
  if (!confirm('Delete all saved chats on this device?')) return;
  store.remove(KEYS.chats);
  renderSavedChats();
});
el.transcriptClose.addEventListener('click', () => el.transcriptDialog.close());
dismissOnBackdrop(el.transcriptDialog);

window.addEventListener('storage', onStorage);
window.addEventListener('pagehide', persistCurrentChat);

/* ---------- Init ---------- */

applyTheme(readTheme(), false);
reflectSettings();
autoGrow(el.userInput);
renderAvatar();
renderProfileFields();
renderSavedChats();
recoverPreviousSession();
syncComposer();
new MutationObserver(onChatLogChange).observe(el.chatLog, {
  childList: true,
  subtree: true,
  characterData: true,
});
