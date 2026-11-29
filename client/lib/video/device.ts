/**
 * What this device can do (FYA's device fixes, client/app/components/
 * mentorship/session/device.ts). Kept apart from the Zoom engine: that module
 * imports the Video SDK, which touches `window` as it loads, and the pre-call
 * screens are also rendered on the server.
 */

/**
 * A phone or tablet. iOS lists every lens (ultra-wide, telephoto…) as its own
 * camera, which means nothing to a learner; these devices get front / back
 * instead. iPadOS reports itself as a Mac, so a touch-capable "Mac" counts.
 */
export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

/** Screen sharing needs getDisplayMedia, which phones and tablets don't have. */
export function canShareScreen(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function'
}

/** Mocked calls (NEXT_PUBLIC_VIDEO_SDK_MOCK=1): screenshots and checks without Zoom keys. Never set in production builds. */
export const usingMockVideo = () => process.env.NEXT_PUBLIC_VIDEO_SDK_MOCK === '1'
