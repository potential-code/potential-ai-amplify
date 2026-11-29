import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "../db";
import { liveEvents, mentorSessions, videoWebhookEvents } from "../db/schema";
import { logger } from "../config/logger";
import { findCallByTopic, type CallKind } from "./videoSession.service";

/**
 * The Zoom Video SDK's own webhooks (Platform Studio → Event subscriptions,
 * with a secret token of its own, ZOOM_VIDEO_SDK_WEBHOOK_SECRET_TOKEN; the
 * Meetings app's ZOOM_WEBHOOK_SECRET_TOKEN is a different app and is never
 * used here). Event reference: https://developers.zoom.us/docs/api/video-sdk/events/
 *
 *  session.started / session.ended   → video_started_at / video_ended_at
 *  session.user_joined / user_left   → video_attendance.sdk_* for that person
 *
 * Calls are matched by session name (payload.object.session_name, our JWT
 * tpc), people by user_key (our user id, also in the JWT). Each delivery is
 * applied once: its key (event, time, session, participant) goes into
 * video_webhook_events first, so a retry from Zoom changes nothing. The
 * call page's beacons stay the fallback when webhooks don't arrive.
 */

export interface VideoWebhookBody {
  event?: string;
  event_ts?: number;
  payload?: {
    plainToken?: string;
    account_id?: string;
    object?: {
      id?: string;
      session_id?: string;
      session_name?: string;
      session_key?: string;
      start_time?: string;
      end_time?: string;
      user?: {
        id?: string;
        name?: string;
        user_key?: string;
        participant_uuid?: string;
        join_time?: string;
        leave_time?: string;
      };
    };
  };
}

export const HANDLED_EVENTS = new Set(["session.started", "session.ended", "session.user_joined", "session.user_left"]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function time(v: string | undefined, fallback: Date): Date {
  const d = v ? new Date(v) : null;
  return d && Number.isFinite(d.getTime()) ? d : fallback;
}

export function deliveryKey(body: VideoWebhookBody): string {
  const o = body.payload?.object;
  const parts = [body.event, body.event_ts, o?.session_id ?? o?.id, o?.user?.participant_uuid ?? o?.user?.id ?? "", o?.user?.join_time ?? "", o?.user?.leave_time ?? ""];
  return createHash("sha256").update(parts.map((p) => String(p ?? "")).join("|")).digest("hex");
}

export type WebhookOutcome = "applied" | "duplicate" | "unknown_session" | "ignored";

/** Applies one verified delivery. Never throws for a call or person it doesn't know. */
export async function applyVideoWebhook(body: VideoWebhookBody, now = new Date()): Promise<WebhookOutcome> {
  const event = body.event ?? "";
  if (!HANDLED_EVENTS.has(event)) return "ignored";
  const o = body.payload?.object;
  const call = o?.session_name ? await findCallByTopic(o.session_name, o.session_key ?? null) : null;
  if (!call) return "unknown_session";

  const inserted = await db
    .insert(videoWebhookEvents)
    .values({ key: deliveryKey(body), event })
    .onConflictDoNothing()
    .returning({ key: videoWebhookEvents.key });
  if (!inserted.length) return "duplicate";

  if (event === "session.started") await sessionStarted(call, time(o?.start_time, now));
  else if (event === "session.ended") await sessionEnded(call, time(o?.end_time, now));
  else {
    const userId = o?.user?.user_key && UUID.test(o.user.user_key) ? o.user.user_key : null;
    if (!userId) return "applied";
    if (event === "session.user_joined") await userJoined(call, userId, time(o?.user?.join_time, now));
    else await userLeft(call, userId, time(o?.user?.leave_time, now));
  }
  return "applied";
}

const table = (kind: CallKind) => (kind === "session" ? mentorSessions : liveEvents);
const col = (kind: CallKind) => sql.raw(kind === "session" ? "mentor_session_id" : "live_event_id");

async function sessionStarted(call: { kind: CallKind; id: string }, at: Date) {
  const t = table(call.kind);
  // A later start (the call restarted after everyone left) clears the earlier end.
  await db
    .update(t)
    .set({
      videoStartedAt: sql`CASE WHEN ${t.videoStartedAt} IS NULL OR ${t.videoEndedAt} IS NOT NULL AND ${t.videoEndedAt} <= ${at} THEN ${at} ELSE ${t.videoStartedAt} END`,
      videoEndedAt: sql`CASE WHEN ${t.videoEndedAt} IS NOT NULL AND ${t.videoEndedAt} <= ${at} THEN NULL ELSE ${t.videoEndedAt} END`,
    })
    .where(eq(t.id, call.id));
}

async function sessionEnded(call: { kind: CallKind; id: string }, at: Date) {
  const t = table(call.kind);
  await db
    .update(t)
    .set({ videoEndedAt: sql`GREATEST(coalesce(${t.videoEndedAt}, ${at}), ${at})` })
    .where(eq(t.id, call.id));
  // Everyone still in is out now: close their open joins at the end time.
  await db.execute(sql`
    UPDATE video_attendance SET
      sdk_seconds = sdk_seconds + GREATEST(0, EXTRACT(EPOCH FROM (${at}::timestamptz - sdk_open_join_at)))::int,
      sdk_last_left_at = GREATEST(coalesce(sdk_last_left_at, ${at}), ${at}),
      sdk_open_join_at = NULL,
      online = false,
      updated_at = now()
    WHERE ${col(call.kind)} = ${call.id} AND sdk_open_join_at IS NOT NULL
  `);
  // Keep the dedupe table small.
  await db.execute(sql`DELETE FROM video_webhook_events WHERE received_at < now() - interval '7 days'`).catch((err) => {
    logger.error({ err }, "[video] could not prune webhook keys");
  });
}

async function userJoined(call: { kind: CallKind; id: string }, userId: string, at: Date) {
  await db.execute(sql`
    UPDATE video_attendance SET
      sdk_first_joined_at = LEAST(coalesce(sdk_first_joined_at, ${at}), ${at}),
      sdk_open_join_at = ${at},
      updated_at = now()
    WHERE ${col(call.kind)} = ${call.id} AND user_id = ${userId}
  `);
}

async function userLeft(call: { kind: CallKind; id: string }, userId: string, at: Date) {
  await db.execute(sql`
    UPDATE video_attendance SET
      sdk_seconds = sdk_seconds + CASE WHEN sdk_open_join_at IS NULL THEN 0
        ELSE GREATEST(0, EXTRACT(EPOCH FROM (${at}::timestamptz - sdk_open_join_at)))::int END,
      sdk_last_left_at = GREATEST(coalesce(sdk_last_left_at, ${at}), ${at}),
      sdk_open_join_at = NULL,
      updated_at = now()
    WHERE ${col(call.kind)} = ${call.id} AND user_id = ${userId}
  `);
}
