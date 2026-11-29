import { pgTable, uuid, text, timestamp, integer, boolean, index, uniqueIndex, check } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { users } from './users'
import { mentorSessions } from './mentorSessions'
import { liveEvents } from './liveEvents'

/**
 * Who joined an in-platform call (Zoom Video SDK) and when: one row per
 * person per mentor session or live event (services/videoSession.service.ts).
 *
 * Filled from three sources, each idempotent:
 *  - the server, when it issues the person a join token (token_*);
 *  - the call page's join / heartbeat / leave beacons (first_joined_at …
 *    seconds, online);
 *  - the Video SDK webhooks session.user_joined / session.user_left
 *    (sdk_*), matched by session name and the JWT's user_key.
 * Exactly one of mentor_session_id / live_event_id is set.
 */
export const videoAttendance = pgTable('video_attendance', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  mentorSessionId: uuid('mentor_session_id').references(() => mentorSessions.id, { onDelete: 'cascade' }),
  liveEventId: uuid('live_event_id').references(() => liveEvents.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  /** host | participant | support */
  role: text('role').notNull(),
  /** The name the others saw in the call (a minor: first name + initial). */
  displayName: text('display_name').notNull(),
  firstTokenAt: timestamp('first_token_at', { withTimezone: true }),
  lastTokenAt: timestamp('last_token_at', { withTimezone: true }),
  tokenCount: integer('token_count').notNull().default(0),
  // Beacons from the call page.
  firstJoinedAt: timestamp('first_joined_at', { withTimezone: true }),
  lastJoinedAt: timestamp('last_joined_at', { withTimezone: true }),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  lastLeftAt: timestamp('last_left_at', { withTimezone: true }),
  joinCount: integer('join_count').notNull().default(0),
  /** Seconds in the call, added up from the page's heartbeats (at most 90 s per beat). */
  seconds: integer('seconds').notNull().default(0),
  online: boolean('online').notNull().default(false),
  // From the Video SDK webhooks.
  sdkFirstJoinedAt: timestamp('sdk_first_joined_at', { withTimezone: true }),
  sdkLastLeftAt: timestamp('sdk_last_left_at', { withTimezone: true }),
  sdkSeconds: integer('sdk_seconds').notNull().default(0),
  sdkOpenJoinAt: timestamp('sdk_open_join_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`now()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`now()`),
}, (t) => [
  uniqueIndex('video_attendance_session_user_idx').on(t.mentorSessionId, t.userId).where(sql`${t.mentorSessionId} is not null`),
  uniqueIndex('video_attendance_event_user_idx').on(t.liveEventId, t.userId).where(sql`${t.liveEventId} is not null`),
  index('video_attendance_event_idx').on(t.liveEventId),
  check('video_attendance_one_target_check', sql`(${t.mentorSessionId} is null) <> (${t.liveEventId} is null)`),
  check('video_attendance_role_check', sql`${t.role} in ('host', 'participant', 'support')`),
])

/**
 * Video SDK webhook deliveries already applied, so a retry from Zoom changes
 * nothing (the key is a hash of the event, its time and the participant).
 * Rows older than a week are pruned by the webhook route.
 */
export const videoWebhookEvents = pgTable('video_webhook_events', {
  key: text('key').primaryKey(),
  event: text('event').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().default(sql`now()`),
}, (t) => [index('video_webhook_events_received_idx').on(t.receivedAt)])

export type VideoAttendance = typeof videoAttendance.$inferSelect
