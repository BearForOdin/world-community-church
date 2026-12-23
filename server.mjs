import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getConfig, handleApiRequest } from './lib/admin-backend.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname);

// Minimal .env loader (no external dependency, never overrides already-set env vars).
function loadDotEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

const BLOCKED_PREFIXES = ['/lib/', '/netlify/', '/scripts/', '/node_modules/', '/.'];
const BLOCKED_FILES = new Set([
  '/server.mjs',
  '/package.json',
  '/package-lock.json',
  '/netlify.toml',
  '/ADMIN_SETUP.md',
  '/.env',
  '/.env.example',
]);

function readBody(req, maxBytes = 6 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendStatic(res, filePath, isAdminRoute) {
  const ext = path.extname(filePath).toLowerCase();
  const headers = {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
  };
  if (isAdminRoute) {
    headers['X-Frame-Options'] = 'DENY';
    headers['X-Robots-Tag'] = 'noindex, nofollow';
    headers['Referrer-Policy'] = 'strict-origin-when-cross-origin';
    headers['Cache-Control'] = ext === '.html' ? 'no-store' : 'no-cache';
    headers['Content-Security-Policy'] =
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; img-src 'self' data: https:; connect-src 'self'; frame-src 'self' blob: data: about:; base-uri 'self'; form-action 'self'; frame-ancestors 'none';";
  }
  const stream = fs.createReadStream(filePath);
  stream.on('open', () => {
    res.writeHead(200, headers);
    stream.pipe(res);
  });
  stream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end('Not found');
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }

  // Handle API & Webhook routes through shared backend core.
  if (pathname.startsWith('/api/')) {
    let rawBody = Buffer.alloc(0);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      try {
        rawBody = await readBody(req);
      } catch (err) {
        if (err.message === 'PAYLOAD_TOO_LARGE') {
          res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Request payload is too large.' }));
          return;
        }
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Failed to read request body.' }));
        return;
      }
    }

    const query = {};
    for (const [k, v] of url.searchParams.entries()) {
      query[k] = v;
    }

    const forwardedFor = String(req.headers['x-forwarded-for'] || '');
    const clientIp = (forwardedFor.split(',')[0] || req.socket.remoteAddress || 'unknown').trim();
    const isHttps =
      String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ||
      Boolean(req.socket.encrypted);

    const result = await handleApiRequest(
      {
        method: req.method,
        path: pathname,
        query,
        headers: req.headers,
        rawBody,
        clientIp,
        isHttps,
      },
      process.env
    );

    res.writeHead(result.status, result.headers);
    if (result.body instanceof Uint8Array || Buffer.isBuffer(result.body)) {
      res.end(Buffer.from(result.body));
    } else {
      res.end(result.body);
    }
    return;
  }

  // Block direct access to server internals and dotfiles.
  if (
    BLOCKED_FILES.has(pathname) ||
    BLOCKED_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
    pathname.includes('..')
  ) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  // Map /admin and /admin/* cleanly.
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');
  let targetPath;
  if (pathname === '/') {
    targetPath = path.join(ROOT_DIR, 'index.html');
  } else if (pathname === '/admin' || pathname === '/admin/') {
    targetPath = path.join(ROOT_DIR, 'admin', 'index.html');
  } else {
    targetPath = path.resolve(ROOT_DIR, `.${pathname}`);
  }

  // Prevent path traversal escaping ROOT_DIR.
  if (!targetPath.startsWith(ROOT_DIR + path.sep) && targetPath !== ROOT_DIR) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let stat = fs.existsSync(targetPath) ? fs.statSync(targetPath) : null;
  if (stat?.isDirectory()) {
    const idx = path.join(targetPath, 'index.html');
    if (fs.existsSync(idx)) {
      targetPath = idx;
      stat = fs.statSync(idx);
    } else {
      stat = null;
    }
  } else if (!stat && !path.extname(pathname)) {
    const htmlCandidate = `${targetPath}.html`;
    if (fs.existsSync(htmlCandidate) && fs.statSync(htmlCandidate).isFile()) {
      targetPath = htmlCandidate;
      stat = fs.statSync(htmlCandidate);
    }
  }

  if (!stat || !stat.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  sendStatic(res, targetPath, isAdminRoute);
});

const port = Number.parseInt(process.env.PORT || '3000', 10);
const host = process.env.HOST || '127.0.0.1';

server.listen(port, host, () => {
  const cfg = getConfig(process.env);
  console.log(`World Community Church server running at http://${host}:${port}`);
  console.log(`Admin mailbox: http://${host}:${port}/admin`);
  if (!cfg.authConfigured) {
    console.warn('Warning: ADMIN_PASSWORD_HASH (or ADMIN_PASSWORD) is not set. Admin login will stay locked until configured.');
  } else if (cfg.usingEphemeralSecret) {
    console.log('Note: SESSION_SECRET not set — using a temporary local dev secret (sessions reset on restart).');
  }
  if (!cfg.resendConfigured) {
    console.warn('Warning: RESEND_API_KEY is not set. Copy .env.example to .env to connect Resend.');
  }
});
