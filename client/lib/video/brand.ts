import { REDESIGN_ASSETS } from '@/lib/constants/content'

/**
 * Everything brand-specific about the call screens, in one place. The call
 * components themselves use only the app's own theme (the `ui-*` tokens in
 * app/globals.css, the kit in components/kit) and these values, so a sister
 * platform changes this file, its theme and lib/video/copy.ts, not the
 * components.
 */
export const callBrand = {
  /** Shown in copy as {brand}. */
  name: 'AI Amplify',
  /** The logo on light surfaces (lobby, device check). */
  logo: REDESIGN_ASSETS.logo,
  /** The logo on the call's dark stage: the white AI Amplify logo from the email redesign. */
  logoOnDark: { src: '/images/email-logo-white.png', alt: REDESIGN_ASSETS.logo.alt },
  /** Where "help" points from the error and device-check screens (signed in). */
  helpPath: '/dashboard/profile',
} as const
