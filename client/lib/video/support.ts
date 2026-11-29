/**
 * What this browser can do, checked before the SDK is loaded, so the pre-join
 * screen can explain a problem in plain words. The SDK's own check
 * (ZoomVideo.checkSystemRequirements) runs too, once it has loaded.
 * Zoom supports the current and two previous versions of Chrome, Edge,
 * Firefox (desktop) and Safari: https://developers.zoom.us/docs/video-sdk/web/browser-support/
 */
export type SupportProblem = 'insecure' | 'no_media' | 'no_webassembly' | 'no_webrtc' | 'in_app_browser' | 'firefox_android'

export interface BrowserEnv {
  isSecureContext: boolean
  hasMediaDevices: boolean
  hasWebAssembly: boolean
  hasWebRTC: boolean
  userAgent: string
}

export function readBrowserEnv(): BrowserEnv {
  const w = typeof window === 'undefined' ? undefined : window
  return {
    isSecureContext: !!w?.isSecureContext,
    hasMediaDevices: !!w?.navigator?.mediaDevices?.getUserMedia,
    hasWebAssembly: typeof WebAssembly === 'object',
    hasWebRTC: typeof w?.RTCPeerConnection === 'function',
    userAgent: w?.navigator?.userAgent ?? '',
  }
}

export function browserProblems(env: BrowserEnv): SupportProblem[] {
  const out: SupportProblem[] = []
  if (!env.isSecureContext) out.push('insecure')
  if (!env.hasMediaDevices) out.push('no_media')
  if (!env.hasWebAssembly) out.push('no_webassembly')
  if (!env.hasWebRTC) out.push('no_webrtc')
  const ua = env.userAgent
  // In-app browsers (Instagram, Facebook, TikTok, LinkedIn) often block the camera.
  if (/(FBAN|FBAV|Instagram|Line\/|TikTok|LinkedInApp|musical_ly)/i.test(ua)) out.push('in_app_browser')
  if (/Android/i.test(ua) && /Firefox/i.test(ua)) out.push('firefox_android')
  return out
}

/** True when the browser is cross-origin isolated (SharedArrayBuffer): more videos at once, 720p. Not required. */
export const crossOriginIsolatedNow = () => typeof window !== 'undefined' && window.crossOriginIsolated === true
