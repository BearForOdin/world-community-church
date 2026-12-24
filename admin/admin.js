const DEFAULT_FROM = 'World Community Church <office@worldcommunitychurch.com>';
const MAX_ATTACH_BYTES = 3 * 1024 * 1024;
const MAX_ATTACH_COUNT = 10;
const READ_STORAGE_KEY = 'wcc_admin_read_ids_v1';

const state = {
  authenticated: false,
  user: null,
  requireEmail: false,
  authConfigured: true,
  defaultFrom: DEFAULT_FROM,
  allowedFrom: [DEFAULT_FROM],
  churchSiteUrl: '',
  emailLogoUrl: '',
  folder: 'inbox',
  inbox: { items: [], hasMore: false, nextCursor: null, loaded: false },
  sent: { items: [], hasMore: false, nextCursor: null, loaded: false },
  detailCache: new Map(),
  selectedId: null,
  selectedFolder: null,
  showRemoteImages: false,
  searchQuery: '',
  readIds: loadReadIds(),
  composeFiles: [],
  composeReplyMeta: null,
  composeDirty: false,
  sending: false,
  savedRange: null,
  lastSyncedAt: null,
  toastTimer: null,
  lastTriggerEl: null,
};

const els = {
  bootScreen: document.getElementById('boot-screen'),
  authView: document.getElementById('auth-view'),
  authConfigBanner: document.getElementById('auth-config-banner'),
  authError: document.getElementById('auth-error'),
  loginForm: document.getElementById('login-form'),
  loginEmailGroup: document.getElementById('login-email-group'),
  loginEmail: document.getElementById('login-email'),
  loginPassword: document.getElementById('login-password'),
  togglePassword: document.getElementById('toggle-password'),
  loginSubmit: document.getElementById('login-submit'),

  appView: document.getElementById('app-view'),
  sidebar: document.getElementById('sidebar'),
  sidebarBackdrop: document.getElementById('sidebar-backdrop'),
  sidebarClose: document.getElementById('sidebar-close'),
  mobileMenuBtn: document.getElementById('mobile-menu-btn'),
  mobileComposeBtn: document.getElementById('mobile-compose-btn'),
  composeBtn: document.getElementById('compose-btn'),
  emptyComposeBtn: document.getElementById('empty-compose-btn'),
  folderLinks: Array.from(document.querySelectorAll('.folder-link')),
  inboxBadge: document.getElementById('inbox-badge'),
  sentCount: document.getElementById('sent-count'),
  userLabel: document.getElementById('user-label'),
  logoutBtn: document.getElementById('logout-btn'),

  workspace: document.getElementById('main-content'),
  searchInput: document.getElementById('search-input'),
  refreshBtn: document.getElementById('refresh-btn'),
  folderHeading: document.getElementById('folder-heading'),
  syncStatus: document.getElementById('sync-status'),
  listError: document.getElementById('list-error'),
  messageList: document.getElementById('message-list'),
  listEmpty: document.getElementById('list-empty'),
  listPagination: document.getElementById('list-pagination'),
  loadMoreBtn: document.getElementById('load-more-btn'),

  detailEmpty: document.getElementById('detail-empty'),
  detailArticle: document.getElementById('detail-article'),
  mobileBackBtn: document.getElementById('mobile-back-btn'),
  mobileBackLabel: document.getElementById('mobile-back-label'),
  replyBtn: document.getElementById('reply-btn'),
  forwardBtn: document.getElementById('forward-btn'),
  detailSubject: document.getElementById('detail-subject'),
  detailStatusPill: document.getElementById('detail-status-pill'),
  detailFrom: document.getElementById('detail-from'),
  detailTo: document.getElementById('detail-to'),
  detailCcRow: document.getElementById('detail-cc-row'),
  detailCc: document.getElementById('detail-cc'),
  detailReplyToRow: document.getElementById('detail-replyto-row'),
  detailReplyTo: document.getElementById('detail-replyto'),
  detailDate: document.getElementById('detail-date'),
  remoteImagesBar: document.getElementById('remote-images-bar'),
  loadImagesBtn: document.getElementById('load-images-btn'),
  detailLoading: document.getElementById('detail-loading'),
  detailError: document.getElementById('detail-error'),
  detailBodyWrap: document.getElementById('detail-body-wrap'),
  detailText: document.getElementById('detail-text'),
  detailAttachments: document.getElementById('detail-attachments'),
  attachmentsList: document.getElementById('attachments-list'),

  composeDialog: document.getElementById('compose-dialog'),
  composeForm: document.getElementById('compose-form'),
  composeTitle: document.getElementById('compose-title'),
  composeCloseBtn: document.getElementById('compose-close-btn'),
  composeDropzone: document.getElementById('compose-dropzone'),
  composeDropHint: document.getElementById('compose-drop-hint'),
  composeError: document.getElementById('compose-error'),
  composeFrom: document.getElementById('compose-from'),
  composeFromSingle: document.getElementById('compose-from-single'),
  composeTo: document.getElementById('compose-to'),
  toggleExtraRecipients: document.getElementById('toggle-extra-recipients'),
  extraRecipients: document.getElementById('extra-recipients'),
  composeCc: document.getElementById('compose-cc'),
  composeBcc: document.getElementById('compose-bcc'),
  composeReplyTo: document.getElementById('compose-replyto'),
  composeSubject: document.getElementById('compose-subject'),
  fmtButtons: Array.from(document.querySelectorAll('.fmt-btn[data-cmd]')),
  fmtLinkBtn: document.getElementById('fmt-link-btn'),
  linkBar: document.getElementById('link-bar'),
  linkUrlInput: document.getElementById('link-url-input'),
  linkApplyBtn: document.getElementById('link-apply-btn'),
  linkCancelBtn: document.getElementById('link-cancel-btn'),
  composeEditor: document.getElementById('compose-editor'),
  composeFilesInput: document.getElementById('compose-files'),
  attachBtn: document.getElementById('attach-btn'),
  previewBtn: document.getElementById('preview-btn'),
  attachSizeNote: document.getElementById('attach-size-note'),
  composeFileList: document.getElementById('compose-file-list'),
  composeDiscardBtn: document.getElementById('compose-discard-btn'),
  composeSendBtn: document.getElementById('compose-send-btn'),

  previewDialog: document.getElementById('preview-dialog'),
  previewBody: document.getElementById('preview-body'),
  previewCloseBtn: document.getElementById('preview-close-btn'),
  previewDoneBtn: document.getElementById('preview-done-btn'),

  toast: document.getElementById('toast'),
};

const shortTimeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const shortDateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const fullDateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const numberFmt = new Intl.NumberFormat();

function loadReadIds() {
  try {
    const raw = localStorage.getItem(READ_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.slice(-500) : []);
  } catch {
    return new Set();
  }
}

function saveReadIds() {
  try {
    localStorage.setItem(READ_STORAGE_KEY, JSON.stringify(Array.from(state.readIds).slice(-500)));
  } catch {
    // Ignore storage quota errors in private browsing.
  }
}

async function apiFetch(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = { ...(options.headers || {}) };
  if (method !== 'GET' && method !== 'HEAD') {
    headers['X-Requested-With'] = 'WCC-Admin';
    if (options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
  }
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers,
  });
  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Something went wrong (${res.status}).`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function showToast(message, isError = false) {
  if (state.toastTimer) clearTimeout(state.toastTimer);
  els.toast.textContent = message;
  els.toast.classList.toggle('is-error', isError);
  els.toast.hidden = false;
  state.toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 3800);
}

function formatListDate(iso) {
  if (!iso) return '';
  const normalized = iso.includes('T') ? iso : iso.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return '';
  return d.toDateString() === new Date().toDateString()
    ? shortTimeFmt.format(d)
    : shortDateFmt.format(d);
}

function formatFullDate(iso) {
  if (!iso) return '';
  const normalized = iso.includes('T') ? iso : iso.replace(' ', 'T');
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? iso : fullDateFmt.format(d);
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${numberFmt.format(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatAddressList(value) {
  if (!value) return '';
  return Array.isArray(value) ? value.join(', ') : String(value);
}

function displaySenderName(addr) {
  const str = String(addr || '').trim();
  const match = str.match(/^"?([^"<]+)"?\s*<[^>]+>$/);
  return (match ? match[1] : str).trim() || '(Unknown sender)';
}

function extractEmail(addr) {
  const str = String(addr || '').trim();
  const match = str.match(/<([^<>]+)>/);
  return (match ? match[1] : str).trim();
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripHtmlTags(html) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  doc.querySelectorAll('script, style').forEach((node) => node.remove());
  return (doc.body?.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
}

// Keep only safe basic formatting tags when serializing/pasting rich editor content.
function sanitizeRichHtml(rawHtml) {
  const doc = new DOMParser().parseFromString(String(rawHtml || ''), 'text/html');
  const allowed = new Set(['P', 'DIV', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'UL', 'OL', 'LI', 'A', 'BLOCKQUOTE']);
  const dropWithContent = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'NOSCRIPT']);

  function cleanNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return escapeHtml(node.textContent || '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = node.tagName.toUpperCase();
    if (dropWithContent.has(tag)) return '';
    const inner = Array.from(node.childNodes).map(cleanNode).join('');
    if (!allowed.has(tag)) return inner;
    if (tag === 'BR') return '<br>';
    if (tag === 'A') {
      const rawHref = (node.getAttribute('href') || '').trim();
      const safe = /^(https?:\/\/|mailto:)/i.test(rawHref) ? rawHref : '';
      return safe ? `<a href="${escapeHtml(safe)}">${inner}</a>` : inner;
    }
    const lower = tag.toLowerCase();
    return `<${lower}>${inner}</${lower}>`;
  }

  return Array.from(doc.body.childNodes).map(cleanNode).join('').trim();
}

function statusPillMeta(eventName) {
  const ev = String(eventName || '').toLowerCase();
  if (!ev) return null;
  if (ev === 'delivered') return { label: 'Delivered', cls: 'pill-good' };
  if (ev === 'opened' || ev === 'clicked') return { label: 'Opened', cls: 'pill-good' };
  if (ev === 'bounced' || ev === 'complained' || ev === 'failed' || ev === 'suppressed') {
    return { label: 'Not delivered', cls: 'pill-bad' };
  }
  if (ev === 'delivery_delayed' || ev === 'scheduled') return { label: 'Pending', cls: 'pill-warn' };
  return { label: 'Sent', cls: '' };
}

function setButtonLoading(btn, loading, loadingLabel) {
  if (!btn) return;
  const labelEl = btn.querySelector('.btn-label');
  if (loading) {
    btn.dataset.origLabel = labelEl ? labelEl.textContent : btn.textContent;
    btn.disabled = true;
    const spinner = document.createElement('span');
    spinner.className = 'btn-spinner';
    spinner.setAttribute('aria-hidden', 'true');
    if (labelEl) {
      btn.insertBefore(spinner, labelEl);
      labelEl.textContent = loadingLabel;
    } else {
      btn.textContent = loadingLabel;
    }
  } else {
    btn.disabled = false;
    btn.querySelectorAll('.btn-spinner').forEach((el) => el.remove());
    if (labelEl && btn.dataset.origLabel) {
      labelEl.textContent = btn.dataset.origLabel;
    }
  }
}

function createAttachIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute(
    'd',
    'm21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48'
  );
  svg.appendChild(path);
  return svg;
}

// ---------------- Auth Flow ----------------

function showAuthView(sessionData) {
  state.authenticated = false;
  els.bootScreen.hidden = true;
  els.appView.hidden = true;
  els.authView.hidden = false;
  els.loginEmailGroup.hidden = !sessionData.requireEmail;
  els.loginEmail.required = Boolean(sessionData.requireEmail);

  if (!sessionData.authConfigured) {
    els.authConfigBanner.textContent =
      'Church Mail login is not set up yet. Please finish adding your password in the site settings.';
    els.authConfigBanner.hidden = false;
  } else {
    els.authConfigBanner.hidden = true;
  }

  els.authError.hidden = true;
  if (sessionData.requireEmail) {
    els.loginEmail.focus();
  } else {
    els.loginPassword.focus();
  }
}

function showAppView(sessionData) {
  state.authenticated = true;
  state.user = sessionData.user;
  state.defaultFrom = sessionData.defaultFrom || DEFAULT_FROM;
  state.allowedFrom =
    Array.isArray(sessionData.allowedFrom) && sessionData.allowedFrom.length > 0
      ? sessionData.allowedFrom
      : [state.defaultFrom];
  state.churchSiteUrl = sessionData.churchSiteUrl || '';
  state.emailLogoUrl = sessionData.emailLogoUrl || 'https://worldcommunitychurch.netlify.app/images/logo.png';

  els.bootScreen.hidden = true;
  els.authView.hidden = true;
  els.appView.hidden = false;
  const userText = sessionData.user?.email || extractEmail(state.defaultFrom);
  els.userLabel.textContent = userText;
  els.userLabel.title = userText;
  populateSenderOptions();
  syncSidebarInert();

  const params = new URLSearchParams(window.location.search);
  const urlFolder = params.get('folder');
  if (urlFolder === 'sent' || urlFolder === 'inbox') {
    state.folder = urlFolder;
  }
  updateFolderNavUI();
  loadInitialData();
}

function populateSenderOptions() {
  const senders = state.allowedFrom.length > 0 ? state.allowedFrom : [DEFAULT_FROM];
  if (senders.length <= 1) {
    els.composeFrom.hidden = true;
    els.composeFromSingle.hidden = false;
    els.composeFromSingle.value = senders[0];
    return;
  }
  els.composeFromSingle.hidden = true;
  els.composeFrom.hidden = false;
  els.composeFrom.innerHTML = '';
  for (const sender of senders) {
    const opt = document.createElement('option');
    opt.value = sender;
    opt.textContent = sender;
    els.composeFrom.appendChild(opt);
  }
}

async function handleLoginSubmit(event) {
  event.preventDefault();
  els.authError.hidden = true;

  const email = els.loginEmail.value.trim();
  const password = els.loginPassword.value;
  if (state.requireEmail && !email) {
    els.authError.textContent = 'Enter your email address.';
    els.authError.hidden = false;
    els.loginEmail.focus();
    return;
  }
  if (!password) {
    els.authError.textContent = 'Enter your password.';
    els.authError.hidden = false;
    els.loginPassword.focus();
    return;
  }

  setButtonLoading(els.loginSubmit, true, 'Signing in…');
  try {
    const result = await apiFetch('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    els.loginPassword.value = '';
    showAppView({ ...result, requireEmail: state.requireEmail });
  } catch (err) {
    els.authError.textContent = err.message;
    els.authError.hidden = false;
    els.authError.focus();
  } finally {
    setButtonLoading(els.loginSubmit, false);
  }
}

async function handleLogout() {
  try {
    await apiFetch('/api/admin/logout', { method: 'POST' });
  } catch {
    // Reset client state regardless.
  }
  state.inbox = { items: [], hasMore: false, nextCursor: null, loaded: false };
  state.sent = { items: [], hasMore: false, nextCursor: null, loaded: false };
  state.detailCache.clear();
  state.selectedId = null;
  state.selectedFolder = null;
  removeEmailIframe();
  els.detailArticle.hidden = true;
  els.detailEmpty.hidden = false;
  els.workspace.classList.remove('showing-detail');
  showToast('Signed out');
  const session = await apiFetch('/api/admin/session').catch(() => ({
    requireEmail: state.requireEmail,
    authConfigured: true,
  }));
  showAuthView(session);
}

// ---------------- Data Loading ----------------

async function loadInitialData() {
  renderSkeletonList();
  await Promise.all([
    loadFolder('inbox', { append: false, silent: false }),
    loadFolder('sent', { append: false, silent: true }),
  ]);
}

async function loadFolder(folder, { append = false, silent = false } = {}) {
  const bucket = state[folder];
  const cursor = append ? bucket.nextCursor : null;
  const qs = new URLSearchParams({ limit: '25' });
  if (cursor) qs.set('after', cursor);

  if (folder === state.folder && !silent) {
    els.listError.hidden = true;
    els.refreshBtn.classList.add('is-spinning');
    if (!append && !bucket.loaded) {
      renderSkeletonList();
    }
  }

  try {
    const res = await apiFetch(`/api/admin/${folder}?${qs.toString()}`);
    const items = Array.isArray(res?.data) ? res.data : [];
    if (append) {
      const seen = new Set(bucket.items.map((x) => x.id));
      for (const item of items) {
        if (!seen.has(item.id)) bucket.items.push(item);
      }
    } else {
      bucket.items = items;
    }
    bucket.hasMore = Boolean(res?.has_more);
    bucket.nextCursor = items.length > 0 ? items[items.length - 1].id : bucket.nextCursor;
    bucket.loaded = true;
    state.lastSyncedAt = new Date();
    updateCounts();

    if (folder === state.folder) {
      renderMessageList();
    }
  } catch (err) {
    if (err.status === 401) {
      handleUnauthorized();
      return;
    }
    if (folder === state.folder && !silent) {
      els.listError.textContent = err.message;
      els.listError.hidden = false;
      if (!bucket.loaded) {
        els.messageList.innerHTML = '';
        els.listEmpty.hidden = true;
      }
    }
  } finally {
    if (folder === state.folder && !silent) {
      els.refreshBtn.classList.remove('is-spinning');
    }
  }
}

function handleUnauthorized() {
  showToast('Please sign in again.', true);
  apiFetch('/api/admin/session')
    .then((session) => showAuthView(session))
    .catch(() => showAuthView({ requireEmail: state.requireEmail, authConfigured: true }));
}

function updateCounts() {
  const unreadCount = state.inbox.items.filter((m) => !state.readIds.has(m.id)).length;
  if (unreadCount > 0) {
    els.inboxBadge.textContent = numberFmt.format(unreadCount);
    els.inboxBadge.hidden = false;
  } else {
    els.inboxBadge.hidden = true;
  }
  els.sentCount.textContent =
    state.sent.items.length > 0 ? numberFmt.format(state.sent.items.length) : '';
  els.syncStatus.textContent = state.lastSyncedAt
    ? `Updated ${shortTimeFmt.format(state.lastSyncedAt)}`
    : '';
}

function updateFolderNavUI() {
  for (const btn of els.folderLinks) {
    const active = btn.dataset.folder === state.folder;
    btn.classList.toggle('is-active', active);
    if (active) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  }
  els.folderHeading.textContent = state.folder === 'inbox' ? 'Inbox' : 'Sent';
  els.mobileBackLabel.textContent = state.folder === 'inbox' ? 'Inbox' : 'Sent';
}

function getVisibleMessages() {
  const items = state[state.folder].items;
  const q = state.searchQuery.trim().toLowerCase();
  if (!q) return items;
  return items.filter((msg) =>
    [msg.subject || '', msg.from || '', formatAddressList(msg.to), formatAddressList(msg.cc)]
      .join(' ')
      .toLowerCase()
      .includes(q)
  );
}

function renderSkeletonList() {
  els.messageList.innerHTML = '';
  els.listEmpty.hidden = true;
  els.listPagination.hidden = true;
  for (let i = 0; i < 6; i += 1) {
    const li = document.createElement('li');
    li.className = 'skeleton-row';
    li.setAttribute('aria-hidden', 'true');
    const a = document.createElement('div');
    a.className = 'skeleton-bar';
    a.style.width = `${55 + ((i * 11) % 30)}%`;
    const b = document.createElement('div');
    b.className = 'skeleton-bar';
    b.style.width = `${72 + ((i * 7) % 24)}%`;
    li.append(a, b);
    els.messageList.appendChild(li);
  }
}

function renderMessageList() {
  const visible = getVisibleMessages();
  els.messageList.innerHTML = '';

  if (visible.length === 0) {
    els.listEmpty.innerHTML = '';
    const h = document.createElement('h3');
    const p = document.createElement('p');
    if (state.searchQuery.trim()) {
      h.textContent = 'No matching emails';
      p.textContent = 'Try searching for another name or subject.';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-outline-navy btn-sm';
      btn.textContent = 'Clear search';
      btn.addEventListener('click', () => {
        state.searchQuery = '';
        els.searchInput.value = '';
        renderMessageList();
        els.searchInput.focus();
      });
      els.listEmpty.append(h, p, btn);
    } else if (state.folder === 'inbox') {
      h.textContent = 'No emails yet';
      p.textContent = 'Emails sent to office@worldcommunitychurch.com will show up here.';
      els.listEmpty.append(h, p);
    } else {
      h.textContent = 'No sent emails yet';
      p.textContent = 'Emails you send from Church Mail will appear here.';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-gold btn-sm';
      btn.textContent = 'Compose email';
      btn.addEventListener('click', () => openCompose());
      els.listEmpty.append(h, p, btn);
    }
    els.listEmpty.hidden = false;
  } else {
    els.listEmpty.hidden = true;
    const frag = document.createDocumentFragment();
    for (const msg of visible) {
      const li = document.createElement('li');
      li.className = 'message-item';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'message-row';
      btn.dataset.id = msg.id;

      const isSelected = state.selectedId === msg.id && state.selectedFolder === state.folder;
      const isUnread = state.folder === 'inbox' && !state.readIds.has(msg.id);
      if (isSelected) btn.classList.add('is-selected');
      if (isUnread) btn.classList.add('is-unread');

      const top = document.createElement('div');
      top.className = 'row-top';

      const party = document.createElement('span');
      party.className = 'row-party';
      party.setAttribute('translate', 'no');
      party.textContent =
        state.folder === 'inbox'
          ? displaySenderName(msg.from)
          : formatAddressList(msg.to) || '(No recipient)';

      const date = document.createElement('span');
      date.className = 'row-date';
      date.textContent = formatListDate(msg.created_at);
      top.append(party, date);

      const subject = document.createElement('div');
      subject.className = 'row-subject';
      subject.textContent = msg.subject || '(No subject)';

      const bottom = document.createElement('div');
      bottom.className = 'row-bottom';

      const sub = document.createElement('span');
      sub.className = 'row-sub';
      sub.setAttribute('translate', 'no');
      sub.textContent =
        state.folder === 'inbox'
          ? `To: ${formatAddressList(msg.to)}`
          : `From: ${displaySenderName(msg.from)}`;
      bottom.appendChild(sub);

      if (state.folder === 'sent' && msg.last_event) {
        const meta = statusPillMeta(msg.last_event);
        if (meta) {
          const pill = document.createElement('span');
          pill.className = `pill ${meta.cls}`;
          pill.textContent = meta.label;
          bottom.appendChild(pill);
        }
      }

      if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
        const iconWrap = document.createElement('span');
        iconWrap.className = 'row-attach';
        iconWrap.setAttribute('title', `${msg.attachments.length} attachment(s)`);
        iconWrap.appendChild(createAttachIcon());
        bottom.appendChild(iconWrap);
      }

      btn.append(top, subject, bottom);
      btn.addEventListener('click', () => openMessage(state.folder, msg.id));
      li.appendChild(btn);
      frag.appendChild(li);
    }
    els.messageList.appendChild(frag);
  }

  const bucket = state[state.folder];
  els.listPagination.hidden = !bucket.hasMore || Boolean(state.searchQuery.trim());
}

// ---------------- Reading Pane ----------------

async function openMessage(folder, id) {
  state.selectedFolder = folder;
  state.selectedId = id;
  state.showRemoteImages = false;

  if (folder === 'inbox' && !state.readIds.has(id)) {
    state.readIds.add(id);
    saveReadIds();
    updateCounts();
  }

  renderMessageList();
  els.detailEmpty.hidden = true;
  els.detailArticle.hidden = false;
  els.detailError.hidden = true;
  els.workspace.classList.add('showing-detail');

  const summary = state[folder].items.find((m) => m.id === id);
  if (summary) populateHeaderFields(folder, summary);

  const cacheKey = `${folder}:${id}`;
  if (state.detailCache.has(cacheKey)) {
    renderEmailDetail(folder, state.detailCache.get(cacheKey));
    return;
  }

  els.detailLoading.hidden = false;
  els.detailBodyWrap.hidden = true;
  removeEmailIframe();
  els.detailAttachments.hidden = true;
  els.remoteImagesBar.hidden = true;

  try {
    const res = await apiFetch(
      `/api/admin/email?folder=${encodeURIComponent(folder)}&id=${encodeURIComponent(id)}`
    );
    const email = res?.email;
    if (!email) throw new Error('Could not open this message.');
    state.detailCache.set(cacheKey, email);
    if (state.selectedId !== id || state.selectedFolder !== folder) return;
    renderEmailDetail(folder, email);
  } catch (err) {
    if (err.status === 401) {
      handleUnauthorized();
      return;
    }
    if (state.selectedId !== id || state.selectedFolder !== folder) return;
    els.detailLoading.hidden = true;
    els.detailError.textContent = err.message;
    els.detailError.hidden = false;
  }
}

function populateHeaderFields(folder, email) {
  els.detailSubject.textContent = email.subject || '(No subject)';
  els.detailFrom.textContent = email.from || '';
  els.detailTo.textContent = formatAddressList(email.to);
  els.detailDate.textContent = formatFullDate(email.created_at);

  const ccText = formatAddressList(email.cc);
  els.detailCcRow.hidden = !ccText;
  els.detailCc.textContent = ccText;

  const replyToText = formatAddressList(email.reply_to);
  els.detailReplyToRow.hidden = !replyToText;
  els.detailReplyTo.textContent = replyToText;

  if (folder === 'sent' && email.last_event) {
    const meta = statusPillMeta(email.last_event);
    if (meta) {
      els.detailStatusPill.textContent = meta.label;
      els.detailStatusPill.className = `pill ${meta.cls}`;
      els.detailStatusPill.hidden = false;
    } else {
      els.detailStatusPill.hidden = true;
    }
  } else {
    els.detailStatusPill.hidden = true;
  }
}

function renderEmailDetail(folder, email) {
  els.detailLoading.hidden = true;
  els.detailError.hidden = true;
  els.detailBodyWrap.hidden = false;
  populateHeaderFields(folder, email);

  renderBodyContent(email);

  const atts = Array.isArray(email.attachments) ? email.attachments : [];
  els.attachmentsList.innerHTML = '';
  if (atts.length > 0 && folder === 'inbox') {
    for (const att of atts) {
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.className = 'attachment-chip';
      link.href = `/api/admin/attachment?emailId=${encodeURIComponent(email.id)}&attachmentId=${encodeURIComponent(att.id)}`;
      link.setAttribute('download', att.filename || 'attachment');
      link.appendChild(createAttachIcon());

      const name = document.createElement('span');
      name.className = 'attachment-name';
      name.textContent = att.filename || 'attachment';
      link.appendChild(name);

      if (typeof att.size === 'number') {
        const size = document.createElement('span');
        size.className = 'attachment-size';
        size.textContent = formatBytes(att.size);
        link.appendChild(size);
      }

      li.appendChild(link);
      els.attachmentsList.appendChild(li);
    }
    els.detailAttachments.hidden = false;
  } else {
    els.detailAttachments.hidden = true;
  }
}

function buildSandboxedEmailHtml(rawHtml, allowRemoteImages) {
  const imgSrc = allowRemoteImages ? 'https: http: data:' : 'data:';
  const csp = `default-src 'none'; style-src 'unsafe-inline'; img-src ${imgSrc}; font-src data:;`;
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<base target="_blank" rel="noopener noreferrer">
<style>
  html { width: 100%; -webkit-text-size-adjust: 100%; }
  html, body {
    margin: 0;
    padding: 0;
    background: #FFFFFF;
    color: #2B2A28;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    font-size: 15px;
    line-height: 1.55;
    overflow-wrap: break-word;
  }
  body { padding: 18px 20px 28px; }
  img { max-width: 100%; height: auto; }
  a { color: #16233B; }
  blockquote {
    margin: 12px 0;
    padding-left: 12px;
    border-left: 3px solid #EDE6D6;
    color: #55524A;
  }
</style>
</head>
<body>${rawHtml}</body>
</html>`;
}

function hasExternalImages(rawHtml) {
  const html = String(rawHtml || '');
  return (
    /<img\b[^>]*\bsrc\s*=\s*["']?https?:/i.test(html) ||
    /\burl\(\s*["']?https?:/i.test(html) ||
    /\bbackground\s*=\s*["']?https?:/i.test(html)
  );
}

function removeEmailIframe() {
  const existing = els.detailBodyWrap.querySelector('.detail-iframe');
  if (existing) existing.remove();
}

function renderBodyContent(email) {
  const hasHtml = Boolean(email.html && String(email.html).trim());
  removeEmailIframe();

  if (hasHtml) {
    // Allow church logo automatically inside Sent messages while still blocking external images on Inbox mail.
    const allowImages = state.showRemoteImages || state.selectedFolder === 'sent';
    const blocked = !allowImages && hasExternalImages(email.html);
    els.remoteImagesBar.hidden = !blocked;
    els.detailText.hidden = true;
    const iframe = document.createElement('iframe');
    iframe.className = 'detail-iframe';
    iframe.title = 'Email message';
    iframe.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.srcdoc = buildSandboxedEmailHtml(email.html, allowImages);
    els.detailBodyWrap.insertBefore(iframe, els.detailText);
  } else {
    els.remoteImagesBar.hidden = true;
    els.detailText.hidden = false;
    els.detailText.textContent = email.text ? String(email.text) : '(Empty message)';
  }
}

// ---------------- Church Template Preview (client preview matches server) ----------------

function buildChurchPreviewHtml({ innerHtml, subject, fromAddress }) {
  const safeSubject = escapeHtml(subject || 'World Community Church');
  const replyEmail = escapeHtml(extractEmail(fromAddress) || 'office@worldcommunitychurch.com');
  const logoSrc = `${window.location.origin}/images/logo.png`;
  const logoHtml = `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFFFFF;border-radius:6px;"><tr><td style="padding:5px 8px;"><img src="${escapeHtml(logoSrc)}" width="68" height="46" alt="World Community Church" style="display:block;width:68px;height:46px;border:0;outline:none;text-decoration:none;"></td></tr></table>`;
  const siteLinkHtml = state.churchSiteUrl
    ? ` &nbsp;|&nbsp; <a href="${escapeHtml(state.churchSiteUrl)}" style="color:#16233B;text-decoration:underline;">Website</a>`
    : '';
  const csp = `default-src 'none'; style-src 'unsafe-inline'; img-src ${window.location.origin} https: data:; font-src data:;`;

  return `<!DOCTYPE html>
<html lang="en" style="background-color:#FBF9F4;">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <title>${safeSubject}</title>
</head>
<body style="margin:0;padding:0;background-color:#FBF9F4;color:#2B2A28;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FBF9F4;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#FFFFFF;border:1px solid #E5DEC9;border-radius:6px;overflow:hidden;">
          <tr>
            <td style="background-color:#16233B;padding:22px 26px;border-bottom:4px solid #C89B3C;">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="padding-right:14px;vertical-align:middle;">${logoHtml}</td>
                  <td style="vertical-align:middle;">
                    <div style="font-family:Georgia,'Times New Roman',serif;font-size:20px;font-weight:600;color:#FFFFFF;line-height:1.2;">World Community Church</div>
                    <div style="font-size:13px;color:#E4C77E;margin-top:2px;">Tantra Hills, Accra</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 26px 22px;font-size:15px;line-height:1.65;color:#2B2A28;word-break:break-word;">
              ${innerHtml || '<p style="margin:0;color:#55524A;">(Your message will appear here)</p>'}
            </td>
          </tr>
          <tr>
            <td style="background-color:#F4EFE4;padding:18px 26px;border-top:1px solid #E5DEC9;font-size:12.5px;line-height:1.6;color:#55524A;">
              <div style="font-family:Georgia,'Times New Roman',serif;font-size:14px;font-weight:600;color:#16233B;margin-bottom:3px;">World Community Church International</div>
              <div>Sundays 9:30 AM to 11:30 AM &nbsp;|&nbsp; Tantra Hills, Accra</div>
              <div style="margin-top:6px;">
                <a href="mailto:${replyEmail}" style="color:#16233B;text-decoration:underline;">${replyEmail}</a>${siteLinkHtml}
                &nbsp;|&nbsp; <a href="https://www.facebook.com/Thecommunitychurchgh" style="color:#16233B;text-decoration:underline;">Facebook</a>
                &nbsp;|&nbsp; <a href="https://youtube.com/@communitychurchmorningdew?si=GlodXVKP_t8NCVGb" style="color:#16233B;text-decoration:underline;">YouTube</a>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// ---------------- Compose / Reply / Forward ----------------

function setEditorPlainQuoted(prefix, headerLine, originalText) {
  els.composeEditor.innerHTML = '';
  const lead = document.createElement('p');
  lead.appendChild(document.createElement('br'));
  const spacer = document.createElement('p');
  spacer.appendChild(document.createElement('br'));
  const meta = document.createElement('p');
  meta.textContent = headerLine;
  const quote = document.createElement('blockquote');
  const lines = String(originalText || '').replace(/\r\n/g, '\n').split('\n');
  lines.forEach((line, idx) => {
    if (idx > 0) quote.appendChild(document.createElement('br'));
    quote.appendChild(document.createTextNode(line));
  });
  if (prefix) {
    const p = document.createElement('p');
    p.textContent = prefix;
    els.composeEditor.append(lead, p, meta, quote);
  } else {
    els.composeEditor.append(lead, spacer, meta, quote);
  }
}

function getEditorTextAndHtml() {
  const html = sanitizeRichHtml(els.composeEditor.innerHTML);
  const text = (els.composeEditor.innerText || els.composeEditor.textContent || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { html, text };
}

function placeCaretAtStart(el) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.setStart(el, 0);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function openCompose(mode = 'new') {
  state.lastTriggerEl = document.activeElement;
  els.composeError.hidden = true;
  els.linkBar.hidden = true;
  els.composeFilesInput.value = '';
  state.composeFiles = [];
  state.composeReplyMeta = null;
  state.composeDirty = false;
  state.savedRange = null;
  renderComposeFiles();

  els.composeTo.value = '';
  els.composeCc.value = '';
  els.composeBcc.value = '';
  els.composeReplyTo.value = '';
  els.composeSubject.value = '';
  els.composeEditor.innerHTML = '';
  els.extraRecipients.hidden = true;
  els.toggleExtraRecipients.setAttribute('aria-expanded', 'false');

  const currentEmail =
    state.selectedFolder && state.selectedId
      ? state.detailCache.get(`${state.selectedFolder}:${state.selectedId}`)
      : null;

  if (mode === 'reply' && currentEmail) {
    els.composeTitle.textContent = 'Reply';
    const replyTarget =
      state.selectedFolder === 'inbox'
        ? extractEmail(formatAddressList(currentEmail.reply_to) || currentEmail.from)
        : extractEmail(formatAddressList(currentEmail.to).split(',')[0] || '');
    els.composeTo.value = replyTarget;
    const origSubj = String(currentEmail.subject || '').replace(/^Re:\s*/i, '');
    els.composeSubject.value = `Re: ${origSubj}`;
    setEditorPlainQuoted(
      '',
      `On ${formatFullDate(currentEmail.created_at)}, ${currentEmail.from || ''} wrote:`,
      currentEmail.text || stripHtmlTags(currentEmail.html) || ''
    );
    if (currentEmail.message_id) {
      const existingRefs = currentEmail.headers?.references || '';
      state.composeReplyMeta = {
        inReplyTo: currentEmail.message_id,
        references: existingRefs ? `${existingRefs} ${currentEmail.message_id}` : currentEmail.message_id,
      };
    }
  } else if (mode === 'forward' && currentEmail) {
    els.composeTitle.textContent = 'Forward';
    const origSubj = String(currentEmail.subject || '').replace(/^Fwd:\s*/i, '');
    els.composeSubject.value = `Fwd: ${origSubj}`;
    setEditorPlainQuoted(
      '',
      `Forwarded message from ${currentEmail.from || ''} (${formatFullDate(currentEmail.created_at)})`,
      currentEmail.text || stripHtmlTags(currentEmail.html) || ''
    );
  } else {
    els.composeTitle.textContent = 'New message';
  }

  if (typeof els.composeDialog.showModal === 'function') {
    els.composeDialog.showModal();
  } else {
    els.composeDialog.setAttribute('open', '');
  }

  if (mode === 'reply') {
    els.composeEditor.focus();
    placeCaretAtStart(els.composeEditor);
    els.composeEditor.scrollTop = 0;
    requestAnimationFrame(() => {
      els.composeEditor.scrollTop = 0;
    });
  } else {
    els.composeTo.focus();
  }
}

function closeCompose(force = false) {
  if (!force && state.composeDirty && !state.sending) {
    if (!window.confirm('Discard this draft?')) return;
  }
  state.composeDirty = false;
  els.linkBar.hidden = true;
  if (typeof els.composeDialog.close === 'function') {
    els.composeDialog.close();
  } else {
    els.composeDialog.removeAttribute('open');
  }
  if (state.lastTriggerEl && typeof state.lastTriggerEl.focus === 'function') {
    state.lastTriggerEl.focus();
  }
}

function updateToolbarStates() {
  for (const btn of els.fmtButtons) {
    const cmd = btn.dataset.cmd;
    if (cmd === 'removeFormat') continue;
    let active = false;
    try {
      active = document.queryCommandState(cmd);
    } catch {
      active = false;
    }
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
}

function execFormatCommand(cmd) {
  els.composeEditor.focus();
  try {
    document.execCommand(cmd, false, null);
  } catch {
    // Ignore unsupported formatting commands in older browsers.
  }
  state.composeDirty = true;
  updateToolbarStates();
}

function openLinkBar() {
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0) {
    state.savedRange = sel.getRangeAt(0).cloneRange();
  }
  els.linkUrlInput.value = 'https://';
  els.linkBar.hidden = false;
  els.linkUrlInput.focus();
  els.linkUrlInput.setSelectionRange(els.linkUrlInput.value.length, els.linkUrlInput.value.length);
}

function applyLink() {
  let url = els.linkUrlInput.value.trim();
  if (!url || url === 'https://') {
    els.linkBar.hidden = true;
    els.composeEditor.focus();
    return;
  }
  if (!/^(https?:\/\/|mailto:)/i.test(url)) {
    url = `https://${url}`;
  }
  els.linkBar.hidden = true;
  els.composeEditor.focus();
  if (state.savedRange) {
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(state.savedRange);
    }
  }
  const sel = window.getSelection();
  if (sel && sel.isCollapsed) {
    const a = document.createElement('a');
    a.href = url;
    a.textContent = url;
    const range = sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
    if (range) {
      range.insertNode(a);
      range.setStartAfter(a);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  } else {
    document.execCommand('createLink', false, url);
  }
  state.composeDirty = true;
}

function openTemplatePreview() {
  const { html } = getEditorTextAndHtml();
  const from = !els.composeFrom.hidden ? els.composeFrom.value : state.defaultFrom;
  const subject = els.composeSubject.value.trim();

  els.previewBody.innerHTML = '';
  const iframe = document.createElement('iframe');
  iframe.className = 'preview-iframe';
  iframe.title = 'Church email template preview';
  iframe.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.srcdoc = buildChurchPreviewHtml({ innerHtml: html, subject, fromAddress: from });
  els.previewBody.appendChild(iframe);
  els.previewDialog.showModal();
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma === -1 ? result : result.slice(comma + 1));
    };
    reader.onerror = () => reject(new Error(`Could not attach ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

async function addFiles(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  els.composeError.hidden = true;
  let total = state.composeFiles.reduce((sum, f) => sum + f.size, 0);

  for (const file of files) {
    if (state.composeFiles.length >= MAX_ATTACH_COUNT) {
      els.composeError.textContent = `You can attach up to ${MAX_ATTACH_COUNT} files per email.`;
      els.composeError.hidden = false;
      break;
    }
    if (total + file.size > MAX_ATTACH_BYTES) {
      els.composeError.textContent = 'Please keep total attachments under 3 MB.';
      els.composeError.hidden = false;
      break;
    }
    try {
      const content = await readFileAsBase64(file);
      state.composeFiles.push({
        filename: file.name,
        contentType: file.type || 'application/octet-stream',
        size: file.size,
        content,
      });
      total += file.size;
      state.composeDirty = true;
    } catch (err) {
      els.composeError.textContent = err.message;
      els.composeError.hidden = false;
    }
  }
  renderComposeFiles();
}

function renderComposeFiles() {
  els.composeFileList.innerHTML = '';
  const totalBytes = state.composeFiles.reduce((sum, f) => sum + f.size, 0);
  if (state.composeFiles.length === 0) {
    els.composeFileList.hidden = true;
    els.attachSizeNote.textContent = 'Up to 3 MB';
    return;
  }

  els.attachSizeNote.textContent = `${formatBytes(totalBytes)} of 3 MB`;
  state.composeFiles.forEach((file, idx) => {
    const li = document.createElement('li');
    li.className = 'file-pill';
    const label = document.createElement('span');
    label.textContent = `${file.filename} (${formatBytes(file.size)})`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove ${file.filename}`);
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      state.composeFiles.splice(idx, 1);
      renderComposeFiles();
    });
    li.append(label, remove);
    els.composeFileList.appendChild(li);
  });
  els.composeFileList.hidden = false;
}

async function handleComposeSubmit(event) {
  event.preventDefault();
  if (state.sending) return;
  els.composeError.hidden = true;

  const from = !els.composeFrom.hidden ? els.composeFrom.value : state.defaultFrom;
  const to = els.composeTo.value.trim();
  const cc = els.composeCc.value.trim();
  const bcc = els.composeBcc.value.trim();
  const replyTo = els.composeReplyTo.value.trim();
  const subject = els.composeSubject.value.trim();
  const { html, text } = getEditorTextAndHtml();

  if (!to) {
    els.composeError.textContent = 'Enter at least one recipient email address.';
    els.composeError.hidden = false;
    els.composeTo.focus();
    return;
  }
  if (!subject) {
    els.composeError.textContent = 'Enter a subject line.';
    els.composeError.hidden = false;
    els.composeSubject.focus();
    return;
  }
  if (!text) {
    els.composeError.textContent = 'Write a message before sending.';
    els.composeError.hidden = false;
    els.composeEditor.focus();
    return;
  }

  state.sending = true;
  setButtonLoading(els.composeSendBtn, true, 'Sending…');
  try {
    await apiFetch('/api/admin/send', {
      method: 'POST',
      body: JSON.stringify({
        from,
        to,
        cc,
        bcc,
        replyTo,
        subject,
        html,
        text,
        inReplyTo: state.composeReplyMeta?.inReplyTo || undefined,
        references: state.composeReplyMeta?.references || undefined,
        attachments: state.composeFiles.map((f) => ({
          filename: f.filename,
          content: f.content,
          contentType: f.contentType,
        })),
      }),
    });

    closeCompose(true);
    showToast('Email sent');
    await loadFolder('sent', { append: false, silent: false });
  } catch (err) {
    if (err.status === 401) {
      closeCompose(true);
      handleUnauthorized();
      return;
    }
    els.composeError.textContent = err.message;
    els.composeError.hidden = false;
    els.composeError.focus();
  } finally {
    state.sending = false;
    setButtonLoading(els.composeSendBtn, false);
  }
}

// ---------------- Navigation & Sidebar Helpers ----------------

function switchFolder(folder) {
  if (folder !== 'inbox' && folder !== 'sent') return;
  state.folder = folder;
  state.searchQuery = '';
  els.searchInput.value = '';
  els.listError.hidden = true;
  els.workspace.classList.remove('showing-detail');
  if (state.selectedFolder !== folder) {
    state.selectedId = null;
    state.selectedFolder = null;
    removeEmailIframe();
    els.detailArticle.hidden = true;
    els.detailEmpty.hidden = false;
  }
  updateFolderNavUI();
  closeMobileSidebar();

  const url = new URL(window.location.href);
  url.searchParams.set('folder', folder);
  window.history.replaceState(null, '', url);

  if (state[folder].loaded) {
    renderMessageList();
  } else {
    loadFolder(folder, { append: false, silent: false });
  }
}

function syncSidebarInert() {
  const isMobile = window.innerWidth <= 860;
  els.sidebar.inert = isMobile && !els.sidebar.classList.contains('is-open');
}

function openMobileSidebar() {
  els.sidebar.classList.add('is-open');
  els.sidebar.inert = false;
  els.sidebarBackdrop.hidden = false;
  els.mobileMenuBtn.setAttribute('aria-expanded', 'true');
  els.sidebarClose.focus();
}

function closeMobileSidebar() {
  els.sidebar.classList.remove('is-open');
  els.sidebarBackdrop.hidden = true;
  els.mobileMenuBtn.setAttribute('aria-expanded', 'false');
  syncSidebarInert();
}

function moveSelection(delta) {
  const visible = getVisibleMessages();
  if (visible.length === 0) return;
  const idx = visible.findIndex((m) => m.id === state.selectedId && state.selectedFolder === state.folder);
  const nextIdx = idx === -1
    ? (delta > 0 ? 0 : visible.length - 1)
    : Math.min(Math.max(idx + delta, 0), visible.length - 1);
  openMessage(state.folder, visible[nextIdx].id);
  const btn = els.messageList.querySelector(`[data-id="${visible[nextIdx].id}"]`);
  if (btn) btn.scrollIntoView({ block: 'nearest' });
}

// ---------------- Wire Events ----------------

window.addEventListener('resize', syncSidebarInert);
els.loginForm.addEventListener('submit', handleLoginSubmit);
els.togglePassword.addEventListener('click', () => {
  const isPwd = els.loginPassword.type === 'password';
  els.loginPassword.type = isPwd ? 'text' : 'password';
  els.togglePassword.setAttribute('aria-label', isPwd ? 'Hide password' : 'Show password');
  els.togglePassword.setAttribute('aria-pressed', String(isPwd));
});

els.composeBtn.addEventListener('click', () => {
  closeMobileSidebar();
  openCompose('new');
});
els.mobileComposeBtn.addEventListener('click', () => openCompose('new'));
els.emptyComposeBtn.addEventListener('click', () => openCompose('new'));
els.logoutBtn.addEventListener('click', handleLogout);

for (const btn of els.folderLinks) {
  btn.addEventListener('click', () => switchFolder(btn.dataset.folder));
}

els.mobileMenuBtn.addEventListener('click', openMobileSidebar);
els.sidebarClose.addEventListener('click', closeMobileSidebar);
els.sidebarBackdrop.addEventListener('click', closeMobileSidebar);
els.mobileBackBtn.addEventListener('click', () => els.workspace.classList.remove('showing-detail'));

els.refreshBtn.addEventListener('click', () => loadFolder(state.folder, { append: false }));
els.loadMoreBtn.addEventListener('click', () => loadFolder(state.folder, { append: true }));
els.searchInput.addEventListener('input', () => {
  state.searchQuery = els.searchInput.value;
  renderMessageList();
});

els.replyBtn.addEventListener('click', () => openCompose('reply'));
els.forwardBtn.addEventListener('click', () => openCompose('forward'));
els.loadImagesBtn.addEventListener('click', () => {
  state.showRemoteImages = true;
  const email = state.detailCache.get(`${state.selectedFolder}:${state.selectedId}`);
  if (email) renderBodyContent(email);
});

// Formatting toolbar events
for (const btn of els.fmtButtons) {
  btn.addEventListener('mousedown', (e) => e.preventDefault()); // Keep editor text selection intact.
  btn.addEventListener('click', () => execFormatCommand(btn.dataset.cmd));
}
els.fmtLinkBtn.addEventListener('mousedown', (e) => e.preventDefault());
els.fmtLinkBtn.addEventListener('click', openLinkBar);
els.linkApplyBtn.addEventListener('click', applyLink);
els.linkCancelBtn.addEventListener('click', () => {
  els.linkBar.hidden = true;
  els.composeEditor.focus();
});
els.linkUrlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    applyLink();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    els.linkBar.hidden = true;
    els.composeEditor.focus();
  }
});

// Sanitize pasted content cleanly without ever blocking paste.
els.composeEditor.addEventListener('paste', (e) => {
  e.preventDefault();
  const html = e.clipboardData?.getData('text/html');
  const plain = e.clipboardData?.getData('text/plain') || '';
  if (html) {
    document.execCommand('insertHTML', false, sanitizeRichHtml(html));
  } else {
    document.execCommand('insertText', false, plain);
  }
  state.composeDirty = true;
});
els.composeEditor.addEventListener('keyup', updateToolbarStates);
els.composeEditor.addEventListener('mouseup', updateToolbarStates);
els.composeEditor.addEventListener('input', () => {
  state.composeDirty = true;
  if (!els.composeEditor.textContent.trim() && !els.composeEditor.querySelector('br, li')) {
    els.composeEditor.innerHTML = '';
  }
});

// Compose dialog & drag-and-drop attachments
els.composeForm.addEventListener('submit', handleComposeSubmit);
els.composeCloseBtn.addEventListener('click', () => closeCompose(false));
els.composeDiscardBtn.addEventListener('click', () => closeCompose(false));
els.previewBtn.addEventListener('click', openTemplatePreview);
els.previewCloseBtn.addEventListener('click', () => els.previewDialog.close());
els.previewDoneBtn.addEventListener('click', () => els.previewDialog.close());

els.composeDialog.addEventListener('cancel', (e) => {
  if (state.composeDirty && !state.sending) {
    e.preventDefault();
    closeCompose(false);
  }
});
els.composeForm.addEventListener('input', () => {
  state.composeDirty = true;
});
els.composeForm.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    e.preventDefault();
    els.composeForm.requestSubmit();
  }
});
els.toggleExtraRecipients.addEventListener('click', () => {
  const open = els.extraRecipients.hidden;
  els.extraRecipients.hidden = !open;
  els.toggleExtraRecipients.setAttribute('aria-expanded', String(open));
  if (open) els.composeCc.focus();
});
els.attachBtn.addEventListener('click', () => els.composeFilesInput.click());
els.composeFilesInput.addEventListener('change', (e) => {
  addFiles(e.target.files);
  e.target.value = '';
});

let dragCounter = 0;
els.composeDropzone.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
  dragCounter += 1;
  els.composeDropHint.hidden = false;
});
els.composeDropzone.addEventListener('dragover', (e) => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
});
els.composeDropzone.addEventListener('dragleave', () => {
  dragCounter = Math.max(0, dragCounter - 1);
  if (dragCounter === 0) els.composeDropHint.hidden = true;
});
els.composeDropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dragCounter = 0;
  els.composeDropHint.hidden = true;
  addFiles(e.dataTransfer?.files);
});

window.addEventListener('beforeunload', (e) => {
  if (els.composeDialog.open && state.composeDirty) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// Subtle silent keyboard shortcuts for fast navigation
document.addEventListener('keydown', (e) => {
  if (!state.authenticated) return;
  if (els.composeDialog.open || els.previewDialog.open) return;

  const tag = (e.target?.tagName || '').toLowerCase();
  const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable;

  if (e.key === 'Escape') {
    if (els.sidebar.classList.contains('is-open')) {
      closeMobileSidebar();
    } else if (state.searchQuery) {
      state.searchQuery = '';
      els.searchInput.value = '';
      renderMessageList();
    }
    return;
  }

  if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'c') {
    e.preventDefault();
    openCompose('new');
  } else if (e.key === 'r') {
    e.preventDefault();
    loadFolder(state.folder, { append: false });
  } else if (e.key === '/') {
    e.preventDefault();
    els.searchInput.focus();
  } else if (e.key === 'j') {
    e.preventDefault();
    moveSelection(1);
  } else if (e.key === 'k') {
    e.preventDefault();
    moveSelection(-1);
  } else if (e.key === 'a' && state.selectedId) {
    e.preventDefault();
    openCompose('reply');
  }
});

// Boot
async function boot() {
  try {
    const session = await apiFetch('/api/admin/session');
    state.requireEmail = Boolean(session.requireEmail);
    state.authConfigured = Boolean(session.authConfigured);
    if (session.authenticated) {
      showAppView(session);
    } else {
      showAuthView(session);
    }
  } catch {
    showAuthView({ requireEmail: false, authConfigured: false });
    els.authError.textContent = 'Could not connect to Church Mail right now. Please try again.';
    els.authError.hidden = false;
  }
}

boot();
