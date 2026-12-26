/*
 * R-SEC-01  Static files come from /assets/dist and /scramjet only (plus
 *           /sw.js); the asset sources under assets/js and assets/css
 *           are not served.
 * R-SEC-02  No page needs 'unsafe-inline' styles, and none carries inline
 *           style markup; the <meta> policy is the header policy without
 *           frame-ancestors (which a <meta> policy cannot carry).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { covers } from '../../support/traceability.mjs';
import { createServer } from '../../../src/server/create-server.js';
import { BASE_URL } from '../../../src/server/base-path.js';

const realPublic = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../public');

async function listen(publicDir, local = false) {
  const app = createServer({ publicDir, local, testOnly: { disableRateLimit: true } });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  return { port: app.server.address().port, close: app.close };
}

/* Raw request line: no client-side normalisation of ".." or "%2e". */
function rawGet(port, requestPath) {
  return new Promise((resolve, reject) => {
    const req = http
      .get({ host: '127.0.0.1', port, path: requestPath }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      });
    req.setTimeout(30000, () => req.destroy(new Error(`GET ${requestPath} timed out`)));
    req.on('error', reject);
  });
}

function makeSite() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yoroxy-static-'));
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  put('index.html', '<!doctype html><html><head><title>t</title></head><body></body></html>');
  put('secret.txt', 'TOP-SECRET');
  put('.env', 'TOP-SECRET');
  put('private/data.json', 'TOP-SECRET');
  put('assets/dist/a.js', 'var a = 1;');
  put('assets/js/a.js', 'TOP-SECRET');
  put('assets/css/a.css', 'TOP-SECRET');
  put('assets/.hidden', 'TOP-SECRET');
  put('scramjet/b.js', 'var b = 2;');
  put('scramjet/sw.js', 'var sw = 3;');
  put('uv/uv.bundle.js', 'var uv = 4;');
  put('uv/sw.js', 'var uvsw = 5;');
  put('other/c.js', 'TOP-SECRET');
  return { dir, put };
}

describe('static files', () => {
  it('R-SEC-01: only /assets/dist and /scramjet are served; nothing else under public/, whatever its name', async () => {
    covers('R-SEC-01', ['STATIC-ALLOWLIST']);
    const site = makeSite();
    const app = await listen(site.dir);
    try {
      for (const p of ['secret.txt', '.env', 'private/data.json', 'assets/.hidden', 'assets/', 'assets/js/a.js', 'assets/css/a.css', 'scramjet/', 'other/c.js', 'wisp/', 'bare/']) {
        const res = await rawGet(app.port, BASE_URL + p);
        assert.equal(res.status, 404, `${p} must be 404`);
        assert.ok(!res.body.includes('TOP-SECRET'), p);
      }
      for (const p of ['assets/../secret.txt', 'scramjet/../secret.txt', '%2e%2e/secret.txt', 'assets/%2e%2e/secret.txt', 'assets/..%2fsecret.txt', 'assets/%2e%2e%2fsecret.txt']) {
        const res = await rawGet(app.port, BASE_URL + p);
        assert.notEqual(res.status, 200, `${p} must not be served`);
        assert.ok(!res.body.includes('TOP-SECRET'), p);
      }
      const a = await rawGet(app.port, BASE_URL + 'assets/dist/a.js');
      assert.equal(a.status, 200);
      assert.equal(a.body, 'var a = 1;');
      assert.equal((await rawGet(app.port, BASE_URL + 'scramjet/b.js')).status, 200);
      const uv = await rawGet(app.port, BASE_URL + 'uv/uv.bundle.js');
      assert.equal(uv.status, 200);
      assert.equal(uv.body, 'var uv = 4;');
      // The service worker entry is served at the mount root, with the header
      // that allows its mount-root scope.
      const sw = await rawGet(app.port, BASE_URL + 'sw.js');
      assert.equal(sw.status, 200);
      assert.equal(sw.body, 'var sw = 3;');
      assert.equal(sw.headers['service-worker-allowed'], BASE_URL);
      assert.match(sw.headers['cache-control'], /no-cache/);
    } finally {
      await app.close();
    }
  });

  it('R-SEC-01: the server refuses to start when assets/ or scramjet/ holds an HTML file', () => {
    covers('R-SEC-01b', ['STATIC-ALLOWLIST']);
    for (const where of ['assets/x.html', 'scramjet/y.html', 'uv/z.html', 'assets/deep/z.HTML']) {
      const site = makeSite();
      site.put(where, '<!doctype html><html><head></head><body></body></html>');
      assert.throws(() => createServer({ publicDir: site.dir }), /not allowed under assets\/, scramjet\/ or uv\//, where);
    }
  });

  it('R-SEC-02: no page allows inline styles; the <meta> policy is the header policy minus frame-ancestors', async () => {
    covers('R-SEC-02', ['CSP-STYLE-POLICY']);
    const app = await listen(realPublic);
    try {
      // Standalone Yoroxy has no root document; Lanthanum OS serves that
      // page itself. /browser/ maps to container.html.
      const root = await rawGet(app.port, '/');
      assert.equal(root.status, 404);
      const container = await rawGet(app.port, BASE_URL + 'container.html');
      assert.match(container.headers['content-security-policy'], /frame-ancestors 'self' file: http: https:/);
      assert.equal(container.headers['x-frame-options'], undefined);
      const pages = [];
      const walk = (dir) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          if (e.isDirectory()) walk(path.join(dir, e.name));
          else if (e.name.endsWith('.html')) pages.push(path.relative(realPublic, path.join(dir, e.name)).split(path.sep).join('/'));
        }
      };
      walk(realPublic);
      assert.ok(pages.length >= 6);
      for (const p of pages) {
        const res = await rawGet(app.port, BASE_URL + p);
        assert.equal(res.status, 200, p);
        const header = res.headers['content-security-policy'];
        const meta = res.body.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
        assert.match(header, /(?:^|; )frame-ancestors ('self' https?:\/\/[^\s;]+|'self' file: http: https:|'none')(?:;|$)/, `${p}: the header policy restricts who may frame the page`);
        assert.doesNotMatch(meta, /frame-ancestors/, `${p}: frame-ancestors is ignored in a <meta> policy, so it is not repeated there`);
        const headerWithoutFrameAncestors = header
          .split(';')
          .map((d) => d.trim())
          .filter((d) => !d.startsWith('frame-ancestors'))
          .join('; ');
        assert.equal(meta, headerWithoutFrameAncestors, `${p}: apart from frame-ancestors, header and meta policy are the same`);
        assert.doesNotMatch(header, /unsafe-inline/, p);
        assert.match(header, /style-src 'self' https?:\/\/[^\s;]+(?:;|$)/, p);
        assert.doesNotMatch(res.body, /<style\b|\sstyle\s*=/i, `${p}: no inline style markup`);
      }
    } finally {
      await app.close();
    }
  });

  it('allows iframe embedding in local and public mode', async () => {
    const app = await listen(realPublic, true);
    try {
      for (const path of ['', 'container.html', 'uv.html', 'horizon-ui.html', 'internal/newtab.html', 'internal/controller-host.html']) {
        const page = await rawGet(app.port, BASE_URL + path);
        assert.equal(page.status, 200, path);
        assert.match(page.headers['content-security-policy'], /(?:^|; )frame-ancestors 'self' file: http: https:(?:;|$)/, path);
        assert.equal(page.headers['x-frame-options'], undefined, path);
      }

      const root = await rawGet(app.port, '/');
      assert.equal(root.status, 404);
    } finally {
      await app.close();
    }
  });
});
