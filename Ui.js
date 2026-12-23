/* ui.js — Solance UI controls: theme, settings drawer, composer polish,
   profile, saved chats, and localStorage persistence. Zero dependencies.

   Loaded before app.js. Owns window.SOLANCE_SETTINGS and the reference-sources
   toggle. Leaves model state, chat history and #clear-btn to app.js. */

/* ---------- Configuration ---------- */

// Optional Google sign-in. Paste your OAuth "Web application" client ID here and add
// https://<your-user>.github.io to "Authorized JavaScript origins" in Google Cloud Console.
const GOOGLE_CLIENT_ID = '';

// Empty string means "no override": app.js should use its built-in Solance persona.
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
  ragToggle: $('rag-toggle'),
  ragPanel: $('rag-panel'),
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
  el.themeMeta?.setAttribute('content', next === 'light' ? '#f7f6f2' : '#0e1015');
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

/* ---------- Saved chats (archived from #chat-log; app.js is not modified) ---------- */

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

// Flush the open chat when the page is hidden or closed.
function flushChatDraft() {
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
      bubble.textContent = m.text;
      return bubble;
    }),
  );
  el.transcriptDialog.showModal();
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
el.userInput.addEventListener('input', () => autoGrow(el.userInput));
el.userInput.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault(); // Enter sends; Shift+Enter inserts a newline
  if (!el.sendBtn.disabled && el.userInput.value.trim()) el.sendBtn.click();
});
// app.js clears the textarea after sending; re-measure once that has happened.
el.chatForm.addEventListener('submit', () => setTimeout(() => autoGrow(el.userInput), 0));
window.addEventListener('resize', () => autoGrow(el.userInput));

// Reference sources panel (presentation only)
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
window.addEventListener('pagehide', flushChatDraft);

/* ---------- Init (runs before app.js) ---------- */

applyTheme(readTheme(), false);
reflectSettings();
autoGrow(el.userInput);
renderAvatar();
renderProfileFields();
renderSavedChats();
recoverPreviousSession();
new MutationObserver(onChatLogChange).observe(el.chatLog, {
  childList: true,
  subtree: true,
  characterData: true,
});
