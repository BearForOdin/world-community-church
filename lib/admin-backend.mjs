import crypto from 'node:crypto';

const RESEND_API_BASE = 'https://api.resend.com';
const DEFAULT_FROM_ADDRESS = 'World Community Church <office@worldcommunitychurch.com>';
const DEFAULT_EMAIL_LOGO_URL = 'https://worldcommunitychurch.netlify.app/images/logo.png';
const SESSION_COOKIE_NAME = 'wcc_admin_session';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTACHMENTS = 10;
const MAX_TOTAL_ATTACHMENT_BYTES = 3 * 1024 * 1024; // Fits serverless payload caps after base64
const MAX_REQUEST_BYTES = 5 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 12_000;
const WEBHOOK_TOLERANCE_SECONDS = 300;
const DEFAULT_SESSION_TTL_HOURS = 12;

// Process-scoped fallback key for local dev only when SESSION_SECRET is unset outside production.
const ephemeralDevSecret = crypto.randomBytes(32).toString('hex');
// Process-scoped salt for hashing plaintext ADMIN_PASSWORD before timing-safe comparison.
const runtimePasswordSalt = crypto.randomBytes(16);

// Sliding-window failed login attempts keyed by client IP.
const loginAttempts = new Map();

function securityHeaders(extra = {}) {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Robots-Tag': 'noindex, nofollow',
    'Cache-Control': 'no-store',
    ...extra,
  };
}

function jsonResponse(status, payload, extraHeaders = {}) {
  return {
    status,
    headers: securityHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    }),
    body: JSON.stringify(payload),
  };
}

function isProductionEnv(env) {
  return (
    env.NODE_ENV === 'production' ||
    Boolean(env.NETLIFY) ||
    Boolean(env.VERCEL) ||
    Boolean(env.AWS_LAMBDA_FUNCTION_NAME)
  );
}

export function getConfig(env = process.env) {
  const apiBase = (env.RESEND_API_BASE_URL || RESEND_API_BASE).replace(/\/+$/, '');
  const apiKey = (env.RESEND_API_KEY || '').trim();
  const adminEmail = (env.ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPasswordHash = (env.ADMIN_PASSWORD_HASH || '').trim();
  const adminPassword = env.ADMIN_PASSWORD || '';
  const rawSecret = (env.SESSION_SECRET || '').trim();
  const fromAddress = (env.RESEND_FROM_ADDRESS || '').trim() || DEFAULT_FROM_ADDRESS;
  const allowedFromRaw = (env.RESEND_ALLOWED_FROM || '').trim();
  const churchSiteUrl = (env.CHURCH_SITE_URL || '').trim().replace(/\/+$/, '');
  const emailLogoUrl = (env.EMAIL_LOGO_URL || '').trim();
  const webhookSecret = (env.RESEND_WEBHOOK_SECRET || '').trim();
  const parsedTtl = Number.parseFloat(env.SESSION_TTL_HOURS || '');
  const sessionTtlHours =
    Number.isFinite(parsedTtl) && parsedTtl > 0 && parsedTtl <= 168
      ? parsedTtl
      : DEFAULT_SESSION_TTL_HOURS;
  const production = isProductionEnv(env);
  const hasAuthSecret = Boolean(rawSecret) || !production;
  const hasAdminPassword = Boolean(adminPasswordHash || adminPassword);

  const allowedFromSet = [];
  const addSender = (value) => {
    const cleaned = value.trim();
    if (!cleaned) return;
    if (!allowedFromSet.includes(cleaned)) allowedFromSet.push(cleaned);
  };
  if (fromAddress) addSender(fromAddress);
  if (allowedFromRaw) {
    for (const part of allowedFromRaw.split(',')) {
      addSender(part);
    }
  }

  return {
    apiBase,
    apiKey,
    adminEmail,
    adminPasswordHash,
    adminPassword,
    sessionSecret: rawSecret || (!production ? ephemeralDevSecret : ''),
    usingEphemeralSecret: !rawSecret && !production,
    hasAuthSecret,
    hasAdminPassword,
    authConfigured: hasAuthSecret && hasAdminPassword,
    resendConfigured: Boolean(apiKey),
    fromAddress: allowedFromSet[0] || DEFAULT_FROM_ADDRESS,
    allowedFrom: allowedFromSet.length > 0 ? allowedFromSet : [DEFAULT_FROM_ADDRESS],
    churchSiteUrl: /^https?:\/\//i.test(churchSiteUrl) ? churchSiteUrl : '',
    emailLogoUrl: /^https?:\/\//i.test(emailLogoUrl) ? emailLogoUrl : DEFAULT_EMAIL_LOGO_URL,
    webhookSecret,
    sessionTtlSeconds: Math.round(sessionTtlHours * 3600),
    production,
  };
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt:${salt.toString('hex')}:${derived.toString('hex')}`;
}

function timingSafeEqualBuffer(a, b) {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function timingSafeEqualString(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  // Hash both values to equal length so comparison time doesn't leak input length.
  const digestA = crypto.createHash('sha256').update(bufA).digest();
  const digestB = crypto.createHash('sha256').update(bufB).digest();
  return crypto.timingSafeEqual(digestA, digestB) && bufA.length === bufB.length;
}

function verifyPassword(candidate, config) {
  if (typeof candidate !== 'string' || candidate.length === 0 || candidate.length > 512) {
    return false;
  }

  if (config.adminPasswordHash) {
    const parts = config.adminPasswordHash.split(':');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const salt = Buffer.from(parts[1], 'hex');
    const expected = Buffer.from(parts[2], 'hex');
    if (salt.length < 8 || expected.length < 16) return false;
    const actual = crypto.scryptSync(candidate, salt, expected.length, { N: 16384, r: 8, p: 1 });
    return timingSafeEqualBuffer(actual, expected);
  }

  if (config.adminPassword) {
    const expected = crypto.scryptSync(config.adminPassword, runtimePasswordSalt, 32);
    const actual = crypto.scryptSync(candidate, runtimePasswordSalt, 32);
    return timingSafeEqualBuffer(actual, expected);
  }

  return false;
}

function base64UrlEncode(value) {
  return Buffer.from(value).toString('base64url');
}

function signToken(payloadB64, secret) {
  return crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
}

export function createSessionCookie(subject, config, isHttps) {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    sub: subject,
    iat: nowSec,
    exp: nowSec + config.sessionTtlSeconds,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const sig = signToken(payloadB64, config.sessionSecret);
  const value = `${payloadB64}.${sig}`;
  const attrs = [
    `${SESSION_COOKIE_NAME}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${config.sessionTtlSeconds}`,
  ];
  if (isHttps || config.production) {
    attrs.push('Secure');
  }
  return attrs.join('; ');
}

export function clearSessionCookie(isHttps, production) {
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=0',
  ];
  if (isHttps || production) {
    attrs.push('Secure');
  }
  return attrs.join('; ');
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

function getHeader(headers, name) {
  const lower = name.toLowerCase();
  if (!headers) return '';
  if (headers[lower] !== undefined) return String(headers[lower]);
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower && v !== undefined) return String(v);
  }
  return '';
}

function verifySession(headers, config) {
  if (!config.sessionSecret) return null;
  const cookies = parseCookies(getHeader(headers, 'cookie'));
  const raw = cookies[SESSION_COOKIE_NAME];
  if (!raw || typeof raw !== 'string') return null;
  const dot = raw.indexOf('.');
  if (dot <= 0 || dot === raw.length - 1) return null;
  const payloadB64 = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expectedSig = signToken(payloadB64, config.sessionSecret);
  if (!timingSafeEqualString(sig, expectedSig)) return null;

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.sub !== 'string') return null;
    return payload;
  } catch {
    return null;
  }
}

function isRateLimited(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry) return { limited: false, retryAfter: 0 };
  const recent = entry.filter((ts) => now - ts < LOGIN_WINDOW_MS);
  if (recent.length === 0) {
    loginAttempts.delete(ip);
    return { limited: false, retryAfter: 0 };
  }
  loginAttempts.set(ip, recent);
  if (recent.length >= MAX_LOGIN_ATTEMPTS) {
    const oldest = recent[0];
    const retryAfter = Math.max(1, Math.ceil((LOGIN_WINDOW_MS - (now - oldest)) / 1000));
    return { limited: true, retryAfter };
  }
  return { limited: false, retryAfter: 0 };
}

function recordFailedLogin(ip) {
  const now = Date.now();
  const recent = (loginAttempts.get(ip) || []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  recent.push(now);
  loginAttempts.set(ip, recent);
  if (loginAttempts.size > 2000) {
    // Bound memory usage during prolonged spray traffic.
    const oldestKey = loginAttempts.keys().next().value;
    if (oldestKey) loginAttempts.delete(oldestKey);
  }
}

function clearFailedLogins(ip) {
  loginAttempts.delete(ip);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function verifySameOrigin(headers) {
  const host = (getHeader(headers, 'x-forwarded-host') || getHeader(headers, 'host'))
    .split(',')[0]
    .trim()
    .toLowerCase();
  const origin = getHeader(headers, 'origin').trim();
  const referer = getHeader(headers, 'referer').trim();
  const candidate = origin || referer;
  if (!candidate || !host) return true;
  try {
    const url = new URL(candidate);
    return url.host.toLowerCase() === host;
  } catch {
    return false;
  }
}

function parseJsonBody(rawBody) {
  if (!rawBody) return { ok: true, value: {} };
  const text = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody);
  if (Buffer.byteLength(text, 'utf8') > MAX_REQUEST_BYTES) {
    return { ok: false, error: 'Request payload is too large (max 5 MB).', status: 413 };
  }
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Expected a JSON object.', status: 400 };
    }
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, error: 'Invalid JSON request body.', status: 400 };
  }
}

function parseAddressList(input) {
  if (!input) return [];
  const rawItems = Array.isArray(input) ? input : String(input).split(/[,\n;]+/);
  const out = [];
  for (const raw of rawItems) {
    const cleaned = String(raw || '').trim();
    if (!cleaned) continue;
    const extracted = extractEmailAddress(cleaned);
    if (!extracted || !EMAIL_RE.test(extracted)) {
      throw new Error(`Invalid email address: ${cleaned}`);
    }
    out.push(cleaned);
  }
  return out;
}

function extractEmailAddress(value) {
  const match = String(value || '').match(/<([^<>]+)>/);
  const candidate = (match ? match[1] : String(value || '')).trim();
  return candidate;
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHref(rawHref) {
  const href = String(rawHref || '').trim();
  if (!href) return '';
  if (/^mailto:[^\s<>"]+$/i.test(href)) return href;
  try {
    const parsed = new URL(href);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

// Strict allowlist sanitizer for rich-text editor HTML (zero scripts, zero arbitrary attrs/styles).
export function sanitizeEmailBodyHtml(rawHtml) {
  const input = String(rawHtml || '').replace(/<!--[\s\S]*?-->/g, '');
  // Drop script/style/iframe/object/svg/noscript blocks completely including inner content.
  const stripped = input.replace(
    /<(script|style|iframe|object|embed|svg|math|noscript|textarea|title)\b[^>]*>[\s\S]*?<\/\1>/gi,
    ''
  );
  const allowedTags = new Set(['p', 'div', 'br', 'b', 'strong', 'i', 'em', 'u', 'ul', 'ol', 'li', 'a', 'blockquote']);
  const voidTags = new Set(['br']);
  const tokenRe = /<\/?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
  const out = [];
  const stack = [];
  let match;

  while ((match = tokenRe.exec(stripped)) !== null) {
    const [, rawTag, rawAttrs, textNode] = match;
    if (textNode !== undefined) {
      const decoded = textNode.replace(/&(nbsp|amp|lt|gt|quot|#39);/gi, (_, ent) => {
        const key = ent.toLowerCase();
        if (key === 'nbsp') return ' ';
        if (key === 'amp') return '&';
        if (key === 'lt') return '<';
        if (key === 'gt') return '>';
        if (key === 'quot') return '"';
        return "'";
      });
      out.push(escapeHtml(decoded));
      continue;
    }
    const tag = rawTag.toLowerCase();
    const isClose = match[0].startsWith('</');
    if (!allowedTags.has(tag)) continue;

    if (isClose) {
      const idx = stack.lastIndexOf(tag);
      if (idx !== -1) {
        while (stack.length > idx) {
          out.push(`</${stack.pop()}>`);
        }
      }
      continue;
    }

    if (voidTags.has(tag)) {
      out.push('<br>');
      continue;
    }

    if (tag === 'a') {
      const hrefMatch = rawAttrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
      const safeHref = sanitizeHref(hrefMatch ? hrefMatch[1] || hrefMatch[2] || hrefMatch[3] : '');
      if (safeHref) {
        out.push(`<a href="${escapeHtml(safeHref)}" style="color:#16233B;text-decoration:underline;">`);
        stack.push('a');
      }
      continue;
    }

    const inlineStyles = {
      p: 'margin:0 0 14px;line-height:1.65;',
      div: 'margin:0 0 10px;line-height:1.65;',
      ul: 'margin:0 0 14px;padding-left:22px;',
      ol: 'margin:0 0 14px;padding-left:22px;',
      li: 'margin:0 0 6px;line-height:1.55;',
      blockquote: 'margin:14px 0;padding:8px 0 8px 14px;border-left:3px solid #EDE6D6;color:#55524A;',
    };
    const style = inlineStyles[tag];
    out.push(style ? `<${tag} style="${style}">` : `<${tag}>`);
    stack.push(tag);
  }

  while (stack.length > 0) {
    out.push(`</${stack.pop()}>`);
  }
  return out.join('').trim();
}

function htmlToPlainText(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|blockquote)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function plainTextToBodyHtml(text) {
  const normalized = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return '<p style="margin:0 0 14px;line-height:1.65;"></p>';
  return normalized
    .split(/\n{2,}/)
    .map((para) => {
      const lines = para.split('\n');
      if (lines.every((l) => l.trimStart().startsWith('>'))) {
        const quoted = lines.map((l) => escapeHtml(l.replace(/^\s*>\s?/, ''))).join('<br>');
        return `<blockquote style="margin:14px 0;padding:8px 0 8px 14px;border-left:3px solid #EDE6D6;color:#55524A;line-height:1.6;">${quoted}</blockquote>`;
      }
      return `<p style="margin:0 0 14px;line-height:1.65;">${lines.map(escapeHtml).join('<br>')}</p>`;
    })
    .join('');
}

export function wrapInChurchTemplate({
  bodyHtml,
  subject = '',
  fromAddress = DEFAULT_FROM_ADDRESS,
  siteUrl = '',
  logoUrl = DEFAULT_EMAIL_LOGO_URL,
}) {
  const safeSubject = escapeHtml(subject || 'World Community Church');
  const replyAddress = extractEmailAddress(fromAddress) || 'office@worldcommunitychurch.com';
  const safeReplyEmail = escapeHtml(replyAddress);
  const logoHtml = logoUrl
    ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFFFFF;border-radius:6px;"><tr><td style="padding:5px 8px;"><img src="${escapeHtml(logoUrl)}" width="68" height="46" alt="World Community Church" style="display:block;width:68px;height:46px;border:0;outline:none;text-decoration:none;font-family:Georgia,serif;font-size:11px;color:#16233B;"></td></tr></table>`
    : `<div style="width:44px;height:44px;border-radius:50%;background:#C89B3C;color:#16233B;font-family:Georgia,serif;font-size:15px;font-weight:bold;line-height:44px;text-align:center;letter-spacing:0.03em;">WCC</div>`;
  const siteLinkHtml = siteUrl
    ? ` &nbsp;|&nbsp; <a href="${escapeHtml(siteUrl)}" style="color:#16233B;text-decoration:underline;">Website</a>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeSubject}</title>
</head>
<body style="margin:0;padding:0;background-color:#FBF9F4;color:#2B2A28;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FBF9F4;padding:28px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#FFFFFF;border:1px solid #E5DEC9;border-radius:6px;overflow:hidden;">
          <tr>
            <td style="background-color:#16233B;padding:22px 28px;border-bottom:4px solid #C89B3C;">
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
            <td style="padding:30px 28px 24px;font-size:15px;line-height:1.65;color:#2B2A28;word-break:break-word;">
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="background-color:#F4EFE4;padding:18px 28px;border-top:1px solid #E5DEC9;font-size:12.5px;line-height:1.6;color:#55524A;">
              <div style="font-family:Georgia,'Times New Roman',serif;font-size:14px;font-weight:600;color:#16233B;margin-bottom:3px;">World Community Church International</div>
              <div>Sundays 9:30 AM to 11:30 AM &nbsp;|&nbsp; Tantra Hills, Accra</div>
              <div style="margin-top:6px;">
                <a href="mailto:${safeReplyEmail}" style="color:#16233B;text-decoration:underline;">${safeReplyEmail}</a>${siteLinkHtml}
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

function sanitizeHeaderValue(value) {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

function formatResendError(status, payload) {
  const message =
    (payload && (payload.message || payload.error || payload.name)) ||
    `Resend API returned HTTP ${status}.`;
  if (status === 401) {
    return 'Resend rejected the API key. Check that RESEND_API_KEY is valid.';
  }
  if (status === 403) {
    const msg = String(message);
    if (/restricted|sending|permission|access/i.test(msg)) {
      return `${msg} — Use a Resend API key with Full Access so this mailbox can both send and receive emails.`;
    }
    return msg;
  }
  if (status === 422) {
    return String(message);
  }
  if (status === 429) {
    return 'Resend rate limit reached. Wait a few seconds and try again.';
  }
  return String(message);
}

async function resendRequest(config, path, options = {}) {
  const url = `${config.apiBase}${path}`;
  const res = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text.slice(0, 300) };
    }
  }

  if (!res.ok) {
    const err = new Error(formatResendError(res.status, data));
    err.status = res.status;
    err.details = data;
    throw err;
  }
  return data;
}

function verifySvixSignature(rawBody, headers, webhookSecret) {
  const svixId = getHeader(headers, 'svix-id');
  const svixTimestamp = getHeader(headers, 'svix-timestamp');
  const svixSignature = getHeader(headers, 'svix-signature');
  if (!svixId || !svixTimestamp || !svixSignature) {
    return { valid: false, reason: 'Missing webhook signature headers.' };
  }
  const ts = Number.parseInt(svixTimestamp, 10);
  if (!Number.isFinite(ts)) {
    return { valid: false, reason: 'Invalid webhook timestamp.' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - ts) > WEBHOOK_TOLERANCE_SECONDS) {
    return { valid: false, reason: 'Webhook timestamp outside tolerance window.' };
  }

  const secretPart = webhookSecret.startsWith('whsec_')
    ? webhookSecret.slice('whsec_'.length)
    : webhookSecret;
  const secretBytes = Buffer.from(secretPart, 'base64');
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  const signedContent = `${svixId}.${svixTimestamp}.${bodyStr}`;
  const expectedSig = crypto
    .createHmac('sha256', secretBytes)
    .update(signedContent)
    .digest('base64');

  const candidates = svixSignature.split(' ').map((part) => part.trim()).filter(Boolean);
  for (const part of candidates) {
    const commaIdx = part.indexOf(',');
    if (commaIdx === -1) continue;
    const version = part.slice(0, commaIdx);
    const sig = part.slice(commaIdx + 1);
    if (version !== 'v1') continue;
    if (timingSafeEqualString(sig, expectedSig)) {
      return { valid: true };
    }
  }
  return { valid: false, reason: 'Invalid webhook signature.' };
}

function safeAttachmentFilename(name) {
  const base = String(name || 'attachment')
    .replace(/[\r\n"]/g, '')
    .replace(/[\\/]/g, '_')
    .trim();
  return base || 'attachment';
}

function buildListQuery(query) {
  const params = new URLSearchParams();
  const limitRaw = Number.parseInt(query.limit || '25', 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 25;
  params.set('limit', String(limit));
  if (query.after && UUID_RE.test(String(query.after))) {
    params.set('after', String(query.after));
  } else if (query.before && UUID_RE.test(String(query.before))) {
    params.set('before', String(query.before));
  }
  return params.toString();
}

function isAllowedDownloadUrl(urlStr, config) {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol === 'https:') return true;
    // Allow plain HTTP only when pointed at a local mock API base during testing.
    if (parsed.protocol === 'http:' && config.apiBase.startsWith('http://127.0.0.1:')) {
      return parsed.origin === new URL(config.apiBase).origin;
    }
    return false;
  } catch {
    return false;
  }
}

export async function handleApiRequest(req, env = process.env) {
  const config = getConfig(env);
  const method = String(req.method || 'GET').toUpperCase();
  const path = String(req.path || '').replace(/\/+$/, '') || '/';
  const query = req.query || {};
  const headers = req.headers || {};
  const clientIp = String(req.clientIp || 'unknown');
  const isHttps = Boolean(req.isHttps);

  // ---------------- Resend Inbound Webhook ----------------
  if (path === '/api/webhooks/resend') {
    if (method !== 'POST') {
      return jsonResponse(405, { error: 'Method not allowed.' }, { Allow: 'POST' });
    }
    if (!config.webhookSecret) {
      return jsonResponse(503, { error: 'RESEND_WEBHOOK_SECRET is not configured.' });
    }
    const rawBody = req.rawBody || '';
    const check = verifySvixSignature(rawBody, headers, config.webhookSecret);
    if (!check.valid) {
      return jsonResponse(400, { error: check.reason });
    }
    try {
      const text = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody);
      const event = JSON.parse(text);
      const emailId = event?.data?.email_id || null;
      return jsonResponse(200, { received: true, type: event?.type || 'unknown', email_id: emailId });
    } catch {
      return jsonResponse(400, { error: 'Invalid JSON webhook payload.' });
    }
  }

  // ---------------- Session Status ----------------
  if (path === '/api/admin/session') {
    if (method !== 'GET') {
      return jsonResponse(405, { error: 'Method not allowed.' }, { Allow: 'GET' });
    }
    const session = verifySession(headers, config);
    return jsonResponse(200, {
      authenticated: Boolean(session),
      user: session ? { email: session.sub } : null,
      requireEmail: Boolean(config.adminEmail),
      authConfigured: config.authConfigured,
      resendConfigured: config.resendConfigured,
      fromConfigured: Boolean(config.fromAddress),
      defaultFrom: session ? config.fromAddress : null,
      allowedFrom: session ? config.allowedFrom : [],
      churchSiteUrl: session ? config.churchSiteUrl : '',
      emailLogoUrl: session ? config.emailLogoUrl : '',
    });
  }

  // ---------------- Login ----------------
  if (path === '/api/admin/login') {
    if (method !== 'POST') {
      return jsonResponse(405, { error: 'Method not allowed.' }, { Allow: 'POST' });
    }
    if (!verifySameOrigin(headers)) {
      return jsonResponse(403, { error: 'Cross-origin login request blocked.' });
    }
    const contentType = getHeader(headers, 'content-type').toLowerCase();
    if (!contentType.includes('application/json')) {
      return jsonResponse(415, { error: 'Expected application/json.' });
    }
    if (!config.authConfigured) {
      return jsonResponse(503, {
        error:
          'Admin login is not configured yet. Set ADMIN_PASSWORD_HASH (or ADMIN_PASSWORD) and SESSION_SECRET on the server.',
      });
    }

    const limit = isRateLimited(clientIp);
    if (limit.limited) {
      return jsonResponse(
        429,
        { error: `Too many failed attempts. Try again in ${Math.ceil(limit.retryAfter / 60)} minute(s).` },
        { 'Retry-After': String(limit.retryAfter) }
      );
    }

    const parsed = parseJsonBody(req.rawBody);
    if (!parsed.ok) {
      return jsonResponse(parsed.status, { error: parsed.error });
    }

    const submittedEmail = String(parsed.value.email || '').trim().toLowerCase();
    const submittedPassword = String(parsed.value.password || '');

    const emailOk = config.adminEmail
      ? timingSafeEqualString(submittedEmail, config.adminEmail)
      : true;
    const passwordOk = verifyPassword(submittedPassword, config);

    if (!emailOk || !passwordOk) {
      recordFailedLogin(clientIp);
      await sleep(450);
      return jsonResponse(401, { error: 'Incorrect email or password.' });
    }

    clearFailedLogins(clientIp);
    const subject = config.adminEmail || 'admin';
    const cookie = createSessionCookie(subject, config, isHttps);
    return jsonResponse(
      200,
      {
        authenticated: true,
        user: { email: subject },
        defaultFrom: config.fromAddress,
        allowedFrom: config.allowedFrom,
        resendConfigured: config.resendConfigured,
      },
      { 'Set-Cookie': cookie }
    );
  }

  // ---------------- Logout ----------------
  if (path === '/api/admin/logout') {
    if (method !== 'POST') {
      return jsonResponse(405, { error: 'Method not allowed.' }, { Allow: 'POST' });
    }
    if (!verifySameOrigin(headers)) {
      return jsonResponse(403, { error: 'Cross-origin request blocked.' });
    }
    return jsonResponse(
      200,
      { authenticated: false },
      { 'Set-Cookie': clearSessionCookie(isHttps, config.production) }
    );
  }

  // ---------------- Require Authentication Below ----------------
  const session = verifySession(headers, config);
  if (!session) {
    return jsonResponse(401, { error: 'Sign in required.' });
  }

  // Enforce CSRF check on all authenticated mutating calls.
  if (method !== 'GET' && method !== 'HEAD') {
    if (!verifySameOrigin(headers)) {
      return jsonResponse(403, { error: 'Cross-origin request blocked.' });
    }
    if (getHeader(headers, 'x-requested-with') !== 'WCC-Admin') {
      return jsonResponse(403, { error: 'Missing required request header.' });
    }
  }

  // ---------------- Status & Verified Domains ----------------
  if (path === '/api/admin/status') {
    if (method !== 'GET') {
      return jsonResponse(405, { error: 'Method not allowed.' }, { Allow: 'GET' });
    }
    const base = {
      resendConfigured: config.resendConfigured,
      webhookConfigured: Boolean(config.webhookSecret),
      defaultFrom: config.fromAddress,
      allowedFrom: config.allowedFrom,
      churchSiteUrl: config.churchSiteUrl,
      domains: [],
      domainError: null,
    };
    if (!config.resendConfigured) {
      return jsonResponse(200, base);
    }
    try {
      const result = await resendRequest(config, '/domains');
      const items = Array.isArray(result?.data) ? result.data : [];
      base.domains = items.map((d) => ({
        id: d.id,
        name: d.name,
        status: d.status,
        region: d.region || null,
        capabilities: d.capabilities || null,
      }));
    } catch (err) {
      base.domainError = err.message;
    }
    return jsonResponse(200, base);
  }

  // Ensure Resend API key is configured for mail operations.
  if (!config.resendConfigured) {
    return jsonResponse(503, {
      error: 'Resend is not configured yet. Add RESEND_API_KEY and RESEND_FROM_ADDRESS to your environment.',
    });
  }

  try {
    // ---------------- List Inbox (Received) ----------------
    if (path === '/api/admin/inbox') {
      if (method !== 'GET') {
        return jsonResponse(405, { error: 'Method not allowed.' }, { Allow: 'GET' });
      }
      const qs = buildListQuery(query);
      const result = await resendRequest(config, `/emails/receiving?${qs}`);
      return jsonResponse(200, {
        data: Array.isArray(result?.data) ? result.data : [],
        has_more: Boolean(result?.has_more),
      });
    }

    // ---------------- List Sent ----------------
    if (path === '/api/admin/sent') {
      if (method !== 'GET') {
        return jsonResponse(405, { error: 'Method not allowed.' }, { Allow: 'GET' });
      }
      const qs = buildListQuery(query);
      const result = await resendRequest(config, `/emails?${qs}`);
      return jsonResponse(200, {
        data: Array.isArray(result?.data) ? result.data : [],
        has_more: Boolean(result?.has_more),
      });
    }

    // ---------------- Single Email Detail ----------------
    if (path === '/api/admin/email') {
      if (method !== 'GET') {
        return jsonResponse(405, { error: 'Method not allowed.' }, { Allow: 'GET' });
      }
      const folder = String(query.folder || 'inbox').toLowerCase();
      const id = String(query.id || '').trim();
      if (!UUID_RE.test(id)) {
        return jsonResponse(400, { error: 'Invalid email ID.' });
      }
      if (folder !== 'inbox' && folder !== 'sent') {
        return jsonResponse(400, { error: 'Folder must be inbox or sent.' });
      }

      if (folder === 'inbox') {
        const [email, attachmentsRes] = await Promise.all([
          resendRequest(config, `/emails/receiving/${encodeURIComponent(id)}`),
          resendRequest(config, `/emails/receiving/${encodeURIComponent(id)}/attachments`).catch(
            () => ({ data: [] })
          ),
        ]);
        const attachments = Array.isArray(attachmentsRes?.data)
          ? attachmentsRes.data
          : Array.isArray(email?.attachments)
            ? email.attachments
            : [];
        return jsonResponse(200, {
          folder: 'inbox',
          email: {
            ...email,
            attachments: attachments.map((att) => ({
              id: att.id,
              filename: att.filename || 'attachment',
              content_type: att.content_type || 'application/octet-stream',
              content_disposition: att.content_disposition || 'attachment',
              content_id: att.content_id || null,
              size: typeof att.size === 'number' ? att.size : null,
            })),
          },
        });
      }

      const email = await resendRequest(config, `/emails/${encodeURIComponent(id)}`);
      return jsonResponse(200, {
        folder: 'sent',
        email,
      });
    }

    // ---------------- Received Attachment Download Proxy ----------------
    if (path === '/api/admin/attachment') {
      if (method !== 'GET') {
        return jsonResponse(405, { error: 'Method not allowed.' }, { Allow: 'GET' });
      }
      const emailId = String(query.emailId || '').trim();
      const attachmentId = String(query.attachmentId || '').trim();
      if (!UUID_RE.test(emailId) || !UUID_RE.test(attachmentId)) {
        return jsonResponse(400, { error: 'Invalid email or attachment ID.' });
      }

      const meta = await resendRequest(
        config,
        `/emails/receiving/${encodeURIComponent(emailId)}/attachments/${encodeURIComponent(attachmentId)}`
      );
      if (!meta?.download_url || !isAllowedDownloadUrl(meta.download_url, config)) {
        return jsonResponse(502, { error: 'Attachment download URL is unavailable.' });
      }

      const fileRes = await fetch(meta.download_url, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!fileRes.ok) {
        return jsonResponse(502, { error: 'Could not download attachment from Resend.' });
      }
      const bytes = new Uint8Array(await fileRes.arrayBuffer());
      const filename = safeAttachmentFilename(meta.filename);
      return {
        status: 200,
        isBase64Encoded: true,
        headers: securityHeaders({
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Content-Length': String(bytes.byteLength),
        }),
        body: bytes,
      };
    }

    // ---------------- Send Email / Reply / Forward ----------------
    if (path === '/api/admin/send') {
      if (method !== 'POST') {
        return jsonResponse(405, { error: 'Method not allowed.' }, { Allow: 'POST' });
      }
      const contentType = getHeader(headers, 'content-type').toLowerCase();
      if (!contentType.includes('application/json')) {
        return jsonResponse(415, { error: 'Expected application/json.' });
      }

      const parsed = parseJsonBody(req.rawBody);
      if (!parsed.ok) {
        return jsonResponse(parsed.status, { error: parsed.error });
      }
      const body = parsed.value;

      // Determine sender strictly from configured allowlist to prevent spoofing.
      const requestedFrom = String(body.from || config.fromAddress || '').trim();
      if (!requestedFrom) {
        return jsonResponse(503, {
          error: 'No sender email address is configured yet.',
        });
      }
      if (config.allowedFrom.length > 0 && !config.allowedFrom.includes(requestedFrom)) {
        return jsonResponse(400, { error: 'Sender address is not in the allowed list.' });
      }

      let to;
      let cc;
      let bcc;
      let replyTo;
      try {
        to = parseAddressList(body.to);
        cc = parseAddressList(body.cc);
        bcc = parseAddressList(body.bcc);
        replyTo = parseAddressList(body.replyTo);
      } catch (err) {
        return jsonResponse(400, { error: err.message });
      }

      if (to.length === 0) {
        return jsonResponse(400, { error: 'Enter at least one recipient email address.' });
      }
      if (to.length + cc.length + bcc.length > 50) {
        return jsonResponse(400, { error: 'Limit recipients to 50 addresses per email.' });
      }

      const subject = sanitizeHeaderValue(body.subject || '');
      if (!subject) {
        return jsonResponse(400, { error: 'Enter a subject line.' });
      }

      const safeRichHtml = body.html ? sanitizeEmailBodyHtml(body.html) : '';
      const rawTextBody = String(body.text || '').trim();
      const plainText = rawTextBody || htmlToPlainText(safeRichHtml);
      if (!plainText) {
        return jsonResponse(400, { error: 'Write a message before sending.' });
      }

      // Wrap every outgoing email in the World Community Church branded template automatically.
      const innerBodyHtml = safeRichHtml || plainTextToBodyHtml(plainText);
      const wrappedHtml = wrapInChurchTemplate({
        bodyHtml: innerBodyHtml,
        subject,
        fromAddress: requestedFrom,
        siteUrl: config.churchSiteUrl,
        logoUrl: config.emailLogoUrl,
      });

      const resendPayload = {
        from: requestedFrom,
        to,
        subject,
        text: `${plainText}\n\n--\nWorld Community Church International\nSundays 9:30 AM - 11:30 AM, Tantra Hills, Accra\n${extractEmailAddress(requestedFrom) || 'office@worldcommunitychurch.com'}`,
        html: wrappedHtml,
      };
      if (cc.length > 0) resendPayload.cc = cc;
      if (bcc.length > 0) resendPayload.bcc = bcc;
      if (replyTo.length > 0) resendPayload.reply_to = replyTo;

      const customHeaders = {};
      if (body.inReplyTo) {
        const val = sanitizeHeaderValue(body.inReplyTo);
        if (val) customHeaders['In-Reply-To'] = val;
      }
      if (body.references) {
        const val = sanitizeHeaderValue(body.references);
        if (val) customHeaders.References = val;
      }
      if (Object.keys(customHeaders).length > 0) {
        resendPayload.headers = customHeaders;
      }

      if (Array.isArray(body.attachments) && body.attachments.length > 0) {
        if (body.attachments.length > MAX_ATTACHMENTS) {
          return jsonResponse(400, { error: `Attach up to ${MAX_ATTACHMENTS} files per email.` });
        }
        let totalBytes = 0;
        const attachments = [];
        for (const item of body.attachments) {
          if (!item || typeof item !== 'object') {
            return jsonResponse(400, { error: 'Invalid attachment entry.' });
          }
          const filename = safeAttachmentFilename(item.filename);
          const content = String(item.content || '').replace(/\s+/g, '');
          if (!content || !/^[A-Za-z0-9+/=]+$/.test(content)) {
            return jsonResponse(400, { error: `Invalid content for attachment "${filename}".` });
          }
          const decodedBytes = Buffer.from(content, 'base64').byteLength;
          totalBytes += decodedBytes;
          if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
            return jsonResponse(400, {
              error: 'Total attachments must be 3 MB or smaller.',
            });
          }
          const attObj = { filename, content };
          if (item.contentType && typeof item.contentType === 'string') {
            attObj.content_type = sanitizeHeaderValue(item.contentType);
          }
          attachments.push(attObj);
        }
        resendPayload.attachments = attachments;
      }

      const result = await resendRequest(config, '/emails', {
        method: 'POST',
        body: JSON.stringify(resendPayload),
      });

      return jsonResponse(200, {
        ok: true,
        id: result?.id || null,
        from: requestedFrom,
        to,
        subject,
      });
    }

    return jsonResponse(404, { error: 'API route not found.' });
  } catch (err) {
    const status = typeof err.status === 'number' && err.status >= 400 && err.status < 600
      ? err.status
      : 502;
    return jsonResponse(status, { error: err.message || 'Resend request failed.' });
  }
}
