import { eq, and, lt, gt, lte, or, asc, desc, count, countDistinct, inArray } from "drizzle-orm";

import { db } from "../db";
import { mentorAvailabilitySlots, mentorSessions, users } from "../db/schema";
import { AppError } from "../utils/app-error";
import { sessionLinkFor, type SessionLink } from "./sessionLinks";
import { MENTOR_SLOT_MINUTES, isValidSlotStart } from "../../shared/mentorSlots";

export { MENTOR_SLOT_MINUTES };

/** A new slot's end: MENTOR_SLOT_MINUTES after its start. */
export const slotEnd = (startsAt: Date): Date => new Date(startsAt.getTime() + MENTOR_SLOT_MINUTES * 60_000);

// Re-export the slot type for use in controllers/routes.
export type Slot = typeof mentorAvailabilitySlots.$inferSelect;

/** Flat DB row returned by the joined sessions query. */
interface SessionRow {
  id: string;
  slotId: string;
  mentorUserId: string;
  smeUserId: string;
  status: string;
  meetingLink: string | null;
  videoProvider: string | null;
  cancelledBy: string | null;
  cancelledAt: Date | null;
  bookedAt: Date;
  createdAt: Date;
  updatedAt: Date;
  startsAt: Date;
  endsAt: Date;
  mentorNotes: string | null;
  smeName: string;
  smeEmail: string;
  smeAvatarUrl: string | null;
  smeCompany: string | null;
  smeCountry: string | null;
}

/** Session enriched with nested slot and smeUser objects — matches the frontend Session type. */
export interface SessionWithSlot {
  id: string;
  status: string;
  /** Where to join: the call page in AI Amplify (linkKind "platform", same tab) or the mentor's own link. */
  meetingLink: string | null;
  linkKind: SessionLink["kind"];
  cancelledBy: string | null;
  cancelledAt: Date | null;
  bookedAt: Date;
  slot: { startsAt: Date; endsAt: Date };
  /** `id` is the mentee's user id (used by the mentee-notes endpoints). */
  smeUser: {
    id: string;
    fullName: string;
    email: string;
    avatarUrl: string | null;
    company: string | null;
    country: string | null;
  };
  /** The mentor's private notes on this session. */
  mentorNotes: string | null;
  /** True when the session's end time has passed but it is still 'confirmed'. */
  needsCompletion: boolean;
}

function toSessionWithSlot(row: SessionRow, now: Date = new Date()): SessionWithSlot {
  const link = sessionLinkFor(row);
  return {
    id: row.id,
    status: row.status,
    meetingLink: link.url,
    linkKind: link.kind,
    cancelledBy: row.cancelledBy,
    cancelledAt: row.cancelledAt,
    bookedAt: row.bookedAt,
    slot: { startsAt: row.startsAt, endsAt: row.endsAt },
    smeUser: {
      id: row.smeUserId,
      fullName: row.smeName,
      email: row.smeEmail,
      avatarUrl: row.smeAvatarUrl,
      company: row.smeCompany,
      country: row.smeCountry,
    },
    mentorNotes: row.mentorNotes,
    needsCompletion: row.status === "confirmed" && row.endsAt.getTime() <= now.getTime(),
  };
}

// ---------------------------------------------------------------------------
// addSlots
// ---------------------------------------------------------------------------

/**
 * Bulk-inserts availability slots for a mentor.
 *
 * Each slot is MENTOR_SLOT_MINUTES long (30 minutes: endsAt = startsAt +
 * 30 min). Starts may fall on :00 or :30 in the mentor's timezone (the
 * server checks a 15-minute UTC boundary, shared/mentorSlots.ts). Slots made
 * before 30-minute sessions keep their stored 1-hour start and end.
 *
 * A new slot that overlaps one the mentor already has (open or booked, of
 * any length) is skipped, as is one that overlaps an earlier slot in the same
 * request; the count comes back as skippedDuplicates. Back-to-back slots
 * (10:00-10:30 and 10:30-11:00) don't overlap.
 *
 * @param mentorUserId - The authenticated mentor's user ID.
 * @param slots        - Array of objects with a `startsAt` Date.
 * @returns The inserted slot rows.
 *
 * @throws AppError(400, "EMPTY_SLOTS")      — slots array is empty.
 * @throws AppError(400, "PAST_DATE")        — any slot starts at or before now.
 * @throws AppError(400, "BAD_SLOT_START")   — a start isn't on a half hour.
 * @throws AppError(409, "DUPLICATE_SLOTS")  — every slot already exists or overlaps one.
 */
export async function addSlots(
  mentorUserId: string,
  slots: { startsAt: Date }[],
): Promise<{ inserted: Slot[]; skippedDuplicates: number }> {
  if (slots.length === 0) {
    throw new AppError("At least one slot is required", 400, "EMPTY_SLOTS");
  }

  const now = new Date();
  for (const slot of slots) {
    if (!isValidSlotStart(slot.startsAt)) {
      throw new AppError("Slots start on the hour or the half hour", 400, "BAD_SLOT_START");
    }
    if (slot.startsAt <= now) {
      throw new AppError("Cannot add slots in the past", 400, "PAST_DATE");
    }
  }

  const sorted = [...slots].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const first = sorted[0]!.startsAt;
  const lastEnd = slotEnd(sorted[sorted.length - 1]!.startsAt);

  // The mentor's existing slots that could overlap the incoming times.
  const existing = await db
    .select({ startsAt: mentorAvailabilitySlots.startsAt, endsAt: mentorAvailabilitySlots.endsAt })
    .from(mentorAvailabilitySlots)
    .where(
      and(
        eq(mentorAvailabilitySlots.mentorUserId, mentorUserId),
        lt(mentorAvailabilitySlots.startsAt, lastEnd),
        gt(mentorAvailabilitySlots.endsAt, first),
      ),
    );

  const taken = existing.map((s) => ({ start: s.startsAt.getTime(), end: s.endsAt.getTime() }));
  const newSlots: { startsAt: Date; endsAt: Date }[] = [];
  for (const s of sorted) {
    const start = s.startsAt.getTime();
    const end = slotEnd(s.startsAt).getTime();
    if (taken.some((t) => t.start < end && t.end > start)) continue;
    taken.push({ start, end });
    newSlots.push({ startsAt: s.startsAt, endsAt: new Date(end) });
  }
  const skippedDuplicates = slots.length - newSlots.length;

  if (newSlots.length === 0) {
    throw new AppError(
      "All selected slots already exist",
      409,
      "DUPLICATE_SLOTS",
    );
  }

  const values = newSlots.map((slot) => ({
    mentorUserId,
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
    isAvailable: true,
  }));

  const inserted = await db
    .insert(mentorAvailabilitySlots)
    .values(values)
    .returning();

  return { inserted, skippedDuplicates };
}

// ---------------------------------------------------------------------------
// getSlots
// ---------------------------------------------------------------------------

/**
 * Returns all availability slots for a mentor split into upcoming and past buckets.
 *
 * Upcoming slots are sorted by startsAt ASC (next session first).
 * Past slots are sorted by startsAt DESC (most recent first).
 *
 * @param mentorUserId - The authenticated mentor's user ID.
 */
export async function getSlots(
  mentorUserId: string,
): Promise<{ upcoming: Slot[]; past: Slot[] }> {
  const now = new Date();

  const [upcomingRows, pastRows] = await Promise.all([
    db
      .select()
      .from(mentorAvailabilitySlots)
      .where(
        and(
          eq(mentorAvailabilitySlots.mentorUserId, mentorUserId),
          gt(mentorAvailabilitySlots.startsAt, now),
        ),
      )
      .orderBy(asc(mentorAvailabilitySlots.startsAt)),
    db
      .select()
      .from(mentorAvailabilitySlots)
      .where(
        and(
          eq(mentorAvailabilitySlots.mentorUserId, mentorUserId),
          lte(mentorAvailabilitySlots.startsAt, now),
        ),
      )
      .orderBy(desc(mentorAvailabilitySlots.startsAt)),
  ]);

  return { upcoming: upcomingRows, past: pastRows };
}

// ---------------------------------------------------------------------------
// deleteSlot
// ---------------------------------------------------------------------------

/**
 * Deletes a single availability slot owned by the given mentor.
 *
 * Prevents deletion of booked slots (isAvailable === false) to avoid
 * orphaning an already-confirmed session.
 *
 * @param mentorUserId - The authenticated mentor's user ID.
 * @param slotId       - UUID of the slot to delete.
 *
 * @throws AppError(404, "NOT_FOUND")           — slot does not exist or belongs to another mentor.
 * @throws AppError(409, "SLOT_ALREADY_BOOKED") — slot has been booked and cannot be removed.
 */
export async function deleteSlot(
  mentorUserId: string,
  slotId: string,
): Promise<void> {
  const [slot] = await db
    .select()
    .from(mentorAvailabilitySlots)
    .where(
      and(
        eq(mentorAvailabilitySlots.id, slotId),
        eq(mentorAvailabilitySlots.mentorUserId, mentorUserId),
      ),
    )
    .limit(1);

  if (!slot) {
    throw new AppError("Not found", 404, "NOT_FOUND");
  }

  if (!slot.isAvailable) {
    throw new AppError("Cannot delete a booked slot", 409, "SLOT_ALREADY_BOOKED");
  }

  await db
    .delete(mentorAvailabilitySlots)
    .where(eq(mentorAvailabilitySlots.id, slotId));
}

// ---------------------------------------------------------------------------
// bulkDeleteSlots
// ---------------------------------------------------------------------------

/**
 * Deletes multiple availability slots owned by the given mentor.
 *
 * Slots that are booked (isAvailable === false) or do not belong to this mentor
 * are silently skipped and counted in the `skipped` return value.
 *
 * @param mentorUserId - The authenticated mentor's user ID.
 * @param slotIds      - Array of slot UUIDs to delete.
 * @returns Object with `deleted` (successful deletions) and `skipped` (booked or not found) counts.
 */
export async function bulkDeleteSlots(
  mentorUserId: string,
  slotIds: string[],
): Promise<{ deleted: number; skipped: number }> {
  if (slotIds.length === 0) {
    return { deleted: 0, skipped: 0 };
  }

  // Fetch all matching slots that belong to this mentor in one query.
  const ownedSlots = await db
    .select()
    .from(mentorAvailabilitySlots)
    .where(
      and(
        inArray(mentorAvailabilitySlots.id, slotIds),
        eq(mentorAvailabilitySlots.mentorUserId, mentorUserId),
      ),
    );

  // Separate deletable (unbooked) from skippable (booked or not found).
  const deletableIds = ownedSlots
    .filter((s) => s.isAvailable)
    .map((s) => s.id);

  // Slots requested but not owned by this mentor are also skipped.
  const notOwned = slotIds.length - ownedSlots.length;
  const booked = ownedSlots.length - deletableIds.length;
  const skipped = notOwned + booked;

  if (deletableIds.length > 0) {
    await db
      .delete(mentorAvailabilitySlots)
      .where(inArray(mentorAvailabilitySlots.id, deletableIds));
  }

  return { deleted: deletableIds.length, skipped };
}

// ---------------------------------------------------------------------------
// getMentorAnalytics
// ---------------------------------------------------------------------------

/**
 * Returns high-level analytics for a mentor's dashboard overview card.
 *
 * - upcomingSessions:  confirmed sessions whose slot hasn't started yet.
 * - totalMentees:      distinct SME users who have ever booked this mentor.
 * - completedSessions: sessions marked as 'completed'.
 *
 * @param mentorUserId - The authenticated mentor's user ID.
 */
export async function getMentorAnalytics(mentorUserId: string): Promise<{
  upcomingSessions: number;
  totalMentees: number;
  completedSessions: number;
  sessionsNeedingCompletion: number;
}> {
  const now = new Date();

  const [upcomingResult, menteesResult, completedResult, needsCompletionResult] = await Promise.all([
    // Upcoming confirmed sessions: join to slots to filter by startsAt > now.
    db
      .select({ value: count() })
      .from(mentorSessions)
      .innerJoin(
        mentorAvailabilitySlots,
        eq(mentorSessions.slotId, mentorAvailabilitySlots.id),
      )
      .where(
        and(
          eq(mentorSessions.mentorUserId, mentorUserId),
          eq(mentorSessions.status, "confirmed"),
          gt(mentorAvailabilitySlots.startsAt, now),
        ),
      ),

    // Distinct mentees across all sessions (any status).
    db
      .select({ value: countDistinct(mentorSessions.smeUserId) })
      .from(mentorSessions)
      .where(eq(mentorSessions.mentorUserId, mentorUserId)),

    // Completed sessions.
    db
      .select({ value: count() })
      .from(mentorSessions)
      .where(
        and(
          eq(mentorSessions.mentorUserId, mentorUserId),
          eq(mentorSessions.status, "completed"),
        ),
      ),

    // Ended but never marked complete or cancelled.
    db
      .select({ value: count() })
      .from(mentorSessions)
      .innerJoin(
        mentorAvailabilitySlots,
        eq(mentorSessions.slotId, mentorAvailabilitySlots.id),
      )
      .where(
        and(
          eq(mentorSessions.mentorUserId, mentorUserId),
          eq(mentorSessions.status, "confirmed"),
          lte(mentorAvailabilitySlots.endsAt, now),
        ),
      ),
  ]);

  return {
    upcomingSessions: Number(upcomingResult[0]?.value ?? 0),
    totalMentees: Number(menteesResult[0]?.value ?? 0),
    completedSessions: Number(completedResult[0]?.value ?? 0),
    sessionsNeedingCompletion: Number(needsCompletionResult[0]?.value ?? 0),
  };
}

// ---------------------------------------------------------------------------
// getMentorSessions
// ---------------------------------------------------------------------------

/**
 * Returns all sessions for a mentor, split into upcoming and past buckets,
 * enriched with slot timing and SME user details.
 *
 * Upcoming:  status = 'confirmed' AND slot.endsAt > now (not started yet, or
 *            in progress right now) — sorted ASC.
 * Past:      slot.endsAt <= now, or status completed/cancelled — sorted DESC.
 *            Confirmed sessions whose end time has passed are included with
 *            `needsCompletion: true` so the mentor can mark them completed
 *            or cancelled (PATCH /sessions/:id/complete | /cancel).
 *
 * @param mentorUserId - The authenticated mentor's user ID.
 */
export async function getMentorSessions(mentorUserId: string): Promise<{
  upcoming: SessionWithSlot[];
  past: SessionWithSlot[];
}> {
  const now = new Date();

  // Shared column selection — reused for both upcoming and past queries.
  const sessionFields = {
    id: mentorSessions.id,
    slotId: mentorSessions.slotId,
    mentorUserId: mentorSessions.mentorUserId,
    smeUserId: mentorSessions.smeUserId,
    status: mentorSessions.status,
    meetingLink: mentorSessions.meetingLink,
    videoProvider: mentorSessions.videoProvider,
    cancelledBy: mentorSessions.cancelledBy,
    cancelledAt: mentorSessions.cancelledAt,
    bookedAt: mentorSessions.bookedAt,
    createdAt: mentorSessions.createdAt,
    updatedAt: mentorSessions.updatedAt,
    startsAt: mentorAvailabilitySlots.startsAt,
    endsAt: mentorAvailabilitySlots.endsAt,
    mentorNotes: mentorSessions.mentorNotes,
    smeName: users.fullName,
    smeEmail: users.email,
    smeAvatarUrl: users.avatarUrl,
    smeCompany: users.company,
    smeCountry: users.country,
  } as const;

  const [upcomingRows, pastRows] = await Promise.all([
    db
      .select(sessionFields)
      .from(mentorSessions)
      .innerJoin(
        mentorAvailabilitySlots,
        eq(mentorSessions.slotId, mentorAvailabilitySlots.id),
      )
      .innerJoin(users, eq(mentorSessions.smeUserId, users.id))
      .where(
        and(
          eq(mentorSessions.mentorUserId, mentorUserId),
          eq(mentorSessions.status, "confirmed"),
          gt(mentorAvailabilitySlots.endsAt, now),
        ),
      )
      .orderBy(asc(mentorAvailabilitySlots.startsAt)),

    db
      .select(sessionFields)
      .from(mentorSessions)
      .innerJoin(
        mentorAvailabilitySlots,
        eq(mentorSessions.slotId, mentorAvailabilitySlots.id),
      )
      .innerJoin(users, eq(mentorSessions.smeUserId, users.id))
      .where(
        and(
          eq(mentorSessions.mentorUserId, mentorUserId),
          or(
            lte(mentorAvailabilitySlots.endsAt, now),
            inArray(mentorSessions.status, ["completed", "cancelled"]),
          ),
        ),
      )
      .orderBy(desc(mentorAvailabilitySlots.startsAt)),
  ]);

  return {
    upcoming: upcomingRows.map((r) => toSessionWithSlot(r, now)),
    past: pastRows.map((r) => toSessionWithSlot(r, now)),
  };
}
