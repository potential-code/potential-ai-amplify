import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db";
import { eventRsvps, liveEvents, mentorAvailabilitySlots, mentorSessions, users, videoAttendance, type MentorSession, type VideoAttendance } from "../db/schema";
import { AppError } from "../utils/app-error";
import { recordAuditEvent } from "../middleware/audit-log";
import {
  eventProviderOf,
  CALL_HARD_END_MINUTES,
  joinEarlyMinutes,
  sessionProviderOf,
  CALL_BRAND,
  supportJoinEnabled,
  videoSdkConfigured,
  videoSdkCredentials,
  type VideoProvider,
} from "./video/config";
import { derivePasscode, deriveTopic, signVideoSdkJwt, videoSdkClaims } from "./video/jwt";
import type { AuthUser } from "../middleware/authenticate";
import { getRecordingSetting } from "./platformSettings.service";

/**
 * In-platform calls (Zoom Video SDK) for mentor sessions and live events:
 * who may join, when, in which role, and the short-lived JWT that lets them
 * in. The SDK secret never leaves this server; the browser gets a signed
 * token for one person and one session, and only while the join window is
 * open (mentor sessions: 10 minutes before the start; live events: 15) until
 * the hard end, 5 minutes after the scheduled end (video/config.ts). The
 * token expires at the hard end, and none is issued after it.
 *
 *  - Mentor session: its mentor (host, role_type 1), its learner (participant,
 *    0). An admin only with VIDEO_SUPPORT_JOIN=true, as "AI Amplify support"
 *    (participant), audited. Nobody else.
 *
 * Ported from Tatawwar. AI Amplify's learners are adults, so people appear
 * under their own names, and its UI is in English.
 *  - Live event: learners who booked (participant), admins (host).
 *
 * Attendance comes from the token issue (here), the call page's join /
 * heartbeat / leave beacons (recordBeacon) and the Video SDK webhooks
 * (videoWebhook.service.ts). Every token issued is written to the audit log.
 */

export type CallKind = "session" | "event";
export type CallRole = "host" | "participant" | "support";
/** open: you can join now; too_early / ended: outside the window; elsewhere: not an in-platform call; unavailable: the SDK isn't set up. */
export type CallState = "open" | "too_early" | "ended" | "cancelled" | "elsewhere" | "unavailable";

export interface CallContext {
  kind: CallKind;
  id: string;
  /** For a session: "Session with <name>"; for an event: its title. */
  title: string;
  /** The other person (a session), or null (an event). */
  otherName: string | null;
  startsAt: string;
  endsAt: string;
  opensAt: string;
  /** The same as hardEndsAt: no token is issued after it. */
  closesAt: string;
  /** The call ends for everyone at this time (endsAt + 5 minutes); tokens expire by then. */
  hardEndsAt: string;
  state: CallState;
  provider: VideoProvider | null;
  role: CallRole;
  /** The name the others will see. */
  displayName: string;
  /** Where to go back to. */
  backPath: string;
  /** The page's language. AI Amplify's interface is English. */
  language: "en" | "ar";
  /** Cloud recording is on for this call (MENTOR_RECORDING_ENABLED; off). The screen says either way. */
  recorded: boolean;
  /** The host is in the call now (their page's beacons, or the webhook). Informational: Zoom lets participants join first. */
  hostPresent: boolean;
}

export interface CallToken {
  /** This call is recorded (fixed when it started). The page shows it before and during the call. */
  recorded: boolean;
  /** The Video SDK JWT for this person and this session. */
  token: string;
  /** The session name (tpc) to join with. */
  topic: string;
  passcode: string;
  userName: string;
  role: CallRole;
  expiresAt: string;
}

const minutes = (n: number) => n * 60_000;

/** When a call opens and when it ends for everyone (the hard end; closesAt is the same time). */
export function joinWindow(kind: CallKind, startsAt: Date, endsAt: Date): { opensAt: Date; closesAt: Date; hardEndsAt: Date } {
  const hardEndsAt = new Date(endsAt.getTime() + minutes(CALL_HARD_END_MINUTES));
  return { opensAt: new Date(startsAt.getTime() - minutes(joinEarlyMinutes(kind))), closesAt: hardEndsAt, hardEndsAt };
}

function windowState(kind: CallKind, startsAt: Date, endsAt: Date, now: Date): "open" | "too_early" | "ended" {
  const { opensAt, hardEndsAt } = joinWindow(kind, startsAt, endsAt);
  if (now < opensAt) return "too_early";
  if (now >= hardEndsAt) return "ended";
  return "open";
}

const firstName = (full: string) => full.trim().split(/\s+/)[0] ?? "";

// ---------------------------------------------------------------------------
// Resolving who you are in a call
// ---------------------------------------------------------------------------

interface Resolved {
  ctx: CallContext;
  /** Fixed when the call's first token was issued; null before. */
  storedRecording: boolean | null;
  /** For mentor sessions / events: the row's stored session name, if any. */
  storedTopic: string | null;
  startsAt: Date;
  endsAt: Date;
}

const forbidden = (message: string, code = "FORBIDDEN") => new AppError(message, 403, code);

function refuseOperatorKeys(user: AuthUser) {
  // Operator keys (Maya) act on data; they never join a call.
  if (user.via === "operator_key") throw forbidden("Calls are for people, not operator keys.", "OPERATOR_KEY");
}

interface SessionContext {
  session: MentorSession;
  startsAt: Date;
  endsAt: Date;
  mentor: { id: string; fullName: string };
  sme: { id: string; fullName: string };
}

const mentorUser = alias(users, "mentor_user");
const smeUser = alias(users, "sme_user");

/** A mentor session with its slot times and both people, or null. */
async function loadSessionContext(id: string): Promise<SessionContext | null> {
  const [r] = await db
    .select({
      session: mentorSessions,
      startsAt: mentorAvailabilitySlots.startsAt,
      endsAt: mentorAvailabilitySlots.endsAt,
      mentorName: mentorUser.fullName,
      smeName: smeUser.fullName,
    })
    .from(mentorSessions)
    .innerJoin(mentorAvailabilitySlots, eq(mentorAvailabilitySlots.id, mentorSessions.slotId))
    .innerJoin(mentorUser, eq(mentorUser.id, mentorSessions.mentorUserId))
    .innerJoin(smeUser, eq(smeUser.id, mentorSessions.smeUserId))
    .where(eq(mentorSessions.id, id))
    .limit(1);
  if (!r) return null;
  return {
    session: r.session,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    mentor: { id: r.session.mentorUserId, fullName: r.mentorName },
    sme: { id: r.session.smeUserId, fullName: r.smeName },
  };
}

async function resolveSession(id: string, user: AuthUser, now: Date, wantSupport: boolean): Promise<Resolved> {
  const ctx = await loadSessionContext(id);
  if (!ctx) throw new AppError("Session not found", 404, "NOT_FOUND");
  const s = ctx.session;
  let role: CallRole;
  if (user.userId === ctx.mentor.id) role = "host";
  else if (user.userId === ctx.sme.id) role = "participant";
  else if (user.role === "admin") {
    if (!supportJoinEnabled()) throw forbidden("Joining a mentor session as support is switched off on this server.", "SUPPORT_JOIN_OFF");
    if (!wantSupport) throw forbidden("Admins join a mentor session only as support, from Admin → Mentor sessions.", "SUPPORT_ONLY");
    role = "support";
  } else throw forbidden("This session is between a mentor and a learner. Check that you're signed in with the right account.", "NOT_IN_SESSION");

  const [me] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, user.userId));
  const mentee = ctx.sme.fullName;
  const displayName =
    role === "host" ? ctx.mentor.fullName : role === "participant" ? mentee : `${CALL_BRAND.support} (${firstName(me?.fullName ?? "") || "admin"})`;
  const provider = sessionProviderOf(s);
  const state: CallState =
    s.status === "cancelled"
      ? "cancelled"
      : provider !== "videosdk"
        ? "elsewhere"
        : !videoSdkConfigured()
          ? "unavailable"
          : windowState("session", ctx.startsAt, ctx.endsAt, now);
  const { opensAt, closesAt, hardEndsAt } = joinWindow("session", ctx.startsAt, ctx.endsAt);
  const otherName = role === "host" ? mentee : role === "participant" ? ctx.mentor.fullName : `${ctx.mentor.fullName} · ${mentee}`;
  return {
    storedRecording: s.videoRecording,
    storedTopic: s.videoSessionName,
    startsAt: ctx.startsAt,
    endsAt: ctx.endsAt,
    ctx: {
      kind: "session",
      id,
      title: otherName,
      otherName,
      startsAt: ctx.startsAt.toISOString(),
      endsAt: ctx.endsAt.toISOString(),
      opensAt: opensAt.toISOString(),
      closesAt: closesAt.toISOString(),
      hardEndsAt: hardEndsAt.toISOString(),
      state,
      provider,
      role,
      displayName,
      backPath: role === "host" ? "/mentor/dashboard/sessions" : role === "participant" ? "/dashboard/sessions" : "/admin/mentor-sessions",
      language: "en",
      recorded: false,
      hostPresent: false,
    },
  };
}

async function resolveEvent(id: string, user: AuthUser, now: Date): Promise<Resolved> {
  const [event] = await db.select().from(liveEvents).where(eq(liveEvents.id, id)).limit(1);
  const isAdmin = user.role === "admin";
  if (!event || (event.status !== "published" && !isAdmin)) throw new AppError("Event not found", 404, "NOT_FOUND");
  const [me] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, user.userId));
  let role: CallRole;
  if (isAdmin) role = "host";
  else {
    const [rsvp] = await db
      .select({ id: eventRsvps.id })
      .from(eventRsvps)
      .where(and(eq(eventRsvps.eventId, id), eq(eventRsvps.userId, user.userId)))
      .limit(1);
    if (!rsvp) throw forbidden("Book a place on this event first, from the Events page.", "NOT_BOOKED");
    role = "participant";
  }
  const provider = eventProviderOf(event);
  const state: CallState =
    provider !== "videosdk" ? "elsewhere" : !videoSdkConfigured() ? "unavailable" : windowState("event", event.startsAt, event.endsAt, now);
  const { opensAt, closesAt, hardEndsAt } = joinWindow("event", event.startsAt, event.endsAt);
  const name = me?.fullName ?? "";
  return {
    storedRecording: event.videoRecording,
    storedTopic: event.videoSessionName,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    ctx: {
      kind: "event",
      id,
      title: event.title,
      otherName: null,
      startsAt: event.startsAt.toISOString(),
      endsAt: event.endsAt.toISOString(),
      opensAt: opensAt.toISOString(),
      closesAt: closesAt.toISOString(),
      hardEndsAt: hardEndsAt.toISOString(),
      state,
      provider,
      role,
      displayName: role === "host" ? `${name} (${CALL_BRAND.name})` : name,
      backPath: isAdmin ? "/admin/live-events" : "/dashboard/events",
      language: "en",
      recorded: false,
      hostPresent: false,
    },
  };
}

async function resolve(kind: CallKind, id: string, user: AuthUser, opts: { support?: boolean; now?: Date }): Promise<Resolved> {
  refuseOperatorKeys(user);
  const now = opts.now ?? new Date();
  return kind === "session" ? resolveSession(id, user, now, !!opts.support) : resolveEvent(id, user, now);
}

/** What the call page shows before anyone joins. Never contains a token or the passcode. */
export async function callContext(kind: CallKind, id: string, user: AuthUser, opts: { support?: boolean; now?: Date } = {}): Promise<CallContext> {
  const { ctx, storedRecording } = await resolve(kind, id, user, opts);
  const list = (await attendanceFor(kind, [id])).get(id) ?? [];
  // A call that has started keeps what it started with; one that hasn't follows the admin setting now.
  const recorded = storedRecording ?? (ctx.state === "open" || ctx.state === "too_early" ? (await getRecordingSetting()).effective : false);
  return { ...ctx, recorded, hostPresent: list.some((a) => a.role === "host" && a.online) };
}

// ---------------------------------------------------------------------------
// The token
// ---------------------------------------------------------------------------

/** The session name a row uses: the one stored on it, else derived (and stored, so webhooks can match it). */
async function topicFor(kind: CallKind, id: string, stored: string | null): Promise<string> {
  if (stored) return stored;
  const creds = videoSdkCredentials();
  if (!creds) throw new AppError("In-platform calls aren't set up on this server yet.", 503, "VIDEO_NOT_CONFIGURED");
  const topic = deriveTopic(creds, kind === "session" ? "ms" : "ev", id);
  if (kind === "session") {
    await db.update(mentorSessions).set({ videoSessionName: topic }).where(and(eq(mentorSessions.id, id), isNull(mentorSessions.videoSessionName)));
  } else {
    await db.update(liveEvents).set({ videoSessionName: topic }).where(and(eq(liveEvents.id, id), isNull(liveEvents.videoSessionName)));
  }
  return topic;
}

/**
 * Whether this call records: fixed by its first token (the admin setting at
 * that moment), so switching the setting never changes a call in progress.
 */
async function recordingFor(kind: CallKind, id: string, stored: boolean | null): Promise<boolean> {
  if (stored !== null) return stored;
  const wanted = (await getRecordingSetting()).effective;
  const t = kind === "session" ? mentorSessions : liveEvents;
  const [row] = await db
    .update(t)
    .set({ videoRecording: wanted })
    .where(and(eq(t.id, id), isNull(t.videoRecording)))
    .returning({ v: t.videoRecording });
  if (row) return row.v === true;
  // Someone else's token fixed it a moment ago.
  const [now] = await db.select({ v: t.videoRecording }).from(t).where(eq(t.id, id));
  return now?.v === true;
}

/** Writes the session name onto a row booked for the Video SDK (best effort; topicFor does it on the first join otherwise). */
export function storedTopicFor(kind: CallKind, id: string): string | null {
  const creds = videoSdkCredentials();
  return creds ? deriveTopic(creds, kind === "session" ? "ms" : "ev", id) : null;
}

const STATE_ERRORS: Record<Exclude<CallState, "open">, (kind: CallKind) => AppError> = {
  too_early: (kind) => new AppError(`The call opens ${joinEarlyMinutes(kind)} minutes before the start.`, 403, "TOO_EARLY"),
  ended: () => new AppError("This call has finished.", 403, "CALL_ENDED"),
  cancelled: () => new AppError("This session was cancelled.", 409, "SESSION_CANCELLED"),
  elsewhere: () => new AppError(`This session doesn't take place in ${CALL_BRAND.name}. Use the link on your dashboard.`, 409, "NOT_IN_PLATFORM"),
  unavailable: () => new AppError("In-platform calls aren't set up on this server yet.", 503, "VIDEO_NOT_CONFIGURED"),
};

export interface RequestMeta {
  method: string;
  path: string;
  ip?: string | null;
}

/**
 * Issues one person's join token, if they belong in the call and the window
 * is open. Records the issue (attendance, audit log).
 */
export async function issueCallToken(
  kind: CallKind,
  id: string,
  user: AuthUser,
  meta: RequestMeta,
  opts: { support?: boolean; now?: Date } = {},
): Promise<CallToken> {
  const now = opts.now ?? new Date();
  const { ctx, storedTopic, storedRecording } = await resolve(kind, id, user, { ...opts, now });
  if (ctx.state !== "open") throw STATE_ERRORS[ctx.state](kind);
  const creds = videoSdkCredentials();
  if (!creds) throw STATE_ERRORS.unavailable(kind);

  const topic = await topicFor(kind, id, storedTopic);
  const recorded = await recordingFor(kind, id, storedRecording);
  const claims = videoSdkClaims({
    appKey: creds.key,
    topic,
    roleType: ctx.role === "host" ? 1 : 0,
    // Expires at the hard end, never later (jwt.ts backdates iat when Zoom's 30-minute minimum would overrun it).
    until: new Date(ctx.hardEndsAt),
    userKey: user.userId,
    sessionKey: id,
    now,
  });
  const token = signVideoSdkJwt(claims, creds.secret);
  await upsertAttendance(kind, id, user.userId, { role: ctx.role, displayName: ctx.displayName, token: true });
  recordAuditEvent({
    actorUserId: user.userId,
    actorKind: "session",
    method: meta.method,
    path: meta.path,
    statusCode: 200,
    event: ctx.role === "support" ? "video.support_join" : "video.join_token",
    targetIds: kind === "session" ? { mentorSessionId: id } : { liveEventId: id },
    ip: meta.ip ?? null,
    details: { role: ctx.role, accountRole: user.role, recorded, expiresAt: new Date(claims.exp * 1000).toISOString() },
  });
  return {
    recorded,
    token,
    topic,
    passcode: derivePasscode(creds, kind === "session" ? "ms" : "ev", id),
    userName: ctx.displayName.slice(0, 200),
    role: ctx.role,
    expiresAt: new Date(claims.exp * 1000).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------

const targetCol = (kind: CallKind) => (kind === "session" ? sql.raw("mentor_session_id") : sql.raw("live_event_id"));

async function upsertAttendance(kind: CallKind, id: string, userId: string, v: { role: CallRole; displayName: string; token: boolean }) {
  const col = targetCol(kind);
  await db.execute(sql`
    INSERT INTO video_attendance (${col}, user_id, role, display_name, first_token_at, last_token_at, token_count)
    VALUES (${id}, ${userId}, ${v.role}, ${v.displayName}, now(), now(), 1)
    ON CONFLICT (${col}, user_id) WHERE ${col} IS NOT NULL DO UPDATE SET
      role = excluded.role,
      display_name = excluded.display_name,
      last_token_at = now(),
      token_count = video_attendance.token_count + 1,
      updated_at = now()
  `);
}

export type BeaconType = "joined" | "heartbeat" | "left";

/** At most this many seconds are counted for one heartbeat (the page beats every 30 s). */
export const MAX_BEAT_SECONDS = 90;

/**
 * The call page says the person joined, is still there, or left. Only for
 * someone who was issued a token for this call (so only people who belong in
 * it, during its window).
 */
export async function recordBeacon(kind: CallKind, id: string, user: AuthUser, type: BeaconType): Promise<{ recorded: boolean }> {
  // Only people who belong in the call (403 / 404 otherwise); the window isn't checked, so a late "left" still counts.
  await resolve(kind, id, user, { support: true });
  const col = targetCol(kind);
  const add = sql`CASE WHEN online AND last_seen_at IS NOT NULL
      THEN LEAST(${MAX_BEAT_SECONDS}, GREATEST(0, EXTRACT(EPOCH FROM (now() - last_seen_at))))::int ELSE 0 END`;
  const set =
    type === "joined"
      ? sql`first_joined_at = coalesce(first_joined_at, now()), last_joined_at = now(), last_seen_at = now(), join_count = join_count + 1, online = true`
      : type === "heartbeat"
        ? sql`seconds = seconds + ${add}, last_seen_at = now(), online = true`
        : sql`seconds = seconds + ${add}, last_seen_at = now(), last_left_at = now(), online = false`;
  const res = await db.execute(sql`
    UPDATE video_attendance SET ${set}, updated_at = now()
    WHERE ${col} = ${id} AND user_id = ${user.userId} AND last_token_at IS NOT NULL
    RETURNING id
  `);
  if (!res.rows.length) throw new AppError("Join the call first.", 409, "NOT_JOINED");
  return { recorded: true };
}

export interface AttendanceItem {
  userId: string | null;
  name: string;
  role: CallRole;
  /** Earliest join seen (page beacon or Video SDK webhook). */
  joinedAt: string | null;
  /** Latest leave seen. */
  leftAt: string | null;
  lastSeenAt: string | null;
  minutes: number;
  joins: number;
  online: boolean;
  tokenAt: string | null;
}

const ONLINE_GRACE_MS = 2 * 60_000;

const minDate = (...d: (Date | null)[]) => d.filter((x): x is Date => !!x).sort((a, b) => +a - +b)[0] ?? null;
const maxDate = (...d: (Date | null)[]) => d.filter((x): x is Date => !!x).sort((a, b) => +b - +a)[0] ?? null;

export function toAttendanceItem(a: VideoAttendance, now = new Date()): AttendanceItem {
  const joinedAt = minDate(a.firstJoinedAt, a.sdkFirstJoinedAt);
  const online = (a.online && !!a.lastSeenAt && now.getTime() - a.lastSeenAt.getTime() < ONLINE_GRACE_MS) || !!a.sdkOpenJoinAt;
  return {
    userId: a.userId,
    name: a.displayName,
    role: a.role as CallRole,
    joinedAt: joinedAt?.toISOString() ?? null,
    leftAt: maxDate(a.lastLeftAt, a.sdkLastLeftAt)?.toISOString() ?? null,
    lastSeenAt: a.lastSeenAt?.toISOString() ?? null,
    minutes: Math.round(Math.max(a.seconds, a.sdkSeconds) / 60),
    joins: a.joinCount,
    online,
    tokenAt: a.lastTokenAt?.toISOString() ?? null,
  };
}

export async function attendanceFor(kind: CallKind, ids: string[]): Promise<Map<string, AttendanceItem[]>> {
  const out = new Map<string, AttendanceItem[]>();
  if (!ids.length) return out;
  const rows = await db
    .select()
    .from(videoAttendance)
    .where(kind === "session" ? inArray(videoAttendance.mentorSessionId, ids) : inArray(videoAttendance.liveEventId, ids))
    .orderBy(videoAttendance.createdAt);
  const now = new Date();
  for (const r of rows) {
    const key = (kind === "session" ? r.mentorSessionId : r.liveEventId)!;
    const list = out.get(key) ?? [];
    list.push(toAttendanceItem(r, now));
    out.set(key, list);
  }
  return out;
}

/** scheduled → open (window) → live (someone in the call) → ended; or cancelled / not in platform. */
export type CallStatus = "scheduled" | "open" | "live" | "ended" | "cancelled" | "not_in_platform";

export function callStatus(input: {
  /** Which window applies: a mentor session's (10 minutes early) or an event's (15). */
  kind: CallKind;
  provider: VideoProvider | null;
  cancelled: boolean;
  startsAt: Date;
  endsAt: Date;
  videoStartedAt: Date | null;
  videoEndedAt: Date | null;
  attendance: AttendanceItem[];
  now?: Date;
}): CallStatus {
  if (input.cancelled) return "cancelled";
  if (input.provider !== "videosdk") return "not_in_platform";
  const now = input.now ?? new Date();
  if (input.attendance.some((a) => a.online) || (input.videoStartedAt && !input.videoEndedAt)) return "live";
  const w = windowState(input.kind, input.startsAt, input.endsAt, now);
  if (w === "too_early") return "scheduled";
  if (w === "ended" || input.videoEndedAt) return "ended";
  return "open";
}

/** For the event bookings panel: each booking's in-platform attendance. */
export async function eventAttendanceByUser(eventId: string): Promise<Map<string, AttendanceItem>> {
  const list = (await attendanceFor("event", [eventId])).get(eventId) ?? [];
  return new Map(list.filter((a) => a.userId).map((a) => [a.userId!, a]));
}

/** Rows for a session or event's webhooks. Exported for videoWebhook.service.ts. */
export async function findCallByTopic(topic: string, sessionKey: string | null): Promise<{ kind: CallKind; id: string } | null> {
  const name = topic.trim().toLowerCase();
  if (!name) return null;
  const [s] = await db.select({ id: mentorSessions.id }).from(mentorSessions).where(eq(mentorSessions.videoSessionName, name)).limit(1);
  if (s) return { kind: "session", id: s.id };
  const [e] = await db.select({ id: liveEvents.id }).from(liveEvents).where(eq(liveEvents.videoSessionName, name)).limit(1);
  if (e) return { kind: "event", id: e.id };
  // A name not stored yet (it is written on the first token): accept the
  // session key only when it derives to this very name.
  const creds = videoSdkCredentials();
  if (!creds || !sessionKey || !/^[0-9a-f-]{36}$/i.test(sessionKey)) return null;
  if (deriveTopic(creds, "ms", sessionKey) === name) {
    const [row] = await db.select({ id: mentorSessions.id }).from(mentorSessions).where(eq(mentorSessions.id, sessionKey)).limit(1);
    if (row) return { kind: "session", id: row.id };
  }
  if (deriveTopic(creds, "ev", sessionKey) === name) {
    const [row] = await db.select({ id: liveEvents.id }).from(liveEvents).where(eq(liveEvents.id, sessionKey)).limit(1);
    if (row) return { kind: "event", id: row.id };
  }
  return null;
}
