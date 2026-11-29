/**
 * Which link one side of a mentor session should use. Kept to plain data
 * (its only import, video/config, imports nothing from services) so any
 * service can use it.
 *
 *  - videosdk sessions: the session's call page on AI Amplify, the same URL for
 *    both people (who may join is checked when they join);
 *  - otherwise the mentor's own meeting link (copied onto the session when
 *    it was booked).
 */
import { sessionCallUrl, sessionProviderOf } from "./video/config";

/** What a person sees: the call page in AI Amplify, the mentor's own link, or none yet. */
export interface SessionLink {
  url: string | null;
  kind: "platform" | "fallback" | "none";
}

export interface SessionLinkFields {
  id: string;
  /** videosdk | link; null on sessions booked before 0043. */
  videoProvider: string | null;
  meetingLink: string | null;
}

export function sessionLinkFor(row: SessionLinkFields, fallback: string | null = null): SessionLink {
  if (sessionProviderOf(row) === "videosdk") return { url: sessionCallUrl(row.id), kind: "platform" };
  const url = row.meetingLink ?? fallback;
  return url ? { url, kind: "fallback" } : { url: null, kind: "none" };
}
