/*global Ultraviolet*/
/*
 * Ultraviolet configuration for the fallback browser at /browser/uv.html.
 *
 * The service worker is registered with scope /browser/uv/ and routes only
 * this prefix, so it never competes with the Scramjet worker that controls
 * /browser/. Every URL the worker injects into a proxied page is an
 * absolute /browser/uv/... path, and the proxy prefix lives below that
 * same scope.
 */
self.__uv$config = {
  prefix: '/browser/uv/service/',
  encodeUrl: Ultraviolet.codec.xor.encode,
  decodeUrl: Ultraviolet.codec.xor.decode,
  handler: '/browser/uv/uv.handler.js',
  client: '/browser/uv/uv.client.js',
  bundle: '/browser/uv/uv.bundle.js',
  config: '/browser/uv/uv.config.js',
  sw: '/browser/uv/uv.sw.js',
  bare: '/browser/bare/',
};
