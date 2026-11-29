/**
 * The call pages' own Content-Security-Policy (/session/<id>, /live/<id>),
 * set in next.config.ts on those routes only. Zoom's Video SDK compiles
 * WebAssembly codecs ('wasm-unsafe-eval', which allows WebAssembly and
 * nothing else, unlike 'unsafe-eval'), runs its media pipeline in blob:
 * workers and loads its codec libraries from source.zoom.us
 * (https://developers.zoom.us/docs/video-sdk/web/browser-support/, the CSP
 * section). Ported from Tatawwar (lib/csp.ts there).
 *
 * AI Amplify's other pages set no script policy (only frame-ancestors) and render
 * without a nonce, so the call pages allow this site's inline scripts
 * ('unsafe-inline', which Next's own bootstrap needs without a nonce) but no
 * other script host than Zoom's: third-party tags don't run next to the
 * camera. No connect-src: the SDK's https/wss traffic to *.zoom.us needs no
 * addition.
 */
export const CALL_SCRIPT_SOURCES = "https://source.zoom.us blob: 'wasm-unsafe-eval'"
export const CALL_WORKER_SOURCES = "'self' blob: https://source.zoom.us"

/** The call pages, where the camera, microphone and screen sharing are allowed (lib/csp.ts, next.config.ts). */
export const CALL_PATH = /^\/(session|live)\/[^/]+\/?$/

/** The call pages' policy. `nonce` is for the two-browser test page (scripts/videosdk-two-browser), which has one. */
export function callContentSecurityPolicy(dev = process.env.NODE_ENV === 'development', nonce?: string): string {
  return [
    `script-src 'self' ${nonce ? `'nonce-${nonce}'` : "'unsafe-inline'"} ${CALL_SCRIPT_SOURCES}${dev ? " 'unsafe-eval'" : ''}`,
    `worker-src ${CALL_WORKER_SOURCES}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; ')
}

/** The Permissions-Policy on the call pages: camera, microphone and screen sharing for this site. */
export const CALL_PERMISSIONS_POLICY = 'camera=(self), microphone=(self), display-capture=(self), autoplay=(self), geolocation=(), browsing-topics=()'
