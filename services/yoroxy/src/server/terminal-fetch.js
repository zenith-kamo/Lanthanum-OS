/*
 * HTTP fetch bridge for the Lanthanum Terminal's curl command.
 *
 * The Lanthanum OS page is served from its own origin (file: or another
 * loopback port), so browsers refuse to read cross-origin responses from a
 * page. This endpoint, mounted in local mode only, performs the request on
 * the caller's behalf and returns it as JSON.
 *
 * Requests are accepted only from an origin that is the null origin (file:),
 * loopback (localhost / 127.x / ::1), this server's own origin, or one listed
 * in ALLOWED_ORIGINS. Only http: and https: targets are fetched, the response
 * body is capped, and a timeout bounds every request.
 */
import { isAllowedOrigin } from './request-guard.js';
import { BASE_URL } from './base-path.js';

export const TERMINAL_FETCH_PATH = BASE_URL + 'api/terminal-fetch';

const MAX_REQUEST_BYTES = 1024 * 1024;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;
const MAX_HEADERS = 64;
const MAX_HEADER_VALUE = 8192;
const MAX_CONCURRENT = 16;
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const FORBIDDEN_REQUEST_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'proxy-connection',
  'proxy-authorization',
  'te',
  'trailer',
  'accept-encoding',
]);
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const TEXTUAL_TYPE =
  /^(?:text\/|application\/(?:json|xml|javascript|ecmascript|x-www-form-urlencoded|yaml|toml|graphql|ld\+json)|image\/svg\+xml)|(?:\+json|\+xml)(?:;|$)/i;

/** True when the request targets the terminal fetch endpoint. */
export function isTerminalFetchPath(req) {
  if (typeof req.url !== 'string') return false;
  let pathname;
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch {
    return false;
  }
  return pathname === TERMINAL_FETCH_PATH;
}

function isLoopbackHost(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '::1' || /^127(?:\.\d{1,3}){3}$/.test(host);
}

/* Whether the request may use this endpoint (see the file comment). */
function originAllowed(req, allowedOrigins) {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  if (origin === 'null') return true;
  if (isAllowedOrigin(req, allowedOrigins)) return true;
  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (isLoopbackHost(url.hostname)) return true;
  const host = req.headers.host;
  return typeof host === 'string' && url.host.toLowerCase() === host.toLowerCase();
}

function sendJson(req, res, status, payload, origin = null) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.end(req.method === 'HEAD' ? undefined : body);
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readRequestBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_REQUEST_BYTES) throw new HttpError(413, 'リクエストが大きすぎます');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function cleanHeaders(raw) {
  const headers = {};
  if (raw === undefined) return headers;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, 'headers の形式が不正です');
  }
  let count = 0;
  for (const [name, value] of Object.entries(raw)) {
    if (++count > MAX_HEADERS) throw new HttpError(400, 'ヘッダーが多すぎます');
    const lower = name.toLowerCase();
    if (!HEADER_NAME.test(lower)) throw new HttpError(400, `不正なヘッダー名です: ${name}`);
    if (FORBIDDEN_REQUEST_HEADERS.has(lower)) {
      throw new HttpError(400, `このヘッダーは指定できません: ${name}`);
    }
    if (typeof value !== 'string' || value.length > MAX_HEADER_VALUE || /[\r\n\0]/.test(value)) {
      throw new HttpError(400, `ヘッダーの値が不正です: ${name}`);
    }
    headers[lower] = value;
  }
  return headers;
}

function parseRequest(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'JSON を解析できません');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new HttpError(400, 'リクエストの形式が不正です');
  }
  if (typeof data.url !== 'string' || data.url.length === 0 || data.url.length > 8192) {
    throw new HttpError(400, 'URL を指定してください');
  }
  let url;
  try {
    url = new URL(data.url);
  } catch {
    throw new HttpError(400, 'URL の形式が不正です');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HttpError(400, 'http:// または https:// の URL のみ対応しています');
  }
  if (url.username || url.password) {
    throw new HttpError(400, 'URL にユーザー情報は含められません（-u を使用してください）');
  }
  const method =
    data.method === undefined || data.method === null ? 'GET' : String(data.method).toUpperCase();
  if (!METHODS.has(method)) throw new HttpError(400, `対応していないメソッドです: ${method}`);
  let body;
  if (data.body !== undefined && data.body !== null) {
    if (typeof data.body !== 'string') throw new HttpError(400, 'body は文字列で指定してください');
    if (Buffer.byteLength(data.body) > MAX_REQUEST_BYTES) {
      throw new HttpError(413, 'リクエストボディが大きすぎます');
    }
    if (method === 'GET' || method === 'HEAD') {
      throw new HttpError(400, `${method} にボディは指定できません`);
    }
    body = data.body;
  }
  let timeoutMs = Number(data.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) timeoutMs = DEFAULT_TIMEOUT_MS;
  timeoutMs = Math.min(Math.max(timeoutMs, 1000), MAX_TIMEOUT_MS);
  return { url, method, headers: cleanHeaders(data.headers), body, timeoutMs };
}

async function readUpstream(upstream) {
  if (!upstream.body) return { buffer: Buffer.alloc(0), truncated: false };
  const reader = upstream.body.getReader();
  const chunks = [];
  let size = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > MAX_RESPONSE_BYTES) {
        const take = MAX_RESPONSE_BYTES - size;
        if (take > 0) chunks.push(Buffer.from(value.subarray(0, take)));
        size += take;
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(Buffer.from(value));
      size += value.byteLength;
    }
  } finally {
    reader.releaseLock?.();
  }
  return { buffer: Buffer.concat(chunks), truncated };
}

function describeFetchError(err, timedOut, timeoutMs) {
  if (timedOut) return `タイムアウトしました (${timeoutMs} ms)`;
  const cause = err?.cause;
  const code = cause?.code || cause?.errno;
  const detail = code || cause?.message || err?.message || String(err);
  return `接続できませんでした: ${detail}`;
}

export function createTerminalFetchHandler({ allowedOrigins = null } = {}) {
  let active = 0;

  return async function handleTerminalFetch(req, res) {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : null;
    if (!originAllowed(req, allowedOrigins)) {
      sendJson(req, res, 403, { error: 'このオリジンからは利用できません' }, null);
      return;
    }
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        res.setHeader('Access-Control-Max-Age', '600');
        res.setHeader('Vary', 'Origin');
        if (req.headers['access-control-request-private-network'] === 'true') {
          res.setHeader('Access-Control-Allow-Private-Network', 'true');
        }
      }
      res.end();
      return;
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, OPTIONS');
      sendJson(req, res, 405, { error: 'method not allowed' }, origin);
      return;
    }
    const contentType = String(req.headers['content-type'] || '');
    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
      sendJson(req, res, 415, { error: 'Content-Type: application/json を指定してください' }, origin);
      return;
    }
    if (active >= MAX_CONCURRENT) {
      sendJson(req, res, 503, { error: '同時に実行できるリクエストの上限に達しました' }, origin);
      return;
    }

    active++;
    let timedOut = false;
    let timer = null;
    let finished = false;
    let timeoutMs = DEFAULT_TIMEOUT_MS;
    const controller = new AbortController();
    const abortOnClose = () => {
      if (!finished) controller.abort();
    };
    res.on('close', abortOnClose);
    try {
      const raw = await readRequestBody(req);
      const parsed = parseRequest(raw);
      timeoutMs = parsed.timeoutMs;
      const { url, method, headers, body } = parsed;
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      timer.unref?.();

      const upstream = await fetch(url, {
        method,
        headers,
        body,
        redirect: 'follow',
        signal: controller.signal,
      });
      const { buffer, truncated } = await readUpstream(upstream);
      finished = true;
      if (res.destroyed || res.writableEnded) return;
      const type = upstream.headers.get('content-type') || '';
      const textual = TEXTUAL_TYPE.test(type);
      sendJson(
        req,
        res,
        200,
        {
          url: upstream.url || url.href,
          status: upstream.status,
          statusText: upstream.statusText,
          headers: [...upstream.headers.entries()].map(([name, value]) => [name, value]),
          body: textual ? buffer.toString('utf8') : buffer.toString('base64'),
          encoding: textual ? 'utf8' : 'base64',
          size: buffer.length,
          truncated,
        },
        origin,
      );
    } catch (err) {
      finished = true;
      if (res.destroyed || res.writableEnded) return;
      if (err instanceof HttpError) {
        sendJson(req, res, err.status, { error: err.message }, origin);
      } else {
        sendJson(req, res, 502, { error: describeFetchError(err, timedOut, timeoutMs) }, origin);
      }
    } finally {
      finished = true;
      if (timer) clearTimeout(timer);
      res.removeListener('close', abortOnClose);
      active--;
    }
  };
}
