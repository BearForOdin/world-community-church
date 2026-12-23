import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const PUBLIC_DIRS = ['css', 'js', 'images', 'admin'];

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

// Copy root HTML pages only.
for (const entry of fs.readdirSync(ROOT, { withFileTypes: true })) {
  if (entry.isFile() && entry.name.toLowerCase().endsWith('.html')) {
    fs.copyFileSync(path.join(ROOT, entry.name), path.join(DIST, entry.name));
  }
}

// Copy public asset and /admin UI directories only (never lib/, netlify/, scripts/, .env, server.mjs).
for (const dir of PUBLIC_DIRS) {
  const src = path.join(ROOT, dir);
  if (fs.existsSync(src)) {
    fs.cpSync(src, path.join(DIST, dir), { recursive: true });
  }
}

console.log('Built public site into dist/');
