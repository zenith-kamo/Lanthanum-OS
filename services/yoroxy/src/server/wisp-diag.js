/*
 * In-memory diagnostics for the Wisp WebSocket upgrade. A read-only JSON
 * endpoint (/browser/api/wisp-diag) reports the most recent accepted and
 * rejected upgrades so a client without DevTools or server console access
 * (the /help.html page) can tell whether an upgrade reached the server and
 * why it was refused. Nothing about visitors is stored.
 */
import { BASE_URL } from './base-path.js';

export const WISP_DIAG_PATH = BASE_URL + 'api/wisp-diag';
const RECENT_MS = 30_000;

const state = {
  acceptedCount: 0,
  rejectedCount: 0,
  plainRequestCount: 0,
  lastAcceptedAt: 0,
  lastPlainRequestAt: 0,
  lastRejection: null,
};

export function recordWispAccepted() {
  state.acceptedCount += 1;
  state.lastAcceptedAt = Date.now();
}

/*
 * A request to the Wisp path that arrived as plain HTTP, not as a
 * WebSocket upgrade (no Connection: Upgrade). Node only emits `upgrade`
 * when both headers are intact, so without this counter such a request
 * looks identical to one that never arrived - typically a reverse proxy
 * that forwarded the URL but dropped the upgrade headers.
 */
export function recordWispPlainRequest() {
  state.plainRequestCount += 1;
  state.lastPlainRequestAt = Date.now();
}

export function recordWispRejection(status, reason) {
  state.rejectedCount += 1;
  state.lastRejection = { status, reason: String(reason || ''), at: Date.now() };
}

export function isWispDiagPath(req) {
  if (typeof req.url !== 'string') return false;
  let pathname;
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch {
    return false;
  }
  return pathname === WISP_DIAG_PATH;
}

export function createWispDiagHandler({ trustedProxy = 0, local = false } = {}) {
  return function handleWispDiag(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.setHeader('Allow', 'GET, HEAD');
      res.end();
      return;
    }
    const now = Date.now();
    const last = state.lastRejection;
    const recentRejection = last && now - last.at <= RECENT_MS
      ? { status: last.status, reason: last.reason, ageMs: now - last.at }
      : null;
    const body = JSON.stringify({
      mode: local ? 'local' : 'public',
      trustedProxy,
      acceptedCount: state.acceptedCount,
      rejectedCount: state.rejectedCount,
      plainRequestCount: state.plainRequestCount,
      lastAcceptedAgeMs: state.lastAcceptedAt ? now - state.lastAcceptedAt : null,
      lastPlainRequestAgeMs: state.lastPlainRequestAt ? now - state.lastPlainRequestAt : null,
      lastRejection: recentRejection,
    });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Length', Buffer.byteLength(body));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(req.method === 'HEAD' ? undefined : body);
  };
}
