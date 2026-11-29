import { describe, it, expect, beforeAll, afterAll } from 'bun:test'
import { createHmac } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { and, eq, inArray, like, sql } from 'drizzle-orm'
import { db } from '../db'
import { users, mentorAvailabilitySlots, mentorSessions, liveEvents, notifications, adminAuditLog, videoAttendance, platformSettings } from '../db/schema'
import { startTestServer, stopTestServer, api, createTestUser, cleanupFixtureUsers, signIn, sentMail, type TestUser } from './helpers'
import { renderMail } from '../mail/render'
import { flushAuditWrites } from '../middleware/audit-log'
import { zoomMock } from '../services/zoom'
import { defaultEventProvider, sessionBookingProvider, sessionProviderOf, siteUrl, videoProvider } from '../services/video/config'
import { deriveTopic, derivePasscode, signVideoSdkJwt, videoSdkClaims, MIN_LIFETIME_S, MAX_LIFETIME_S } from '../services/video/jwt'
import { sendSessionReminders } from '../services/reminders.service'

/**
 * In-platform calls with the Zoom Video SDK: the JWT (Zoom's field names and
 * limits), the provider switch and its fallbacks, who may join (the wrong
 * person, outside the window, a cancelled session, admins as support), the
 * platform link in dashboards, emails, reminders and calendar invites, the
 * beacons and the Video SDK webhooks, and that the SDK secret never reaches
 * a client. Fake keys only: nothing here talks to Zoom.
 */

const env = process.env as Record<string, string | undefined>
const KEYS = ['ZOOM_VIDEO_SDK_API_KEY', 'ZOOM_VIDEO_SDK_API_SECRET', 'ZOOM_VIDEO_SDK_KEY', 'ZOOM_VIDEO_SDK_SECRET', 'ZOOM_VIDEO_SDK_WEBHOOK_SECRET_TOKEN', 'VIDEO_PROVIDER', 'VIDEO_SUPPORT_JOIN', 'REMINDER_EMAILS_ENABLED', 'HUMAN_MENTORS_ENABLED', 'ZOOM_WEBHOOK_SECRET_TOKEN']
const SAVED = Object.fromEntries(KEYS.map((k) => [k, env[k]]))
const SDK_KEY = 'test-videosdk-key-abc'
const SDK_SECRET = 'test-videosdk-secret-never-in-a-response-0123456789'
const HOOK_SECRET = 'test-videosdk-webhook-secret'
const MEETINGS_HOOK_SECRET = 'test-meetings-webhook-secret'
const RUN = crypto.randomUUID().slice(0, 6)
const LINK = 'https://meet.example.com/mentor-video'

const setKeys = () => {
  env['ZOOM_VIDEO_SDK_KEY'] = SDK_KEY
  env['ZOOM_VIDEO_SDK_SECRET'] = SDK_SECRET
}
const clearKeys = () => {
  delete env['ZOOM_VIDEO_SDK_KEY']
  delete env['ZOOM_VIDEO_SDK_SECRET']
}

let admin: TestUser
let adminToken: string
let learner: TestUser
let stranger: TestUser
let mentor: TestUser
let mentorToken: string
let otherMentor: TestUser
const mentorIds: string[] = []

const fromNow = (min: number) => new Date(Date.now() + min * 60_000)

async function slot(mentorId: string, startMin: number, lengthMin = 30): Promise<string> {
  const [s] = await db.insert(mentorAvailabilitySlots).values({ mentorUserId: mentorId, startsAt: fromNow(startMin), endsAt: fromNow(startMin + lengthMin) }).returning()
  return s!.id
}

type Booked = { session: { id: string; meetingLink: string | null; linkKind: string } }
const book = (token: string, slotId: string) => api<Booked>('POST', '/api/sessions', { token, body: { slotId } })
const row = async (id: string) => (await db.select().from(mentorSessions).where(eq(mentorSessions.id, id)))[0]!

type Ctx = { state: string; role: string; displayName: string; provider: string; startsAt: string; endsAt: string; opensAt: string; closesAt: string; hardEndsAt: string; recorded: boolean; hostPresent: boolean }
type Tok = { token: string; topic: string; passcode: string; userName: string; role: string; expiresAt: string; recorded: boolean }
const ctxOf = (kind: string, id: string, token: string, q = '') => api<{ data: Ctx; error?: { code: string } }>('GET', `/api/video/${kind}/${id}${q}`, { token })
const tokenOf = (kind: string, id: string, token: string, body: object = {}) =>
  api<{ data: Tok; error?: { code: string } }>('POST', `/api/video/${kind}/${id}/token`, { token, body })
const beacon = (kind: string, id: string, token: string, type: string) => api<{ error?: { code: string } }>('POST', `/api/video/${kind}/${id}/beacon`, { token, body: { type } })

async function until(check: () => Promise<boolean> | boolean, what: string, ms = 5000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`timed out waiting for ${what}`)
}
const mailsTo = (to: string) => sentMail().filter((m) => m.to === to)

beforeAll(async () => {
  // Human mentors are off by default in AI Amplify (middleware/humanMentors.ts); sessions need them on.
  env['HUMAN_MENTORS_ENABLED'] = 'true'
  delete env['VIDEO_PROVIDER']
  delete env['VIDEO_SUPPORT_JOIN']
  delete env['ZOOM_VIDEO_SDK_API_KEY']
  delete env['ZOOM_VIDEO_SDK_API_SECRET']
  await db.delete(platformSettings).where(eq(platformSettings.key, 'video.recording'))
  env['ZOOM_VIDEO_SDK_WEBHOOK_SECRET_TOKEN'] = HOOK_SECRET
  env['ZOOM_WEBHOOK_SECRET_TOKEN'] = MEETINGS_HOOK_SECRET
  setKeys()
  await startTestServer()

  admin = await createTestUser('vs-admin')
  await db.update(users).set({ role: 'admin', fullName: 'Amal Admin' }).where(eq(users.id, admin.id))
  adminToken = await signIn(admin.email, admin.password)
  learner = await createTestUser('vs-learner')
  stranger = await createTestUser('vs-stranger')
  mentor = await createTestUser('vs-mentor')
  otherMentor = await createTestUser('vs-mentor2')
  await db.update(users).set({ role: 'mentor', fullName: 'Maha Mentor', meetingLink: LINK }).where(eq(users.id, mentor.id))
  await db.update(users).set({ role: 'mentor', fullName: 'Omar Mentor' }).where(eq(users.id, otherMentor.id))
  // AI Amplify's learners are adults: everyone appears under their own name.
  await db.update(users).set({ fullName: 'Noor Khalid' }).where(eq(users.id, learner.id))
  mentorToken = await signIn(mentor.email, mentor.password)
  mentorIds.push(mentor.id, otherMentor.id)
})

afterAll(async () => {
  await flushAuditWrites()
  await db.delete(notifications).where(inArray(notifications.userId, [learner.id, stranger.id, ...mentorIds]))
  await db.delete(mentorSessions).where(inArray(mentorSessions.mentorUserId, mentorIds))
  await db.delete(mentorAvailabilitySlots).where(inArray(mentorAvailabilitySlots.mentorUserId, mentorIds))
  await db.delete(liveEvents).where(like(liveEvents.title, `VS event ${RUN}%`))
  await db.delete(platformSettings).where(eq(platformSettings.key, 'video.recording'))
  await cleanupFixtureUsers()
  await stopTestServer()
  for (const [k, v] of Object.entries(SAVED)) if (v === undefined) delete env[k]; else env[k] = v
})

// ---------------------------------------------------------------------------

describe('the Video SDK JWT', () => {
  const creds = { key: SDK_KEY, secret: SDK_SECRET }
  const now = new Date('2026-12-01T10:00:00Z')

  it('has exactly the documented fields, signed HS256 with the SDK secret', () => {
    const claims = videoSdkClaims({ appKey: SDK_KEY, topic: 'amabc', roleType: 1, until: new Date(+now + 3 * 3_600_000), userKey: learner.id, sessionKey: learner.id, now })
    const token = signVideoSdkJwt(claims, SDK_SECRET)
    const decodedJwt = jwt.verify(token, SDK_SECRET, { algorithms: ['HS256'], complete: true, clockTimestamp: Math.floor(+now / 1000) }) as unknown as { header: Record<string, unknown>; payload: Record<string, unknown> }
    expect(decodedJwt.header).toEqual({ alg: 'HS256', typ: 'JWT' })
    expect(Object.keys(decodedJwt.payload).sort()).toEqual(['app_key', 'exp', 'iat', 'role_type', 'session_key', 'tpc', 'user_key', 'version'])
    expect(decodedJwt.payload).toMatchObject({ app_key: SDK_KEY, tpc: 'amabc', role_type: 1, version: 1, user_key: learner.id, session_key: learner.id })
    expect(typeof decodedJwt.payload['role_type']).toBe('number')
    // iat a little in the past (clock skew), exp at the end of the window.
    expect(decodedJwt.payload['iat']).toBe(Math.floor(+now / 1000) - 30)
    expect(decodedJwt.payload['exp']).toBe(Math.floor(+now / 1000) + 3 * 3600)
    expect(() => jwt.verify(token, 'another-secret')).toThrow()
  })

  it('keeps exp between 30 minutes and 48 hours after iat, and never past the hard end', () => {
    // The hard end is a minute away: exp is the hard end, iat 30 minutes before it (Zoom's minimum).
    const short = videoSdkClaims({ appKey: SDK_KEY, topic: 't', roleType: 0, until: new Date(+now + 60_000), now })
    expect(short.exp).toBe(Math.floor(+now / 1000) + 60)
    expect(short.exp - short.iat).toBe(MIN_LIFETIME_S)
    // A 30-minute session joined at its start: hard end 35 minutes away, iat is now (minus skew).
    const session = videoSdkClaims({ appKey: SDK_KEY, topic: 't', roleType: 0, until: new Date(+now + 35 * 60_000), now })
    expect(session.exp).toBe(Math.floor(+now / 1000) + 35 * 60)
    expect(session.iat).toBe(Math.floor(+now / 1000) - 30)
    const long = videoSdkClaims({ appKey: SDK_KEY, topic: 't', roleType: 0, until: new Date(+now + 10 * 86_400_000), now })
    expect(long.exp - long.iat).toBe(MAX_LIFETIME_S)
    expect(short.role_type).toBe(0)
  })

  it('names and passcodes are stable, unguessable from the id, and within Zoom limits', () => {
    const id = '7f1c2b8e-1d2a-4f3b-9c4d-5e6f7a8b9c0d'
    const a = deriveTopic(creds, 'ms', id)
    expect(a).toBe(deriveTopic(creds, 'ms', id))
    expect(a).toMatch(/^am[0-9a-f]{32}$/)
    expect(a).not.toContain(id.replace(/-/g, '').slice(0, 8))
    expect(deriveTopic(creds, 'ev', id)).not.toBe(a)
    expect(deriveTopic({ key: SDK_KEY, secret: 'other' }, 'ms', id)).not.toBe(a)
    const p = derivePasscode(creds, 'ms', id)
    expect(p).toMatch(/^[A-Za-z0-9]{10}$/)
    expect(p).toBe(derivePasscode(creds, 'ms', id))
  })
})

describe('the provider switch', () => {
  it('defaults to videosdk with keys, else link; videosdk without keys falls back to link', () => {
    delete env['VIDEO_PROVIDER']
    expect(videoProvider()).toBe('videosdk')
    clearKeys()
    expect(videoProvider()).toBe('link')
    env['VIDEO_PROVIDER'] = 'videosdk'
    expect(videoProvider()).toBe('link')
    env['VIDEO_PROVIDER'] = 'meetings'
    expect(videoProvider()).toBe('meetings')
    expect(defaultEventProvider()).toBe('meetings')
    env['VIDEO_PROVIDER'] = 'link'
    setKeys()
    expect(videoProvider()).toBe('link')
    env['VIDEO_PROVIDER'] = 'bogus'
    expect(videoProvider()).toBe('videosdk')
    expect(defaultEventProvider()).toBe('videosdk')
    delete env['VIDEO_PROVIDER']
  })

  it('sessions booked before the switch keep the mentor’s link; meetings books sessions on the link', () => {
    expect(sessionProviderOf({ videoProvider: null })).toBe('link')
    expect(sessionProviderOf({ videoProvider: 'videosdk' })).toBe('videosdk')
    env['VIDEO_PROVIDER'] = 'meetings'
    expect(sessionBookingProvider()).toBe('link')
    delete env['VIDEO_PROVIDER']
    expect(sessionBookingProvider()).toBe('videosdk')
  })

  it('VIDEO_PROVIDER=link books on the mentor’s own link, with no call page', async () => {
    env['VIDEO_PROVIDER'] = 'link'
    try {
      const res = await book(learner.token, await slot(otherMentor.id, 3 * 24 * 60))
      expect(res.status).toBe(201)
      const r = await row(res.body.session.id)
      expect(r.videoProvider).toBe('link')
      expect(r.videoSessionName).toBeNull()
      const ctx = await ctxOf('sessions', r.id, learner.token)
      expect(ctx.body.data.state).toBe('elsewhere')
      expect((await tokenOf('sessions', r.id, learner.token)).body.error?.code).toBe('NOT_IN_PLATFORM')
    } finally {
      delete env['VIDEO_PROVIDER']
    }
  })
})

describe('a mentor session in AI Amplify', () => {
  let id: string
  let url: string
  let mailsBefore = { l: 0, m: 0 }

  it('is booked with no Zoom meeting and no host, and links to the call page', async () => {
    const calls = zoomMock().meetings.size
    mailsBefore = { l: mailsTo(learner.email).length, m: mailsTo(mentor.email).length }
    const res = await book(learner.token, await slot(mentor.id, 5))
    expect(res.status).toBe(201)
    id = res.body.session.id
    url = `${siteUrl()}/session/${id}`
    expect(res.body.session).toMatchObject({ linkKind: 'platform', meetingLink: url })
    const r = await row(id)
    expect(r).toMatchObject({ videoProvider: 'videosdk' })
    expect(r.videoSessionName).toBe(deriveTopic({ key: SDK_KEY, secret: SDK_SECRET }, 'ms', id))
    expect(zoomMock().meetings.size).toBe(calls)
  })

  it('shows the call page on both dashboards', async () => {
    const mine = await api<{ upcoming: { id: string; meetingLink: string | null; linkKind: string }[] }>('GET', '/api/sessions', { token: learner.token })
    expect(mine.body.upcoming.find((x) => x.id === id)).toMatchObject({ meetingLink: url, linkKind: 'platform' })
    const theirs = await api<{ upcoming: { id: string; meetingLink: string | null; linkKind: string }[] }>('GET', '/api/mentor/sessions', { token: mentorToken })
    expect(theirs.body.upcoming.find((x) => x.id === id)).toMatchObject({ meetingLink: url, linkKind: 'platform' })
    expect(JSON.stringify(mine.body) + JSON.stringify(theirs.body)).not.toContain('zoom.us')
  })

  it('emails both people the call page, not zoom.us', async () => {
    await until(() => mailsTo(learner.email).length > mailsBefore.l && mailsTo(mentor.email).length > mailsBefore.m, 'booking emails')
    for (const to of [learner.email, mentor.email]) {
      const m = mailsTo(to).at(-1)!
      expect(m.context).toMatchObject({ meetingLink: url, platform: true })
      const body = (await renderMail(m.template, m.context, m.subject)).html
      expect(body).toContain(`/session/${id}`)
      expect(body).toContain('no Zoom app needed')
      expect(body).not.toContain('zoom.us')
      expect(body).not.toContain(LINK)
      // The date line says how long the session is; the room opens 10 minutes before.
      expect(body).toContain('(30 minutes)')
      expect(body).toContain('opens 10 minutes before the start')
    }
  })

  it('reminders carry the call page', async () => {
    env['REMINDER_EMAILS_ENABLED'] = 'true'
    // Learner messages are off by default in AI Amplify (notifications.service.ts).
    env['LEARNER_NOTIFICATIONS_ENABLED'] = 'true'
    try {
      const before = mailsTo(learner.email).length
      await sendSessionReminders()
      await until(() => mailsTo(learner.email).length > before, 'reminder email')
      const m = mailsTo(learner.email).at(-1)!
      const body = (await renderMail(m.template, m.context, m.subject)).html
      expect(body).toContain(`/session/${id}`)
      expect(body).not.toContain('zoom.us')
    } finally {
      delete env['REMINDER_EMAILS_ENABLED']
      delete env['LEARNER_NOTIFICATIONS_ENABLED']
    }
  })

  it('gives the mentor a host token and the learner a participant token', async () => {
    const m = await ctxOf('sessions', id, mentorToken)
    expect(m.status).toBe(200)
    expect(m.body.data).toMatchObject({ state: 'open', role: 'host', provider: 'videosdk', displayName: 'Maha Mentor' })
    const l = await ctxOf('sessions', id, learner.token)
    expect(l.body.data).toMatchObject({ state: 'open', role: 'participant', displayName: 'Noor Khalid' })
    expect(JSON.stringify(l.body)).not.toMatch(/passcode|"token"/)

    const ht = await tokenOf('sessions', id, mentorToken)
    expect(ht.status).toBe(200)
    const host = jwt.verify(ht.body.data.token, SDK_SECRET) as Record<string, unknown>
    expect(host).toMatchObject({ app_key: SDK_KEY, tpc: ht.body.data.topic, role_type: 1, version: 1, user_key: mentor.id, session_key: id })
    expect(ht.body.data.topic).toBe((await row(id)).videoSessionName!)
    expect(ht.body.data.passcode).toMatch(/^[A-Za-z0-9]{10}$/)

    const pt = await tokenOf('sessions', id, learner.token)
    expect(pt.status).toBe(200)
    const part = jwt.verify(pt.body.data.token, SDK_SECRET) as Record<string, number>
    expect(part.role_type).toBe(0)
    expect(pt.body.data).toMatchObject({ userName: 'Noor Khalid', role: 'participant', topic: ht.body.data.topic, passcode: ht.body.data.passcode })
    // The context carries the hard end: the scheduled end + 5 minutes; the room opened 10 minutes before the start.
    const c = l.body.data
    expect(Date.parse(c.endsAt) - Date.parse(c.startsAt)).toBe(30 * 60_000)
    expect(Date.parse(c.hardEndsAt)).toBe(Date.parse(c.endsAt) + 5 * 60_000)
    expect(c.closesAt).toBe(c.hardEndsAt)
    expect(Date.parse(c.opensAt)).toBe(Date.parse(c.startsAt) - 10 * 60_000)
    // The token expires at the hard end, never later, and lasts at least Zoom's 30-minute minimum.
    expect(part['exp']!).toBe(Math.floor(Date.parse(c.hardEndsAt) / 1000))
    expect(Date.parse(pt.body.data.expiresAt)).toBeLessThanOrEqual(Date.parse(c.hardEndsAt))
    expect(part['exp']! - part['iat']!).toBeGreaterThanOrEqual(1800)

  })

  it('never sends the SDK secret to a client', async () => {
    const bodies = [
      await ctxOf('sessions', id, learner.token),
      await tokenOf('sessions', id, learner.token),
      await api('GET', '/api/sessions', { token: learner.token }),
      await api('GET', '/api/admin/mentor-sessions', { token: adminToken }),
      await api('GET', '/api/live-events/admin/zoom', { token: adminToken }),
    ].map((r) => JSON.stringify(r.body))
    for (const b of bodies) expect(b).not.toContain(SDK_SECRET)
  })

  it('refuses the wrong person, an admin unless support is on, and operator-free beacons', async () => {
    expect((await ctxOf('sessions', id, stranger.token)).status).toBe(403)
    expect((await tokenOf('sessions', id, stranger.token)).body.error?.code).toBe('NOT_IN_SESSION')
    expect((await tokenOf('sessions', id, otherMentor.token)).status).toBe(403)
    expect((await tokenOf('sessions', id, adminToken, { support: true })).body.error?.code).toBe('SUPPORT_JOIN_OFF')
    expect((await beacon('sessions', id, stranger.token, 'joined')).status).toBe(403)
    expect((await api('GET', `/api/video/sessions/not-a-uuid`, { token: learner.token })).status).toBe(404)
    expect((await api('GET', `/api/video/nope/${id}`, { token: learner.token })).status).toBe(404)
    expect((await api('GET', `/api/video/sessions/${id}`)).status).toBe(401)
  })

  it('lets an admin join as visible support only when switched on, and audits it', async () => {
    env['VIDEO_SUPPORT_JOIN'] = 'true'
    try {
      expect((await tokenOf('sessions', id, adminToken)).body.error?.code).toBe('SUPPORT_ONLY')
      const res = await tokenOf('sessions', id, adminToken, { support: true })
      expect(res.status).toBe(200)
      expect(res.body.data).toMatchObject({ role: 'support', userName: 'AI Amplify support (Amal)' })
      expect((jwt.verify(res.body.data.token, SDK_SECRET) as Record<string, number>).role_type).toBe(0)
    } finally {
      delete env['VIDEO_SUPPORT_JOIN']
    }
    await flushAuditWrites()
    const rows = await db
      .select()
      .from(adminAuditLog)
      .where(and(eq(adminAuditLog.actorUserId, admin.id), sql`${adminAuditLog.requestSummary}->>'event' = 'video.support_join'`))
    expect(rows.length).toBe(1)
    expect(rows[0]!.targetIds).toEqual({ mentorSessionId: id })
    const learnerJoins = await db
      .select()
      .from(adminAuditLog)
      .where(and(eq(adminAuditLog.actorUserId, learner.id), sql`${adminAuditLog.requestSummary}->>'event' = 'video.join_token'`))
    expect(learnerJoins.length).toBeGreaterThanOrEqual(1)
    expect(JSON.stringify(learnerJoins)).not.toContain(SDK_SECRET)
  })

  it('records joins and leaves from the page, and shows them to admins', async () => {
    expect((await beacon('sessions', id, learner.token, 'joined')).status).toBe(200)
    expect((await beacon('sessions', id, learner.token, 'heartbeat')).status).toBe(200)
    expect((await beacon('sessions', id, mentorToken, 'joined')).status).toBe(200)
    expect((await beacon('sessions', id, learner.token, 'left')).status).toBe(200)
    expect((await beacon('sessions', id, learner.token, 'bogus')).status).toBe(422)
    const list = await api<{ data: { sessions: { id: string; provider: string; video: { status: string; attendance: { userId: string; joinedAt: string | null; leftAt: string | null; online: boolean; role: string }[] } }[]; videoSdk: { configured: boolean; supportJoin: boolean } } }>('GET', '/api/admin/mentor-sessions', { token: adminToken })
    const s = list.body.data.sessions.find((x) => x.id === id)!
    expect(s.provider).toBe('videosdk')
    expect(s.video.status).toBe('live')
    const l = s.video.attendance.find((a) => a.userId === learner.id)!
    expect(l).toMatchObject({ role: 'participant', online: false })
    expect(l.joinedAt).not.toBeNull()
    expect(l.leftAt).not.toBeNull()
    expect(s.video.attendance.find((a) => a.userId === mentor.id)).toMatchObject({ role: 'host', online: true })
    expect(list.body.data.videoSdk).toMatchObject({ configured: true, supportJoin: false })
    // Admins never see a join link.
    expect(JSON.stringify(list.body)).not.toContain(`/session/${id}`)
    expect(JSON.stringify(list.body)).not.toContain(LINK)
    expect((await api('GET', '/api/admin/mentor-sessions', { token: learner.token })).status).toBe(403)
  })

  it('refuses beacons from someone who was never given a token', async () => {
    const res = await book(learner.token, await slot(mentor.id, 2 * 24 * 60))
    expect((await beacon('sessions', res.body.session.id, learner.token, 'joined')).body.error?.code).toBe('NOT_JOINED')
  })

  it('is closed outside the window: too early, and after the end', async () => {
    const later = await book(learner.token, await slot(mentor.id, 24 * 60))
    const early = await ctxOf('sessions', later.body.session.id, learner.token)
    expect(early.body.data.state).toBe('too_early')
    const refused = await tokenOf('sessions', later.body.session.id, learner.token)
    expect(refused.body.error?.code).toBe('TOO_EARLY')
    expect(JSON.stringify(refused.body)).toContain('10 minutes')

    // A session that ended 6 minutes ago (written directly: booking refuses the past): past the hard end.
    const [past] = await db.insert(mentorAvailabilitySlots).values({ mentorUserId: mentor.id, startsAt: fromNow(-36), endsAt: fromNow(-6), isAvailable: false }).returning()
    const [ended] = await db.insert(mentorSessions).values({ slotId: past!.id, mentorUserId: mentor.id, smeUserId: learner.id, videoProvider: 'videosdk' }).returning()
    expect((await ctxOf('sessions', ended!.id, learner.token)).body.data.state).toBe('ended')
    expect((await tokenOf('sessions', ended!.id, mentorToken)).body.error?.code).toBe('CALL_ENDED')
    // 4 minutes after the end it is still open; the token expires at the hard end, a minute away.
    await db.update(mentorAvailabilitySlots).set({ startsAt: fromNow(-34), endsAt: fromNow(-4) }).where(eq(mentorAvailabilitySlots.id, past!.id))
    const late = await tokenOf('sessions', ended!.id, mentorToken)
    expect(late.status).toBe(200)
    const lateCtx = (await ctxOf('sessions', ended!.id, mentorToken)).body.data
    const claims = jwt.decode(late.body.data.token) as Record<string, number>
    expect(claims['exp']!).toBe(Math.floor(Date.parse(lateCtx.hardEndsAt) / 1000))
    expect(claims['exp']! * 1000).toBeLessThan(Date.now() + 2 * 60_000)
    expect(claims['exp']! - claims['iat']!).toBe(1800)
  })

  it('opens 10 minutes before the start, not earlier', async () => {
    const soon = await book(learner.token, await slot(mentor.id, 12))
    expect((await ctxOf('sessions', soon.body.session.id, learner.token)).body.data.state).toBe('too_early')
    expect((await tokenOf('sessions', soon.body.session.id, learner.token)).body.error?.code).toBe('TOO_EARLY')
    // Moved to start in 9 minutes: open.
    const [r] = await db.select({ slotId: mentorSessions.slotId }).from(mentorSessions).where(eq(mentorSessions.id, soon.body.session.id))
    await db.update(mentorAvailabilitySlots).set({ startsAt: fromNow(9), endsAt: fromNow(39) }).where(eq(mentorAvailabilitySlots.id, r!.slotId))
    expect((await ctxOf('sessions', soon.body.session.id, learner.token)).body.data.state).toBe('open')
    expect((await tokenOf('sessions', soon.body.session.id, learner.token)).status).toBe(200)
  })

  it('a 1-hour session booked before the change keeps its stored end, and its hard end follows it', async () => {
    const res = await book(learner.token, await slot(mentor.id, 3, 60))
    const c = (await ctxOf('sessions', res.body.session.id, learner.token)).body.data
    expect(Date.parse(c.endsAt) - Date.parse(c.startsAt)).toBe(60 * 60_000)
    expect(Date.parse(c.hardEndsAt)).toBe(Date.parse(c.endsAt) + 5 * 60_000)
  })

  it('refuses a cancelled session', async () => {
    expect((await api('PATCH', `/api/sessions/${id}/cancel`, { token: learner.token })).status).toBe(200)
    expect((await ctxOf('sessions', id, learner.token)).body.data.state).toBe('cancelled')
    const res = await tokenOf('sessions', id, mentorToken)
    expect(res.status).toBe(409)
    expect(res.body.error?.code).toBe('SESSION_CANCELLED')
  })

  it('answers 503 when the keys are removed after booking', async () => {
    const res = await book(learner.token, await slot(mentor.id, 4))
    clearKeys()
    try {
      expect((await ctxOf('sessions', res.body.session.id, learner.token)).body.data.state).toBe('unavailable')
      expect((await tokenOf('sessions', res.body.session.id, learner.token)).status).toBe(503)
    } finally {
      setKeys()
    }
  })
})

describe('a live event in AI Amplify', () => {
  let eventId: string

  it('is created on the Video SDK by default, with no Zoom meeting', async () => {
    const calls = zoomMock().meetings.size
    const res = await api<{ data: { id: string; videoProvider: string; zoom: { status: string; meetingId: string | null } } }>('POST', '/api/live-events', {
      token: adminToken,
      body: { title: `VS event ${RUN}`, startsAt: fromNow(10).toISOString(), durationMinutes: 60, format: 'zoom', status: 'published' },
    })
    expect(res.status).toBe(201)
    eventId = res.body.data.id
    expect(res.body.data).toMatchObject({ videoProvider: 'videosdk', zoom: { status: 'not_required', meetingId: null } })
    expect(zoomMock().meetings.size).toBe(calls)
  })

  it('a large webinar can still be a Zoom meeting', async () => {
    const res = await api<{ data: { videoProvider: string; zoom: { status: string } } }>('POST', '/api/live-events', {
      token: adminToken,
      body: { title: `VS event ${RUN} webinar`, startsAt: fromNow(3000).toISOString(), durationMinutes: 60, format: 'zoom', status: 'draft', videoProvider: 'meetings' },
    })
    expect(res.status).toBe(201)
    expect(res.body.data).toMatchObject({ videoProvider: 'meetings', zoom: { status: 'active' } })
  })

  it('only booked learners get in, as participants; admins host', async () => {
    expect((await tokenOf('events', eventId, learner.token)).body.error?.code).toBe('NOT_BOOKED')
    const rsvp = await api<{ data: { meetingLink: string | null; joinInPlatform: boolean; meetingId: string | null } }>('POST', `/api/live-events/${eventId}/rsvp`, { token: learner.token })
    expect(rsvp.body.data).toMatchObject({ meetingLink: `${siteUrl()}/live/${eventId}`, joinInPlatform: true, meetingId: null })
    const t = await tokenOf('events', eventId, learner.token)
    expect(t.status).toBe(200)
    expect(jwt.verify(t.body.data.token, SDK_SECRET)).toMatchObject({ role_type: 0, session_key: eventId, user_key: learner.id })
    expect(t.body.data.userName).toBe('Noor Khalid')
    const h = await tokenOf('events', eventId, adminToken)
    expect(jwt.verify(h.body.data.token, SDK_SECRET)).toMatchObject({ role_type: 1, tpc: t.body.data.topic })
    // An event keeps the length the admin set (60 minutes here) and ends hard 5 minutes after it; it opens 15 minutes early.
    const c = (await ctxOf('events', eventId, learner.token)).body.data
    expect(Date.parse(c.endsAt) - Date.parse(c.startsAt)).toBe(60 * 60_000)
    expect(Date.parse(c.hardEndsAt)).toBe(Date.parse(c.endsAt) + 5 * 60_000)
    expect(Date.parse(c.opensAt)).toBe(Date.parse(c.startsAt) - 15 * 60_000)
    expect((jwt.decode(t.body.data.token) as Record<string, number>)['exp']).toBe(Math.floor(Date.parse(c.hardEndsAt) / 1000))

    expect(h.body.data.userName).toBe('Amal Admin (AI Amplify)')
    expect((await tokenOf('events', eventId, stranger.token)).status).toBe(403)
  })

  it('the bookings panel shows who joined', async () => {
    await beacon('events', eventId, learner.token, 'joined')
    const res = await api<{ data: { bookings: { userId: string; joinedAt: string | null; online: boolean }[] } }>('GET', `/api/live-events/${eventId}/bookings`, { token: adminToken })
    expect(res.body.data.bookings.find((b) => b.userId === learner.id)).toMatchObject({ online: true })
    expect(res.body.data.bookings.find((b) => b.userId === learner.id)!.joinedAt).not.toBeNull()
  })
})

describe('the Video SDK webhook', () => {
  const sign = (body: string, secret = HOOK_SECRET, ts = Math.floor(Date.now() / 1000)) => ({
    'x-zm-request-timestamp': String(ts),
    'x-zm-signature': `v0=${createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex')}`,
  })
  const post = async (payload: object, headers?: Record<string, string>) => {
    const body = JSON.stringify(payload)
    const base = await startTestServer()
    const res = await fetch(`${base}/api/webhooks/zoom-videosdk`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(headers ?? sign(body)) }, body })
    return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null }
  }
  let sessionId: string
  let topic: string

  beforeAll(async () => {
    const res = await book(learner.token, await slot(mentor.id, 6))
    sessionId = res.body.session.id
    topic = (await tokenOf('sessions', sessionId, learner.token)).body.data.topic
  })

  it('answers url validation and refuses bad or Meetings-signed requests', async () => {
    const v = await post({ event: 'endpoint.url_validation', payload: { plainToken: 'abc123' } })
    expect(v.status).toBe(200)
    expect(v.body).toEqual({ plainToken: 'abc123', encryptedToken: createHmac('sha256', HOOK_SECRET).update('abc123').digest('hex') })
    const body = { event: 'session.started', payload: { object: { session_name: topic } } }
    expect((await post(body, sign(JSON.stringify(body), MEETINGS_HOOK_SECRET))).status).toBe(401)
    expect((await post(body, sign(JSON.stringify(body), HOOK_SECRET, Math.floor(Date.now() / 1000) - 600))).status).toBe(401)
    expect((await post(body, {})).status).toBe(401)
  })

  it('records the session and each person, once per delivery', async () => {
    const t0 = new Date(Date.now() - 20 * 60_000)
    const at = (min: number) => new Date(+t0 + min * 60_000).toISOString()
    const object = { session_id: `sdk-${RUN}`, session_name: topic, session_key: sessionId }
    expect((await post({ event: 'session.started', event_ts: 1, payload: { object: { ...object, start_time: at(0) } } })).status).toBe(200)
    const joined = { event: 'session.user_joined', event_ts: 2, payload: { object: { ...object, user: { id: '16778240', name: 'Noor Khalid', user_key: learner.id, participant_uuid: `p-${RUN}`, join_time: at(1) } } } }
    const left = { event: 'session.user_left', event_ts: 3, payload: { object: { ...object, user: { id: '16778240', name: 'Noor Khalid', user_key: learner.id, participant_uuid: `p-${RUN}`, leave_time: at(11) } } } }
    for (const e of [joined, joined, left, left]) expect((await post(e)).status).toBe(200)
    const [a] = await db.select().from(videoAttendance).where(and(eq(videoAttendance.mentorSessionId, sessionId), eq(videoAttendance.userId, learner.id)))
    expect(a!.sdkSeconds).toBe(600) // ten minutes, counted once despite the retries
    expect(a!.sdkFirstJoinedAt!.toISOString()).toBe(at(1))
    expect(a!.sdkLastLeftAt!.toISOString()).toBe(at(11))
    expect(a!.sdkOpenJoinAt).toBeNull()
    expect((await post({ event: 'session.ended', event_ts: 4, payload: { object: { ...object, start_time: at(0), end_time: at(12) } } })).status).toBe(200)
    const r = await row(sessionId)
    expect(r.videoStartedAt!.toISOString()).toBe(at(0))
    expect(r.videoEndedAt!.toISOString()).toBe(at(12))
  })

  it('ignores sessions it does not know, with a 200 so Zoom stops retrying', async () => {
    expect((await post({ event: 'session.started', payload: { object: { session_name: 'amnotours' } } })).status).toBe(200)
  })
})

describe('recording (an admin setting, off by default)', () => {
  type Setting = { recording: { enabled: boolean; available: boolean; unavailableReason: string | null; effective: boolean } }
  const get = (token: string) => api<{ data: Setting; error?: { code: string } }>('GET', '/api/admin/video-settings', { token })
  const put = (token: string, recording: boolean) => api<{ data: Setting; error?: { code: string } }>('PUT', '/api/admin/video-settings', { token, body: { recording } })

  it('is off by default, and unavailable with a reason while the recording keys are missing', async () => {
    const res = await get(adminToken)
    expect(res.status).toBe(200)
    expect(res.body.data.recording).toMatchObject({ enabled: false, available: false, effective: false })
    expect(res.body.data.recording.unavailableReason).toContain('ZOOM_VIDEO_SDK_API_KEY')
    expect(res.body.data.recording.unavailableReason).not.toContain(SDK_SECRET)
    expect((await put(adminToken, true)).body.error?.code).toBe('RECORDING_UNAVAILABLE')
  })

  it('only admins can see or change it', async () => {
    expect((await get(learner.token)).status).toBe(403)
    expect((await put(learner.token, true)).status).toBe(403)
    expect((await put(mentorToken, true)).status).toBe(403)
  })

  it('an admin switches it on (audited); new calls record and say so, a call already started does not change', async () => {
    // A call that started while recording was off.
    const before = await book(learner.token, await slot(mentor.id, 7))
    const beforeId = before.body.session.id
    expect((await tokenOf('sessions', beforeId, mentorToken)).body.data.recorded).toBe(false)
    expect((await ctxOf('sessions', beforeId, learner.token)).body.data).toMatchObject({ recorded: false })

    env['ZOOM_VIDEO_SDK_API_KEY'] = 'test-api-key'
    env['ZOOM_VIDEO_SDK_API_SECRET'] = 'test-api-secret'
    const on = await put(adminToken, true)
    expect(on.status).toBe(200)
    expect(on.body.data.recording).toMatchObject({ enabled: true, available: true, effective: true })
    await flushAuditWrites()
    const audit = await db
      .select()
      .from(adminAuditLog)
      .where(and(eq(adminAuditLog.actorUserId, admin.id), sql`${adminAuditLog.requestSummary}->>'event' = 'settings.video_recording'`))
    expect(audit.at(-1)!.requestSummary).toMatchObject({ before: false, after: true })

    // A new call: the learner sees it before joining, and the token says so.
    const fresh = await book(learner.token, await slot(mentor.id, 8))
    const freshId = fresh.body.session.id
    expect((await ctxOf('sessions', freshId, learner.token)).body.data).toMatchObject({ recorded: true })
    expect((await tokenOf('sessions', freshId, learner.token)).body.data.recorded).toBe(true)
    expect((await row(freshId)).videoRecording).toBe(true)
    // The call that started earlier stays unrecorded.
    expect((await tokenOf('sessions', beforeId, learner.token)).body.data.recorded).toBe(false)

    // Off again: new calls don't record; the recorded one keeps recording.
    expect((await put(adminToken, false)).body.data.recording.enabled).toBe(false)
    const later = await book(learner.token, await slot(mentor.id, 9))
    expect((await ctxOf('sessions', later.body.session.id, learner.token)).body.data.recorded).toBe(false)
    expect((await tokenOf('sessions', freshId, mentorToken)).body.data.recorded).toBe(true)
  })
})

describe('join diagnostics from the call page', () => {
  it('takes a join step and an SDK code from someone signed in, and nothing else', async () => {
    const res = await book(learner.token, await slot(mentor.id, 12))
    const id = res.body.session.id
    const diag = (token: string | undefined, body: object) => api('POST', `/api/video/sessions/${id}/diag`, { token, body })
    expect((await diag(learner.token, { stage: 'timeout', code: '200', detail: 'join timed out' })).status).toBe(204)
    expect((await diag(learner.token, { stage: 'bogus' })).status).toBe(422)
    expect((await diag(learner.token, { stage: 'failed', email: 'x@y.z' })).status).toBe(422)
    expect((await diag(undefined, { stage: 'init_start' })).status).toBe(401)
  })
})
