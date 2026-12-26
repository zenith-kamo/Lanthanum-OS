/*
 * Static file serving for the Lanthanum OS desktop at the root of the same
 * origin that mounts Yoroxy under /browser/. Only the desktop's own public
 * assets are exposed (index.html, css, js, assets, apps); the Yoroxy server
 * source, tests and docs are not reachable through this handler.
 */
import fs from 'node:fs';
import path from 'node:path';

const ALLOWED_FILES = new Set(['index.html', 'help.html']);
const ALLOWED_DIRS = new Set(['css', 'js', 'assets', 'apps']);
const MIME = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
});

function notFound(res) {
  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end('Not Found');
}

export function createSiteHandler(siteDir) {
  const root = path.resolve(siteDir);

  return function handleSite(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.setHeader('Allow', 'GET, HEAD');
      res.end();
      return;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      notFound(res);
      return;
    }
    if (pathname.endsWith('/')) pathname += 'index.html';
    if (!pathname.startsWith('/') || pathname.includes('\0')) {
      notFound(res);
      return;
    }
    const parts = pathname.slice(1).split('/');
    if (parts.some((part) => part === '' || part === '.' || part === '..')) {
      notFound(res);
      return;
    }
    if (parts.length === 1 && ALLOWED_FILES.has(parts[0])) {
      // allowed top-level file
    } else if (parts.length >= 2 && ALLOWED_DIRS.has(parts[0])) {
      // allowed asset directory
    } else {
      notFound(res);
      return;
    }
    const filePath = path.resolve(root, ...parts);
    if (filePath !== root && !filePath.startsWith(root + path.sep)) {
      notFound(res);
      return;
    }
    let body;
    try {
      body = fs.readFileSync(filePath);
    } catch {
      notFound(res);
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
    res.setHeader('Content-Length', String(body.length));
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(req.method === 'HEAD' ? undefined : body);
  };
}
