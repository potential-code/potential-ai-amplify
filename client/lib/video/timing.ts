/**
 * When a call ends, and what the time-left pill says (Mamoon, 29 Nov 2026):
 * mentor sessions are 30 minutes, the room opens 10 minutes before the start
 * (the server's `opensAt`), a "5 minutes left" notice shows, and the call ends
 * for everyone 5 minutes after the scheduled end. The server sends that hard
 * end as `hardEndsAt`; until it does, a session's hard end is `endsAt` + 5
 * minutes. Live events have no hard end unless the server sends one.
 *
 * Kept free of React so it can be tested on its own.
 */

/** A session's grace after its scheduled end, when the server doesn't say. */
export const SESSION_GRACE_MS = 5 * 60_000
/** The last stretch: the pill changes colour and the notice shows. */
export const LAST_MINUTES_MS = 5 * 60_000

export interface CallTimes {
  kind: 'session' | 'event'
  endsAt: string
  hardEndsAt?: string | null
}

/** The moment the call ends for everyone (ms since epoch), or null when it doesn't. */
export function hardEndOf(c: CallTimes): number | null {
  const given = c.hardEndsAt ? Date.parse(c.hardEndsAt) : NaN
  if (Number.isFinite(given)) return given
  if (c.kind !== 'session') return null
  const end = Date.parse(c.endsAt)
  return Number.isFinite(end) ? end + SESSION_GRACE_MS : null
}

/** What the pill counts to: the hard end where there is one, else the scheduled end. */
export function countdownTarget(c: CallTimes): number {
  return hardEndOf(c) ?? Date.parse(c.endsAt)
}

/** "4:59", or "1:02:03" past the hour. Whole seconds, rounded up, never negative. */
export function clockText(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

export type TimePhase = 'normal' | 'last' | 'over'

/** Where the call is against its target: plenty of time, the last 5 minutes, or over. */
export function timePhase(now: number, target: number): TimePhase {
  const left = target - now
  if (left <= 0) return 'over'
  if (left <= LAST_MINUTES_MS) return 'last'
  return 'normal'
}

/**
 * Milliseconds until the next moment the phase changes (the last 5 minutes,
 * then the end), or null when nothing more changes. Lets the screen wake at
 * exactly those moments instead of re-rendering every second.
 */
export function msToNextPhase(now: number, target: number): number | null {
  const left = target - now
  if (left <= 0) return null
  if (left > LAST_MINUTES_MS) return left - LAST_MINUTES_MS
  return left
}
