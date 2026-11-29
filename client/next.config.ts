import type { NextConfig } from 'next'
import { config as loadEnv } from 'dotenv'
import path from 'path'
import { CALL_PERMISSIONS_POLICY, callContentSecurityPolicy } from './lib/csp'

loadEnv({ path: path.resolve(__dirname, '../.env'), override: false })

// Where the API server is reachable from this Next server (in Docker, the
// compose service name). Read when the app is built: the browser only ever
// talks to this site, which forwards /api and /uploads there, so the
// session cookie is first-party.
const API_INTERNAL_URL = (process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:5000').replace(/\/$/, '')

const config: NextConfig = {
  // Don't advertise the framework in every response.
  poweredByHeader: false,
  output: 'standalone',
  // Monorepo: `next` is hoisted to the workspace root node_modules. Trace from
  // the repo root so the standalone bundle includes it (otherwise the runtime
  // crashes with "Cannot find module 'next'"). This nests the output under
  // client/, which the Dockerfile copy paths account for.
  outputFileTracingRoot: path.join(__dirname, '..'),
  typescript: {
    tsconfigPath: '../tsconfig.json',
  },
  allowedDevOrigins: [
    '*.replit.dev',
    '*.repl.co',
    '*.sisko.replit.dev',
    '*.picard.replit.dev',
    '*.kirk.replit.dev',
    '*.janeway.replit.dev',
    '*.worf.replit.dev',
    '*.spock.replit.dev',
    '*.riker.replit.dev',
  ],
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${API_INTERNAL_URL}/api/:path*` },
      { source: '/uploads/:path*', destination: `${API_INTERNAL_URL}/uploads/:path*` },
    ]
  },
  // public/images file names are not content-hashed, so cache for a day and
  // revalidate in the background for a week rather than forever.
  async headers() {
    return [
      // Signed-in areas and one-off links stay out of search results.
      ...['/dashboard/:path*', '/dashboard', '/admin/:path*', '/admin', '/mentor/:path*', '/mentor', '/partner/:path*', '/partner', '/login', '/unsubscribe', '/session/:path*', '/live/:path*'].map((source) => ({
        source,
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
      })),
      {
        source: '/images/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }],
      },
      {
        // Every page (the /api responses get theirs from the API's helmet).
        // No other site can frame this one, so none can trick an admin into
        // clicking through an invisible page.
        source: '/((?!api/).*)',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // The microphone stays available to this site (talking to Anna, dictation).
          // Camera and microphone stay available to this site (examiner video, dictation).
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=(), browsing-topics=()' },
          ...(process.env.NODE_ENV === 'production'
            ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]
            : []),
        ],
      },
      // The call pages only (Zoom Video SDK, views/video): screen sharing on
      // top of the camera and microphone, and the call's own script policy
      // (lib/csp.ts). Listed after the page rule so these headers win here.
      // No COOP/COEP: the SDK works without SharedArrayBuffer (patchJsMedia +
      // enforceMultipleVideos), and cross-origin isolation would break
      // embeds and third-party images.
      ...['/session/:path*', '/live/:path*'].map((source) => ({
        source,
        headers: [
          { key: 'Permissions-Policy', value: CALL_PERMISSIONS_POLICY },
          { key: 'Content-Security-Policy', value: callContentSecurityPolicy() },
        ],
      })),
    ]
  },
  env: {
    NEXT_PUBLIC_AI_BACKEND_URL: process.env.NEXT_PUBLIC_AI_BACKEND_URL,
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_HUMAN_MENTORS_ENABLED: process.env.NEXT_PUBLIC_HUMAN_MENTORS_ENABLED,
  },
}

export default config
