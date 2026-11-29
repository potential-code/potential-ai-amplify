/**
 * Mentor session length (Mamoon, 29 Nov 2026): every mentor slot, and so
 * every mentor session, is 30 minutes. Used by the server when it creates
 * slots (services/mentor_availability.service.ts) and by the mentor's
 * Availability page, which offers starts on :00 and :30.
 *
 * Slots made before this keep the start and end they were stored with (1 hour).
 */
export const MENTOR_SLOT_MINUTES = 30

/**
 * A slot may start on a half hour in the mentor's own timezone. The server
 * doesn't know that timezone, so it accepts any start on a 15-minute boundary
 * in UTC (every timezone's offset is a multiple of 15 minutes, so :00 and :30
 * local are always on it) with no seconds.
 */
export const SLOT_START_STEP_MINUTES = 15

export function isValidSlotStart(d: Date): boolean {
  return Number.isFinite(d.getTime()) && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0 && d.getUTCMinutes() % SLOT_START_STEP_MINUTES === 0
}
