/*
 * The Bare server that Ultraviolet uses when Scramjet cannot reach Wisp.
 *
 * Ultraviolet's stock transport (epoxy) needs a Wisp WebSocket, the very
 * path that is unavailable in the situation this fallback exists for.
 * Bare instead makes ordinary HTTP requests under /browser/bare/v3/ and
 * upgrades a normal WebSocket for ws(s): destinations, so it works as
 * long as the site itself is reachable through the reverse proxy.
 *
 * The Bare server is an SSRF-relevant proxy like Wisp, so the same
 * rules apply here:
 *   - only this site (or an operator-allowed origin) may call it;
 *   - only http/https/ws/wss and the configured destination ports;
 *   - every destination, IP literal or DNS answer, goes through the
 *     Wisp filter (allowed_addresses / is_ip_blocked);
 *   - no CORS headers are sent: the browser pages calling it are on
 *     this same origin.
 *
 * The package is CommonJS and relatively heavy, so it is imported on
 * the first request for /browser/bare/, never at start-up.
 */
import dns from 'node:dns';
import { createRateLimiter } from './rate-limit.js';
import { clientKey, isAllowedOrigin, isSameSiteRequest } from './request-guard.js';
import { count } from './metrics.js';
import { allowed_addresses, check_stream_request } from './wisp/server/filter.js';
import { stream_types } from './wisp/packet.js';

export const BARE_PATH = '/browser/bare/';

/* Same depth as the plain-HTTP bucket: a page load makes many small
 * envelope requests, so per-request limits stay out of ordinary use. */
const BARE_RATE_LIMIT = Object.freeze({ capacity: 1200, refillPerSecond: 200 });
const BARE_UPGRADE_RATE_LIMIT = Object.freeze({ capacity: 300, refillPerSecond: 60 });
const SUPPORTED_PROTOCOLS = new Set(['http:', 'https:', 'ws:', 'wss:']);

function rawResponse(socket, status, statusText, body) {
  const payload = Buffer.from(body);
  socket.end(
    `HTTP/1.1 ${status} ${statusText}\r\n` +
    'Content-Type: text/plain; charset=utf-8\r\n' +
    `Content-Length: ${payload.length}\r\n` +
    'Connection: close\r\n' +
    'Cache-Control: no-store\r\n' +
    'X-Content-Type-Options: nosniff\r\n\r\n' +
    payload.toString('utf8'),
  );
}

function denyJson(res, status, message) {
  const payload = Buffer.from(JSON.stringify({ error: message }));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(payload.length),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
}

export function createBareGateway({
  trustedProxy = 0,
  trustedProxySources = null,
  allowedOrigins = null,
  allowLocalTargets = false,
  destinationCidrs = null,
  destinationAccess = null,
  destinationPorts = null,
  disableRateLimit = false,
  local = false,
} = {}) {
  const access = destinationAccess ?? {};
  const policy = allowLocalTargets
    ? true
    : {
      loopback: Boolean(access.loopback),
      private: Boolean(access.private),
      linkLocal: Boolean(access.linkLocal),
      carrierGradeNat: Boolean(access.private),
      // Unlike Wisp, a visitor on this machine gets no implicit
      // loopback access through Bare: the fallback is reachable from
      // any visitor and has no per-connection identity beyond the
      // request. Operators who want local destinations can allow
      // them explicitly with DESTINATION_ACCESS.
      ownAddress: false,
    };
  const connection = { destinationPolicy: policy, destinationCidrs };

  function checkDestination(remote) {
    if (!SUPPORTED_PROTOCOLS.has(remote.protocol)) {
      throw new RangeError('Unsupported protocol');
    }
    const hostname = remote.hostname.replace(/^\[(.*)\]$/, '$1');
    const port = remote.port
      ? Number(remote.port)
      : (remote.protocol === 'https:' || remote.protocol === 'wss:' ? 443 : 80);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new RangeError('Invalid port');
    }
    // Run the filter's own pre-DNS checks (blocked ports, destination
    // port policy, hostname shape) without duplicating the lists here.
    // check_stream_request answers 0 when the request may proceed.
    const blocked = check_stream_request(stream_types.TCP, hostname, port, destinationPorts);
    if (blocked) throw new RangeError('Forbidden destination');
    // IP literals never pass through lookup, so they are judged here.
    if (isIpLiteral(hostname) && allowed_addresses(connection, [hostname]).length === 0) {
      throw new RangeError('Forbidden destination');
    }
  }

  function isIpLiteral(host) {
    return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':');
  }

  function lookup(hostname, options, callback) {
    let opts = options;
    let done = callback;
    if (typeof options === 'function') {
      done = options;
      opts = {};
    }
    const numericFamily = typeof opts === 'number';
    const all = !numericFamily && opts && typeof opts === 'object' && opts.all === true;
    const family = numericFamily ? opts : (opts && opts.family) || 0;
    const hints = !numericFamily && opts && typeof opts === 'object' ? opts.hints : 0;
    dns.lookup(hostname, { family, hints, all: true, verbatim: true }, (err, addresses) => {
      if (err) {
        if (all) done(err);
        else done(err, '', family || 4);
        return;
      }
      const list = Array.isArray(addresses) ? addresses : [];
      const allowed = new Set(allowed_addresses(connection, list.map((a) => a.address)));
      const kept = list.filter((a) => allowed.has(a.address));
      if (kept.length === 0) {
        const blocked = new Error('Forbidden destination address');
        blocked.code = 'EBLOCKED';
        if (all) done(blocked);
        else done(blocked, '', family || 4);
        return;
      }
      if (all) done(null, kept);
      else done(null, kept[0].address, kept[0].family);
    });
  }

  const httpLimiter = disableRateLimit || local
    ? null : createRateLimiter(BARE_RATE_LIMIT);
  const upgradeLimiter = disableRateLimit || local
    ? null : createRateLimiter(BARE_UPGRADE_RATE_LIMIT);
  const upgradedSockets = new Set();
  let server = null;
  let closed = false;

  async function load() {
    if (closed) throw new Error('Bare gateway is closed');
    if (!server) {
      const { createBareServer } = await import('@tomphttp/bare-server-node');
      server = createBareServer(BARE_PATH, {
        logErrors: false,
        filterRemote: async (remote) => { checkDestination(remote); },
        lookup,
        legacySupport: false,
        // The package's own limiter trusts X-Forwarded-For from any
        // caller and is far too tight for one browser shell; this
        // server has its own per-client limit above. Clearing the
        // limiter makes checkRateLimit() a no-op.
        connectionLimiter: { maxConnectionsPerIP: 1_000_000_000, windowDuration: 60, blockDuration: 1 },
      });
      server.rateLimiter = null;
      if (closed) server.close();
    }
    return server;
  }

  function allowed(req) {
    return isSameSiteRequest(req, trustedProxy, trustedProxySources) ||
      isAllowedOrigin(req, allowedOrigins);
  }

  function allowRequest(req, res, limiter) {
    if (limiter) {
      const key = clientKey(req, trustedProxy, trustedProxySources);
      if (!limiter.take(key)) {
        count('bare_rate_refused');
        res.setHeader('Retry-After', String(limiter.retryAfterSeconds(key)));
        denyJson(res, 429, 'too many requests');
        return false;
      }
    }
    return true;
  }

  /*
   * The bare-server-node error handler serialises error.stack into JSON
   * responses, which names this server's source paths. The gateway wraps
   * the error-status JSON bodies just enough to drop the stack field (and
   * to fix Content-Length after shrinking the body). Non-JSON and successful
   * responses stream through untouched.
   */
  function sanitizeErrorJson(text) {
    try {
      const value = JSON.parse(text);
      if (value && typeof value === 'object' && !Array.isArray(value) && 'stack' in value) {
        delete value.stack;
        return JSON.stringify(value);
      }
    } catch { /* not JSON: leave as is */ }
    return text;
  }

  function stripCors(res) {
    const rawWriteHead = res.writeHead;
    const rawSetHeader = res.setHeader;
    const rawWrite = res.write;
    const rawEnd = res.end;
    let pending = null;
    let buffered = [];
    let bufferedBytes = 0;
    const MAX_ERROR_BUFFER = 1024 * 1024;

    const flushPending = () => {
      if (!pending) return;
      const { statusCode, message, fields } = pending;
      pending = null;
      const chunks = buffered;
      buffered = [];
      bufferedBytes = 0;
      if (message === undefined) rawWriteHead.call(res, statusCode, fields);
      else rawWriteHead.call(res, statusCode, message, fields);
      for (const chunk of chunks) rawWrite.call(res, chunk);
    };

    res.writeHead = function writeHead(statusCode, statusMessage, headers) {
      let message = statusMessage;
      let fields = headers;
      if (statusMessage && typeof statusMessage === 'object') {
        fields = statusMessage;
        message = undefined;
      }
      let jsonError = false;
      if (fields && typeof fields === 'object') {
        const filtered = {};
        for (const [name, value] of Object.entries(fields)) {
          if (/^access-control-/i.test(name)) continue;
          if (name.toLowerCase() === 'content-type' && typeof value === 'string' &&
              value.toLowerCase().includes('application/json')) jsonError = true;
          filtered[name] = value;
        }
        fields = filtered;
      }
      if (statusCode >= 400 && jsonError) {
        pending = { statusCode, message, fields };
        return this;
      }
      return message === undefined
        ? rawWriteHead.call(this, statusCode, fields)
        : rawWriteHead.call(this, statusCode, message, fields);
    };
    res.setHeader = function setHeader(name, value) {
      if (/^access-control-/i.test(String(name))) return this;
      return rawSetHeader.call(this, name, value);
    };
    res.write = function write(chunk, encoding, callback) {
      if (pending) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8');
        buffered.push(buf);
        bufferedBytes += buf.length;
        if (bufferedBytes > MAX_ERROR_BUFFER) flushPending();
        if (typeof encoding === 'function') encoding();
        else if (typeof callback === 'function') callback();
        return true;
      }
      return rawWrite.apply(this, arguments);
    };
    res.end = function end(chunk, encoding, callback) {
      if (pending) {
        if (chunk !== undefined && chunk !== null && typeof chunk !== 'function') {
          buffered.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8'));
        }
        const { statusCode, message, fields } = pending;
        pending = null;
        const body = Buffer.from(sanitizeErrorJson(Buffer.concat(buffered).toString('utf8')), 'utf8');
        buffered = [];
        bufferedBytes = 0;
        const clean = {};
        for (const [name, value] of Object.entries(fields || {})) {
          if (name.toLowerCase() === 'content-length') continue;
          clean[name] = value;
        }
        clean['Content-Length'] = String(body.length);
        if (message === undefined) rawWriteHead.call(this, statusCode, clean);
        else rawWriteHead.call(this, statusCode, message, clean);
        const cb = typeof chunk === 'function' ? chunk : callback;
        return rawEnd.call(this, body, cb);
      }
      return rawEnd.apply(this, arguments);
    };
  }

  function isV3Path(rawUrl) {
    if (typeof rawUrl !== 'string') return false;
    const pathname = rawUrl.split('?')[0];
    return pathname === BARE_PATH + 'v3/' || pathname.startsWith(BARE_PATH + 'v3/');
  }

  async function handleRequest(req, res) {
    if (!isV3Path(req.url)) {
      denyJson(res, 404, 'not found');
      return;
    }
    if (!allowed(req)) {
      denyJson(res, 403, 'Cross-origin Bare requests are not allowed');
      return;
    }
    if (!allowRequest(req, res, httpLimiter)) return;
    stripCors(res);
    const loaded = await load();
    if (closed) {
      denyJson(res, 503, 'Server is closing');
      return;
    }
    try {
      await loaded.routeRequest(req, res);
    } catch {
      if (!res.headersSent) denyJson(res, 500, 'Bare request failed');
      else res.destroy();
    }
  }

  async function handleUpgrade(req, socket, head) {
    if (!isV3Path(req.url)) {
      rawResponse(socket, 404, 'Not Found', 'not found');
      return;
    }
    if (!allowed(req)) {
      rawResponse(socket, 403, 'Forbidden', 'Cross-origin Bare requests are not allowed');
      return;
    }
    if (upgradeLimiter) {
      const key = clientKey(req, trustedProxy, trustedProxySources);
      if (!upgradeLimiter.take(key)) {
        count('bare_rate_refused');
        rawResponse(socket, 429, 'Too Many Requests', 'too many requests');
        return;
      }
    }
    const loaded = await load();
    if (closed || socket.destroyed) {
      socket.destroy();
      return;
    }
    upgradedSockets.add(socket);
    socket.once('close', () => upgradedSockets.delete(socket));
    await loaded.routeUpgrade(req, socket, head);
  }

  function close() {
    closed = true;
    if (server) server.close();
    if (httpLimiter) httpLimiter.dispose();
    if (upgradeLimiter) upgradeLimiter.dispose();
    for (const socket of upgradedSockets) socket.destroy();
    upgradedSockets.clear();
  }

  return { handleRequest, handleUpgrade, close };
}
