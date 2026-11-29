/**
 * A real two-browser Zoom Video SDK test, for once Potential's Video SDK keys
 * exist (nothing in it is mocked). Local only: it binds to 127.0.0.1.
 *
 *   ZOOM_VIDEO_SDK_KEY=… ZOOM_VIDEO_SDK_SECRET=… bun scripts/videosdk-two-browser/server.ts
 *
 * Then open http://localhost:4455/?name=Host&host=1 in one browser and
 * http://localhost:4455/?name=Guest in another (or a private window). Both join
 * the same throwaway session; check video, audio, mute, camera off, screen
 * share and leave in both directions. The JWT is signed here, server side, with
 * the same code AI Amplify uses (server/services/video/jwt.ts); the secret never
 * reaches the page. The page is served with the call pages' own CSP
 * (client/lib/csp.ts) and Permissions-Policy, so it also proves those headers.
 */
import { signVideoSdkJwt, videoSdkClaims } from '../../server/services/video/jwt'
import { CALL_PERMISSIONS_POLICY, callContentSecurityPolicy } from '../../client/lib/csp'

const key = process.env['ZOOM_VIDEO_SDK_KEY'] ?? ''
const secret = process.env['ZOOM_VIDEO_SDK_SECRET'] ?? ''
if (!key || !secret) {
  console.error('Set ZOOM_VIDEO_SDK_KEY and ZOOM_VIDEO_SDK_SECRET (Potential\'s Video SDK app) first.')
  process.exit(1)
}
const PORT = Number(process.env['PORT'] ?? 4455)
const TOPIC = process.env['TOPIC'] ?? `amtest${Date.now().toString(36)}`
const PASSCODE = 'am2browser'.slice(0, 10)

const built = await Bun.build({ entrypoints: [new URL('./page.ts', import.meta.url).pathname], target: 'browser', minify: true })
if (!built.success) {
  console.error(built.logs)
  process.exit(1)
}
const bundle = await built.outputs[0]!.text()
const html = await Bun.file(new URL('./index.html', import.meta.url).pathname).text()

Bun.serve({
  hostname: '127.0.0.1',
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url)
    const nonce = crypto.randomUUID().replace(/-/g, '')
    const headers = {
      'Content-Security-Policy': callContentSecurityPolicy(false, nonce),
      'Permissions-Policy': CALL_PERMISSIONS_POLICY,
      'Cache-Control': 'no-store',
    }
    if (url.pathname === '/') return new Response(html.replaceAll('__NONCE__', nonce), { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } })
    if (url.pathname === '/page.js') return new Response(bundle, { headers: { ...headers, 'Content-Type': 'text/javascript' } })
    if (url.pathname === '/token' && req.method === 'POST') {
      const body = (await req.json().catch(() => ({}))) as { host?: boolean; name?: string }
      const claims = videoSdkClaims({ appKey: key, topic: TOPIC, roleType: body.host ? 1 : 0, until: new Date(Date.now() + 3600_000), userKey: crypto.randomUUID() })
      return Response.json({ token: signVideoSdkJwt(claims, secret), topic: TOPIC, passcode: PASSCODE, userName: String(body.name ?? 'Tester').slice(0, 60) }, { headers })
    }
    return new Response('Not found', { status: 404 })
  },
})
console.log(`Two-browser test on http://localhost:${PORT}  (session ${TOPIC})`)
console.log(`  browser 1: http://localhost:${PORT}/?name=Host&host=1`)
console.log(`  browser 2: http://localhost:${PORT}/?name=Guest`)
