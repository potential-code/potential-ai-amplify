import { describe, it, expect, beforeAll, afterAll } from 'bun:test'
import { eq } from 'drizzle-orm'
import { db } from '../db'
import { users, mentorAvailabilitySlots } from '../db/schema'
import { startTestServer, stopTestServer, api, createTestUser, cleanupFixtureUsers, signIn, type TestUser } from './helpers'
import { MENTOR_SLOT_MINUTES } from '../services/mentor_availability.service'
import { isValidSlotStart } from '../../shared/mentorSlots'
import { sessionLength, withLength } from '../services/notifications.service'

/**
 * Mentor slots are 30 minutes (Mamoon, 29 Nov 2026): new slots end
 * MENTOR_SLOT_MINUTES after they start, start on :00 or :30, sit back to back
 * with their neighbours, and never overlap a slot the mentor already has,
 * including 1-hour slots made before the change (which keep their stored times).
 */

type SlotRow = { id: string; startsAt: string; endsAt: string; isAvailable: boolean }
type Added = { slots: SlotRow[]; skippedDuplicates: number; error?: { code: string } }

let mentor: TestUser
let mentorToken: string

/** A UTC time `days` days ahead at hh:mm, so the minutes are exact. */
function at(days: number, hh: number, mm: number): Date {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + days)
  d.setUTCHours(hh, mm, 0, 0)
  return d
}
const add = (...starts: Date[]) =>
  api<Added>('POST', '/api/mentor/availability', { token: mentorToken, body: { slots: starts.map((s) => ({ startsAt: s.toISOString() })) } })
const minutesOf = (s: { startsAt: string | Date; endsAt: string | Date }) => (new Date(s.endsAt).getTime() - new Date(s.startsAt).getTime()) / 60_000

beforeAll(async () => {
  await startTestServer()
  mentor = await createTestUser('slots-mentor')
  await db.update(users).set({ role: 'mentor', fullName: 'Sara Slots' }).where(eq(users.id, mentor.id))
  mentorToken = await signIn(mentor.email, mentor.password)
})

afterAll(async () => {
  await db.delete(mentorAvailabilitySlots).where(eq(mentorAvailabilitySlots.mentorUserId, mentor.id))
  await cleanupFixtureUsers()
  await stopTestServer()
})

describe('30-minute mentor slots', () => {
  it('the constant is 30 minutes', () => {
    expect(MENTOR_SLOT_MINUTES).toBe(30)
  })

  it('a new slot on the hour is 30 minutes long', async () => {
    const res = await add(at(3, 9, 0))
    expect(res.status).toBe(201)
    expect(res.body.slots).toHaveLength(1)
    expect(minutesOf(res.body.slots[0]!)).toBe(30)
  })

  it('a slot may start on the half hour', async () => {
    const res = await add(at(3, 9, 30))
    expect(res.status).toBe(201)
    const s = res.body.slots[0]!
    expect(new Date(s.startsAt).getUTCMinutes()).toBe(30)
    expect(new Date(s.endsAt).toISOString()).toBe(at(3, 10, 0).toISOString())
  })

  it('back-to-back neighbours are both added; an overlap or a repeat is skipped', async () => {
    // 09:00 and 09:30 exist (above). 10:00 sits right after 09:30; 09:30 again is a repeat.
    const res = await add(at(3, 10, 0), at(3, 9, 30), at(3, 10, 30))
    expect(res.status).toBe(201)
    expect(res.body.slots.map((s) => new Date(s.startsAt).toISOString()).sort()).toEqual([at(3, 10, 0).toISOString(), at(3, 10, 30).toISOString()])
    expect(res.body.skippedDuplicates).toBe(1)
    // All of them already there: 409.
    const again = await add(at(3, 9, 0), at(3, 9, 30))
    expect(again.status).toBe(409)
    expect(again.body.error?.code).toBe('DUPLICATE_SLOTS')
  })

  it('two overlapping times in one request: only the first is added', async () => {
    const res = await add(at(4, 8, 0), at(4, 8, 15))
    expect(res.status).toBe(201)
    expect(res.body.slots).toHaveLength(1)
    expect(res.body.skippedDuplicates).toBe(1)
  })

  it('refuses a start that is not on a half hour (in any timezone) or has seconds', async () => {
    const odd = at(5, 9, 10)
    const res = await add(odd)
    expect(res.status).toBe(400)
    expect(res.body.error?.code).toBe('BAD_SLOT_START')
    const secs = at(5, 9, 0)
    secs.setUTCSeconds(20)
    expect((await add(secs)).body.error?.code).toBe('BAD_SLOT_START')
    expect(isValidSlotStart(at(5, 9, 45))).toBe(true) // :00 local in a +5:45 timezone
  })

  it('keeps an existing 1-hour slot as stored, and no new slot overlaps it', async () => {
    // Made before 30-minute sessions (written directly): 14:00 to 15:00.
    const [legacy] = await db
      .insert(mentorAvailabilitySlots)
      .values({ mentorUserId: mentor.id, startsAt: at(6, 14, 0), endsAt: at(6, 15, 0) })
      .returning()
    const inside = await add(at(6, 14, 30))
    expect(inside.status).toBe(409)
    const res = await add(at(6, 13, 30), at(6, 14, 0), at(6, 15, 0))
    expect(res.status).toBe(201)
    expect(res.body.slots.map((s) => new Date(s.startsAt).toISOString()).sort()).toEqual([at(6, 13, 30).toISOString(), at(6, 15, 0).toISOString()])
    expect(res.body.skippedDuplicates).toBe(1)

    const list = await api<{ upcoming: SlotRow[] }>('GET', '/api/mentor/availability', { token: mentorToken })
    const kept = list.body.upcoming.find((s) => s.id === legacy!.id)!
    expect(minutesOf(kept)).toBe(60)
    expect(list.body.upcoming.filter((s) => s.id !== legacy!.id).every((s) => minutesOf(s) === 30)).toBe(true)
  })

  it('still refuses the past', async () => {
    const res = await add(at(-1, 9, 0))
    expect(res.status).toBe(400)
    expect(res.body.error?.code).toBe('PAST_DATE')
  })
})

describe('the session length in emails', () => {
  it('is the real length: 30 minutes, or 1 hour for a session booked before the change', () => {
    const start = new Date('2026-12-02T14:00:00Z')
    expect(withLength('Wed 2 Dec, 18:00', start, new Date(+start + 30 * 60_000))).toBe('Wed 2 Dec, 18:00 (30 minutes)')
    expect(sessionLength(start, new Date(+start + 60 * 60_000))).toBe('1 hour')
    expect(withLength('x', start, start)).toBe('x')
  })
})
