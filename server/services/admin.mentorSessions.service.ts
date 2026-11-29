import { desc, eq, gt } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db";
import { mentorAvailabilitySlots, mentorSessions, users } from "../db/schema";
import { sessionLinkFor, type SessionLink } from "./sessionLinks";
import { sessionProviderOf, supportJoinEnabled, videoProvider, videoSdkConfigured, type VideoProvider } from "./video/config";
import { attendanceFor, callStatus, type AttendanceItem, type CallStatus } from "./videoSession.service";

/**
 * Admin → Mentor sessions: every upcoming session and the last 30 days, with
 * how each is held (in AI Amplify on the Video SDK, or the mentor's own link), the
 * call's state and who joined when (page beacons and Video SDK webhooks).
 * Join links are never part of this view: they belong to the mentor and the
 * learner. Ported from Tatawwar without its Zoom Meetings host pool (AI Amplify
 * never had Zoom meetings for sessions).
 */

const mentorUser = alias(users, "mentor_user");
const smeUser = alias(users, "sme_user");

export interface AdminMentorSession {
  id: string;
  status: string;
  cancelledBy: string | null;
  startsAt: string;
  endsAt: string;
  bookedAt: string;
  mentor: { id: string; name: string };
  learner: { id: string; name: string };
  /** How the session is held: videosdk (in AI Amplify) or link (the mentor's own link). */
  provider: VideoProvider;
  /** What both people use right now (never the link itself). */
  linkKind: SessionLink["kind"];
  /** In-platform calls: the call's state and who joined when. */
  video: { status: CallStatus; startedAt: string | null; endedAt: string | null; attendance: AttendanceItem[] };
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** Upcoming sessions and those of the last 30 days, newest first, plus how calls are set up. */
export async function listAdminMentorSessions(): Promise<{
  sessions: AdminMentorSession[];
  videoSdk: { configured: boolean; provider: VideoProvider; supportJoin: boolean };
}> {
  const since = new Date(Date.now() - 30 * 86_400_000);
  const list = await db
    .select({
      s: mentorSessions,
      startsAt: mentorAvailabilitySlots.startsAt,
      endsAt: mentorAvailabilitySlots.endsAt,
      mentorName: mentorUser.fullName,
      mentorLink: mentorUser.meetingLink,
      smeName: smeUser.fullName,
    })
    .from(mentorSessions)
    .innerJoin(mentorAvailabilitySlots, eq(mentorAvailabilitySlots.id, mentorSessions.slotId))
    .innerJoin(mentorUser, eq(mentorUser.id, mentorSessions.mentorUserId))
    .innerJoin(smeUser, eq(smeUser.id, mentorSessions.smeUserId))
    .where(gt(mentorAvailabilitySlots.endsAt, since))
    .orderBy(desc(mentorAvailabilitySlots.startsAt))
    .limit(300);
  const video = await attendanceFor("session", list.map((r) => r.s.id));
  return {
    sessions: list.map(({ s, startsAt, endsAt, mentorName, mentorLink, smeName }) => {
      const provider = sessionProviderOf(s);
      const calls = video.get(s.id) ?? [];
      return {
        id: s.id,
        status: s.status,
        cancelledBy: s.cancelledBy,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        bookedAt: s.bookedAt.toISOString(),
        mentor: { id: s.mentorUserId, name: mentorName },
        learner: { id: s.smeUserId, name: smeName },
        provider,
        linkKind: sessionLinkFor(s, mentorLink).kind,
        video: {
          status: callStatus({ kind: "session", provider, cancelled: s.status === "cancelled", startsAt, endsAt, videoStartedAt: s.videoStartedAt, videoEndedAt: s.videoEndedAt, attendance: calls }),
          startedAt: iso(s.videoStartedAt),
          endedAt: iso(s.videoEndedAt),
          attendance: calls,
        },
      };
    }),
    videoSdk: { configured: videoSdkConfigured(), provider: videoProvider(), supportJoin: supportJoinEnabled() },
  };
}
