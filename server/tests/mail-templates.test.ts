import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { BRAND } from '../mail/brand'
import { renderMail, htmlToText, TEMPLATES_DIR } from '../mail/render'
import { senderFrom } from '../mail/sender'
import { sendCodeEmail, type CodePurpose } from '../auth/emails'

/**
 * Potential email design (29 Nov 2026): every template in the brand shell
 * (dark band with the white logo, accent strip, night footer with
 * "a Potential.org programme" and the contact line), light only on one white
 * surface, no gradients or web fonts, every value escaped, codes never in the
 * subject, and a plain-text part with the links written out. Rendering only:
 * nothing is sent.
 */

const SITE = (process.env['FRONTEND_URL'] ?? 'http://localhost:3000').replace(/\/$/, '')
const templates = readdirSync(TEMPLATES_DIR).filter((f) => f.endsWith('.hbs')).map((f) => f.slice(0, -4))
const WHEN = 'Wed 2 Dec 2026, 18:00 (Dubai)'

/** Fictional context for each template, with every optional branch on. */
const CTX: Record<string, Record<string, unknown>> = {
  'otp-code': { code: '123456', intro: 'Use this code to sign in.', label: 'Your sign-in code', expiryNote: 'Enter it on the sign-in page.', ignoreNote: 'If you did not try to sign in, ignore this email.' },
  'account-exists': { signInLink: 'https://example.org/login' },
  announcement: { name: 'Layla', title: 'Masterclass', paragraphs: ['First paragraph.', 'Second.'], link: 'https://example.org/events', linkLabel: 'See it', unsubscribeUrl: 'https://example.org/unsubscribe?token=x' },
  'business-document': { name: 'Layla', documentTypeName: 'Business Plan', title: 'Bakery' },
  'event-booked': { name: 'Layla', title: 'Pitch clinic', when: WHEN, location: 'Dubai', joinUrl: 'https://zoom.example/j/1', meetingId: '812 000', passcode: 'abc', personal: true },
  'event-reminder': { name: 'Layla', title: 'Pitch clinic', when: WHEN, startsIn: 'in about an hour', location: null, joinUrl: null },
  'mentor-application-received': { name: 'Omar' },
  'mentor-approval': { mentorName: 'Omar', setupLink: 'https://example.org/mentor/setup?token=t' },
  'offer-redeemed-sme': { smeName: 'Layla', offerTitle: 'Website pack', offerCategory: 'Digital', pointsDeducted: 200, isPaid: true, amountCharged: 'AED 150', billingName: 'Layla H.', billingEmail: 'layla@example.com', billingNotes: 'Call first.' },
  'partner-invite': { name: 'Sara', organisation: 'Example Foundation', setupLink: 'https://example.org/partner/setup?token=t', signInLink: 'https://example.org/login', email: 'sara@example.org', days: 7 },
  'session-booked-mentor': { mentorName: 'Omar', smeName: 'Layla H.', sessionDate: WHEN, meetingLink: 'https://meet.example/x' },
  'session-booked-sme': { smeName: 'Layla', mentorName: 'Omar K.', sessionDate: WHEN, meetingLink: 'https://meet.example/x' },
  'session-cancelled-mentor': { mentorName: 'Omar', smeName: 'Layla H.', sessionDate: WHEN },
  'session-cancelled-sme': { smeName: 'Layla', mentorName: 'Omar K.', sessionDate: WHEN },
  'session-reminder': { name: 'Layla', otherName: 'Omar K.', startsIn: 'tomorrow', sessionDate: WHEN, meetingLink: 'https://meet.example/x' },
}

/** Templates whose heading is not the subject: the announcement's title, the document's name. */
const OWN_HEADING: Record<string, string> = { announcement: 'Masterclass', 'business-document': 'Your Business Plan is ready' }

describe('every email template', () => {
  test('has a fictional context here (a new template must be added to this test)', () => {
    for (const t of templates) expect({ t, ctx: Boolean(CTX[t]) }).toEqual({ t, ctx: true })
  })

  test('renders in the brand shell: dark band, white logo, accent strip, night footer, light only', async () => {
    const c = BRAND.colors
    for (const t of templates) {
      const { html, text } = await renderMail(t, CTX[t]!, `Subject of ${t}`)
      expect(html).toContain(`bgcolor="${c.band}"`)
      expect(html).toContain(`bgcolor="${c.accent}"`)
      expect(html).toContain(`bgcolor="${c.night}"`)
      expect(html).toContain(`src="${SITE}/images/email-logo-white.png"`)
      expect(html).toContain('<meta name="color-scheme" content="light only">')
      expect(html).toContain('supported-color-schemes')
      expect(html).toContain(BRAND.programme)
      expect(html).toContain(`mailto:${BRAND.contactEmail}`)
      expect(html).toContain(`The ${BRAND.name} team`)
      // The subject is the heading (unless the template names its own) and the hidden preheader.
      expect(html).toContain(`>${OWN_HEADING[t] ?? `Subject of ${t}`}</h1>`)
      expect(html).toMatch(new RegExp(`class="preheader"[^>]*>Subject of ${t}<`))
      // Nothing from the old design: gradients, web fonts, tinted canvas, the old badge logo, made-up domains.
      expect(html).not.toMatch(/linear-gradient|fonts\.googleapis|@import|Noto Sans|#FDF5F9|#fffbeb|images\/email-logo\.png|hadafi-logo\.png|smeep\.com|hadafi\.com/i)
      // Every coloured cell carries bgcolor as well as CSS (Outlook desktop ignores the CSS).
      for (const td of html.match(/<td\b[^>]*background-color:[^>]*>/g) ?? []) expect(td).toContain('bgcolor=')
      // Plain-text part: readable, no markup or CSS.
      expect(text.length).toBeGreaterThan(60)
      expect(text).not.toMatch(/<[a-z]|color-scheme|\{\{/i)
      expect(text).toContain(BRAND.contactEmail)
    }
  })

  test('templates and partials hold no colours of their own (brand settings live in mail/brand.ts)', () => {
    for (const f of [...templates.map((t) => `${t}.hbs`), ...readdirSync(path.join(TEMPLATES_DIR, 'partials')).map((p) => `partials/${p}`)]) {
      const src = readFileSync(path.join(TEMPLATES_DIR, f), 'utf8').replace(/#ffffff/gi, '')
      expect({ f, colours: src.match(/#[0-9a-f]{3,6}\b/gi) ?? [] }).toEqual({ f, colours: [] })
    }
  })

  test('escapes every value it is given', async () => {
    const evil = '<script>alert(1)</script>"><img src=x onerror=alert(1)>'
    const { html } = await renderMail('announcement', { ...CTX['announcement']!, name: evil, title: evil, paragraphs: [evil] }, evil)
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('&lt;script&gt;')
    const doc = await renderMail('business-document', { documentTypeName: evil, title: evil }, 'Your document')
    expect(doc.html).not.toContain('<script>')
    const offer = await renderMail('offer-redeemed-sme', { ...CTX['offer-redeemed-sme']!, billingNotes: evil, billingEmail: evil }, 'Order')
    expect(offer.html).not.toContain('<script>')
  })

  test('the code sits on the dark panel, left to right, and is in the text part', async () => {
    const { html, text } = await renderMail('otp-code', CTX['otp-code']!, 'Your sign-in code')
    expect(html).toMatch(/class="code" dir="ltr"[^>]*>123456</)
    expect(html).toContain('This code expires in 10 minutes.')
    expect(text).toContain('123456')
  })

  test('the text part writes links out', async () => {
    const { text } = await renderMail('mentor-approval', CTX['mentor-approval']!, 'Approved')
    expect(text).toContain('Set up your account (https://example.org/mentor/setup?token=t)')
    expect(htmlToText('<p>Hi&nbsp;Sara &amp; team</p><p><a href="https://x.example/a">Open</a></p><p>&copy; &mdash; &lt;ok&gt;</p>')).toBe(
      'Hi Sara & team\nOpen (https://x.example/a)\n© — <ok>',
    )
  })
})

describe('compact v2 spacing (a code email fits one Outlook reading pane)', () => {
  test('slim band and footer, 3px strip, logo about 29px tall, tight code panel', async () => {
    const { html } = await renderMail('otp-code', CTX['otp-code']!, 'Your sign-in code')
    expect(html).toContain('padding:12px 8px 16px;')
    expect(html).toContain('padding:16px 32px 14px;border-radius:12px 12px 0 0;')
    expect(html).toContain('height:3px;')
    expect(html).toContain('padding:22px 32px 4px;')
    expect(html).toMatch(/<h1 class="h1" style="margin:0 0 10px;[^"]*font-size:20px;line-height:1.3;/)
    expect(html).toContain('border-radius:12px;padding:16px 16px 18px;')
    expect(html).toMatch(/class="code" dir="ltr" style="[^"]*font-size:32px;font-weight:700;letter-spacing:10px;/)
    expect(html).toContain('padding:14px 32px 16px;border-radius:0 0 12px 12px;')
    expect(BRAND.logo.height).toBeLessThanOrEqual(30)
    expect(html).toContain(`width="${BRAND.logo.width}" height="${BRAND.logo.height}"`)
    // Phones keep 24px side padding.
    expect(html).toContain('.padded { padding-left: 24px !important; padding-right: 24px !important; }')
    // Nothing of the roomier first version.
    expect(html).not.toMatch(/padding:(30px 40px|40px 40px|24px 40px|26px 16px 28px|15px 32px)|font-size:40px|height:4px/)
  })

  test('footer: the contact line and the copyright share one line, with no stray separator', async () => {
    const { html, text } = await renderMail('otp-code', CTX['otp-code']!, 'Your sign-in code')
    const year = new Date().getFullYear()
    expect(html).toContain(`${BRAND.contactEmail}</a> &middot; &copy;&nbsp;${year}&nbsp;${BRAND.copyright}</p>`)
    expect(text).toContain(`Questions? Write to ${BRAND.contactEmail} · © ${year} ${BRAND.copyright}`)
    expect(text).not.toMatch(/^[ \t]*·|·[ \t]*$/m)
  })
})

describe('sender', () => {
  test('the From display name is always set: the brand unless FROM_EMAIL or FROM_NAME names one', () => {
    expect(senderFrom('noreply@example.org')).toEqual({ name: BRAND.name, address: 'noreply@example.org' })
    expect(senderFrom('<noreply@example.org>')).toEqual({ name: BRAND.name, address: 'noreply@example.org' })
    expect(senderFrom('noreply@example.org', '  ')).toEqual({ name: BRAND.name, address: 'noreply@example.org' })
    expect(senderFrom('noreply@example.org', 'Team')).toEqual({ name: 'Team', address: 'noreply@example.org' })
    expect(senderFrom('"Named" <noreply@example.org>', 'Team')).toEqual({ name: 'Named', address: 'noreply@example.org' })
  })
})

describe('sending', () => {
  // tests/setup.ts replaces mail/mailer.ts with a recorder (globalThis.__sentMail), so nothing is sent.
  test('a sign-in code never goes in the subject', async () => {
    const sent = (globalThis as { __sentMail?: Array<{ to: string; subject: string; context: Record<string, unknown> }> }).__sentMail!
    const to = `codes-${crypto.randomUUID().slice(0, 8)}@e2e.local`
    for (const purpose of ['sign-in', 'sign-up', 'email-verification', 'forget-password'] as CodePurpose[]) {
      await sendCodeEmail(to, '654321', purpose)
    }
    const mine = sent.filter((m) => m.to === to)
    expect(mine).toHaveLength(4)
    for (const m of mine) {
      expect(m.subject).not.toMatch(/\d{4,}/)
      expect(m.subject).toContain(BRAND.name)
      expect(m.context['code']).toBe('654321')
    }
  })
})
