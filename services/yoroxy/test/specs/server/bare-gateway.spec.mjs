/*
 * The Bare server behind the Ultraviolet fallback (/browser/bare/v3/).
 *
 * It is an HTTP proxy for the fallback, so it is gated like Wisp:
 *   - only same-site / allowed-origin callers (no CORS headers at all);
 *   - only the v3 endpoint, never the information endpoint;
 *   - http/https/ws/wss only, with the Wisp destination and port filter,
 *     including DNS answers (every resolved address is checked);
 *   - error responses do not carry the package's stack traces (source
 *     paths).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createServer } from '../../../src/server/create-server.js';

async function start(options = {}) {
  const app = createServer(options);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  return { port: app.server.address().port, close: app.close };
}

function request(port, method, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

function upgrade(port, path, headers = {}) {
  return new Promise((resolve) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version': '13',
        ...headers,
      },
    });
    req.on('upgrade', (res, socket) => {
      socket.destroy();
      resolve({ upgraded: true, status: res.statusCode });
    });
    req.on('response', (res) => {
      res.resume();
      resolve({ upgraded: false, status: res.statusCode });
    });
    req.on('error', () => resolve({ upgraded: false, status: 0 }));
    req.end();
  });
}

function barePost(port, url, bareHeaders = {}) {
  return request(port, 'POST', '/browser/bare/v3/', {
    'x-bare-url': url,
    'x-bare-headers': JSON.stringify(bareHeaders),
  });
}

function noCors(headers) {
  for (const name of Object.keys(headers)) {
    assert.ok(!name.toLowerCase().startsWith('access-control-'), `unexpected ${name}`);
  }
}

describe('server: Bare gateway', () => {
  it('only answers /browser/bare/v3/ and sends no CORS headers', async () => {
    const app = await start({ testOnly: { disableRateLimit: true } });
    try {
      for (const p of ['/browser/bare/', '/browser/bare/v3', '/browser/bare/v2/', '/browser/bare/x']) {
        const res = await request(app.port, 'GET', p);
        assert.equal(res.status, 404, p);
        noCors(res.headers);
      }
      const info = await request(app.port, 'GET', '/browser/bare/v3/');
      assert.notEqual(info.status, 404, 'the v3 endpoint is routed');
      assert.equal(info.headers['access-control-allow-origin'], undefined);
      noCors(info.headers);

      const preflight = await request(app.port, 'OPTIONS', '/browser/bare/v3/');
      assert.equal(preflight.status, 200);
      noCors(preflight.headers);

      const evil = await request(app.port, 'OPTIONS', '/browser/bare/v3/', { Origin: 'https://evil.example' });
      assert.equal(evil.status, 403);
      noCors(evil.headers);

      const crossSite = await request(app.port, 'OPTIONS', '/browser/bare/v3/', { 'Sec-Fetch-Site': 'cross-site' });
      assert.equal(crossSite.status, 403);

      const same = await request(app.port, 'OPTIONS', '/browser/bare/v3/', { Origin: `http://127.0.0.1:${app.port}` });
      assert.equal(same.status, 200);
      noCors(same.headers);
    } finally {
      await app.close();
    }
  });

  it('admits an operator-allowed embedding origin, still without CORS headers', async () => {
    const app = await start({
      allowedOrigins: ['https://allowed.example'],
      testOnly: { disableRateLimit: true },
    });
    try {
      const res = await request(app.port, 'OPTIONS', '/browser/bare/v3/', { Origin: 'https://allowed.example' });
      assert.equal(res.status, 200);
      noCors(res.headers);
    } finally {
      await app.close();
    }
  });

  it('refuses SSRF destinations and leaks no stack trace', async () => {
    let hits = 0;
    const target = http.createServer((req, res) => {
      hits += 1;
      res.end('TARGET-OK');
    });
    await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve));
    const targetPort = target.address().port;
    const app = await start({ testOnly: { disableRateLimit: true } });
    try {
      const cases = [
        `http://127.0.0.1:${targetPort}/`,
        `http://localhost:${targetPort}/`,
        'http://10.0.0.1/',
        'http://169.254.169.254/latest/meta-data/',
        'http://[::1]/',
        'http://example.com:22/',
      ];
      for (const url of cases) {
        const res = await barePost(app.port, url);
        assert.ok(res.status >= 400, `${url} must be refused, got ${res.status}`);
        assert.ok(!/\.js:\d+|at \w+ \(|bare-gateway|src[\\/]server/.test(res.body), `${url}: no stack trace`);
        let parsed = null;
        try { parsed = JSON.parse(res.body); } catch { /* not JSON */ }
        if (parsed) assert.equal('stack' in parsed, false, `${url}: no stack field`);
        assert.ok(!res.body.includes('TARGET-OK'), url);
      }
      assert.equal(hits, 0, 'no refused destination was contacted');
    } finally {
      await app.close();
      await new Promise((resolve) => target.close(resolve));
    }
  });

  it('proxies through v3 when local targets are explicitly allowed (test mode)', async () => {
    let hits = 0;
    const target = http.createServer((req, res) => {
      hits += 1;
      res.setHeader('x-target', 'yes');
      res.end('TARGET-OK');
    });
    await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve));
    const targetPort = target.address().port;
    const app = await start({
      testOnly: { allowLocalTargets: true, disableRateLimit: true },
    });
    try {
      const res = await barePost(app.port, `http://127.0.0.1:${targetPort}/`, {
        host: `127.0.0.1:${targetPort}`,
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers['x-bare-status'], '200');
      assert.equal(res.body, 'TARGET-OK');
      assert.ok(res.headers['x-bare-headers'].includes('x-target'));
      noCors(res.headers);
      assert.equal(hits, 1);
    } finally {
      await app.close();
      await new Promise((resolve) => target.close(resolve));
    }
  });

  it('refuses cross-origin and non-v3 upgrades, allows same-site upgrades', async () => {
    const app = await start({ testOnly: { disableRateLimit: true } });
    try {
      const evil = await upgrade(app.port, '/browser/bare/v3/', { Origin: 'https://evil.example' });
      assert.equal(evil.upgraded, false);
      assert.equal(evil.status, 403);

      const crossSite = await upgrade(app.port, '/browser/bare/v3/', { 'Sec-Fetch-Site': 'cross-site' });
      assert.equal(crossSite.upgraded, false);
      assert.equal(crossSite.status, 403);

      const wrongPath = await upgrade(app.port, '/browser/bare/');
      assert.equal(wrongPath.upgraded, false);
      assert.equal(wrongPath.status, 404);

      const same = await upgrade(app.port, '/browser/bare/v3/');
      assert.equal(same.upgraded, true);
      assert.equal(same.status, 101);
    } finally {
      await app.close();
    }
  });
});
