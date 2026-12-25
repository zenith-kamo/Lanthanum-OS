/*
 * Public mount point for the Yoroxy browser application. Lanthanum OS is
 * served from the root of the same origin, so every Yoroxy page, asset,
 * service worker, proxy path, Wisp path and API endpoint lives under this
 * prefix.
 */
export const BASE_PATH = '/browser';
export const BASE_URL = BASE_PATH + '/';

/* Maps an incoming request path to the route path the server builds its
 * tables from (which are all relative to BASE_PATH). Returns null for a
 * path outside the Yoroxy mount. */
export function stripBasePath(pathname) {
  if (typeof pathname !== 'string') return null;
  if (pathname.startsWith(BASE_URL)) return pathname.slice(BASE_PATH.length);
  return null;
}

export function isBasePath(pathname) {
  return pathname === BASE_PATH || pathname.startsWith(BASE_URL);
}
