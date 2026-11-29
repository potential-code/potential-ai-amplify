import { describe, it, expect } from 'bun:test'
import { NextRequest } from 'next/server'
import { proxy, config as proxyConfig } from '../../../proxy'
import { CALL_PATH, callContentSecurityPolicy } from '../../csp'
import { joinLinkProps, isPlatformLink } from '../joinLink'
import { browserProblems } from '../support'
import { joinErrorKind } from '../callEngine'
import { callBrand } from '../brand'
import { callT, callLocales } from '../copy'
import nextConfig from '../../../next.config'
import { nextForRole } from '../../returnPath'

const ORIGIN = 'https://aiamplify.potential.org'
const SESSION = '/session/7f1c2b8e-1d2a-4f3b-9c4d-5e6f7a8b9c0d'

/** The value Next sends for `key` on `path`: every matching rule applies in order, a later one overrides. */
async function headerFor(path: string, key: string): Promise<string | undefined> {
  const rules = await nextConfig.headers!()
  let value: string | undefined
  for (const r of rules) {
    const re = new RegExp(`^${r.source.replace(/:path\*/g, '.*').replace(/:path\+/g, '.+').replace(/\(\(\?!api\/\)\.\*\)/, '(?!api/).*')}$`)
    if (!re.test(path)) continue
    for (const h of r.headers) if (h.key === key) value = h.value
  }
  return value
}

describe('call pages: headers scoped to /session and /live only', () => {
  it('gives the call pages the Video SDK script policy, and leaves every other page as it was', async () => {
    for (const path of [SESSION, '/live/abc']) {
      const csp = (await headerFor(path, 'Content-Security-Policy'))!
      expect(csp).toContain("'wasm-unsafe-eval'")
      expect(csp).toContain('https://source.zoom.us')
      expect(csp).toContain("worker-src 'self' blob: https://source.zoom.us")
      expect(csp).not.toMatch(/'unsafe-eval'/)
      for (const rule of ["object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'self'"]) expect(csp).toContain(rule)
    }
    for (const path of ['/dashboard/sessions', '/', '/sessionx/1']) expect(await headerFor(path, 'Content-Security-Policy')).toBe("frame-ancestors 'self'")
    expect(CALL_PATH.test('/live/abc')).toBe(true)
    expect(CALL_PATH.test('/live/abc/x')).toBe(false)
  })

  it('uses a nonce instead of inline scripts when it has one', () => {
    const csp = callContentSecurityPolicy(false, 'N0NCE')
    expect(csp).toContain("'nonce-N0NCE'")
    expect(csp).not.toContain("'unsafe-inline'")
  })

  it('sends signed-out visitors of a call page to sign in and back', () => {
    for (const path of [SESSION, '/live/abc']) {
      const res = proxy(new NextRequest(`${ORIGIN}${path}`))
      expect([302, 307]).toContain(res.status)
      const to = new URL(res.headers.get('location')!)
      expect(to.pathname).toBe('/login')
      expect(to.searchParams.get('next')).toBe(path)
    }
    expect(proxyConfig.matcher).toContain('/session/:path*')
    expect(proxyConfig.matcher).toContain('/live/:path*')
    // Mentors, learners and admins all come back to the call after signing in.
    for (const role of ['sme', 'mentor', 'admin'] as const) expect(nextForRole(SESSION, role)).toBe(SESSION)
    expect(nextForRole('/sessionx', 'sme')).toBeNull()
  })

  it('allows screen sharing on the call pages only', async () => {
    expect(await headerFor(SESSION, 'Permissions-Policy')).toContain('camera=(self)')
    expect(await headerFor('/live/abc', 'Permissions-Policy')).toContain('display-capture=(self)')
    expect(await headerFor('/dashboard/sessions', 'Permissions-Policy')).not.toContain('display-capture')
  })
})

describe('join buttons', () => {
  it('opens the call page in the same tab, any other link in a new one', () => {
    expect(joinLinkProps(`${ORIGIN}${SESSION}`, 'platform')).toEqual({ href: SESSION })
    expect(joinLinkProps('https://meet.example.com/x', 'fallback')).toEqual({ href: 'https://meet.example.com/x', target: '_blank', rel: 'noopener noreferrer' })
    expect(isPlatformLink('platform')).toBe(true)
    expect(isPlatformLink('fallback')).toBe(false)
  })
})

describe('browser and join problems', () => {
  const ok = { isSecureContext: true, hasMediaDevices: true, hasWebAssembly: true, hasWebRTC: true, userAgent: 'Mozilla/5.0 Chrome/141' }
  it('names what is missing', () => {
    expect(browserProblems(ok)).toEqual([])
    expect(browserProblems({ ...ok, isSecureContext: false })).toContain('insecure')
    expect(browserProblems({ ...ok, userAgent: 'Mozilla/5.0 (Linux; Android 14) Firefox/140' })).toContain('firefox_android')
    expect(browserProblems({ ...ok, userAgent: 'Mozilla/5.0 Instagram 300' })).toContain('in_app_browser')
  })
  it('maps SDK failures to plain explanations', () => {
    expect(joinErrorKind({ name: 'NotAllowedError' })).toBe('permission')
    expect(joinErrorKind({ errorCode: 200, reason: 'invalid token' })).toBe('token')
    expect(joinErrorKind({ errorCode: 4004 })).toBe('ended')
    expect(joinErrorKind({ reason: 'websocket closed' })).toBe('network')
    expect(joinErrorKind(new Error('?'))).toBe('unknown')
    for (const lang of callLocales) {
      const t = callT(lang)
      for (const k of ['permission', 'network', 'unsupported', 'token', 'ended', 'unknown'] as const) expect(t.joinFailed[k].length).toBeGreaterThan(5)
    }
  })
})

describe('brand config', () => {
  it('keeps the brand in one place, the copy brand-free, and the dark-stage logo white', () => {
    expect(callBrand.name).toBe('AI Amplify')
    expect(callBrand.logoOnDark.src).toBe('/images/email-logo-white.png')
    const en = JSON.stringify(callT('en'))
    for (const other of ['Tatawwar', 'AI Amplify', 'Hadafi', 'Amplify']) expect(en).not.toContain(other)
    expect(en).toContain('{brand}')
    // English only: a ?lang=ar visitor gets English, not an RTL page of English words.
    expect(callLocales).toEqual(['en'])
  })
})
