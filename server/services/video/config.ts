/**
 * Which video product a AI Amplify call uses, and the Zoom Video SDK credentials
 * (Mamoon, 29 Nov 2026: every Potential platform holds its calls in the site
 * with the Video SDK, so nobody leaves it or needs the Zoom app). Ported from
 * Tatawwar (services/video/config.ts there); the brand words are CALL_BRAND.
 *
 * VIDEO_PROVIDER = videosdk | meetings | link
 *  - videosdk: the call happens on AI Amplify (/session/<id>, /live/<id>).
 *    Needs ZOOM_VIDEO_SDK_KEY and ZOOM_VIDEO_SDK_SECRET (server only).
 *  - meetings: live events on Zoom are Zoom meetings (eventZoom.service.ts),
 *    as before. AI Amplify has no Zoom meetings for mentor sessions, so a session
 *    booked under "meetings" uses the mentor's own link.
 *  - link: the mentor's own meeting link, no Zoom at all.
 * Unset: videosdk when the SDK keys are present, else link. VIDEO_PROVIDER=
 * videosdk without the keys falls back to link (and says so in the log).
 *
 * The provider is fixed on each session and event when it is booked or made,
 * so changing the switch never moves people who already have a link.
 */

import { logger } from "../../config/logger";

export type VideoProvider = "videosdk" | "meetings" | "link";

const PROVIDERS = new Set<VideoProvider>(["videosdk", "meetings", "link"]);

export interface VideoSdkCredentials {
  key: string;
  secret: string;
}

/** The SDK key and secret, or null. Never sent to a browser: only the signed JWT is. */
export function videoSdkCredentials(): VideoSdkCredentials | null {
  const key = (process.env["ZOOM_VIDEO_SDK_KEY"] ?? "").trim();
  const secret = (process.env["ZOOM_VIDEO_SDK_SECRET"] ?? "").trim();
  return key && secret ? { key, secret } : null;
}

export const videoSdkConfigured = (): boolean => videoSdkCredentials() !== null;

let warned = false;

/** The switch, read on every call (tests and a restart with new env both work). */
export function videoProvider(): VideoProvider {
  const raw = (process.env["VIDEO_PROVIDER"] ?? "").trim().toLowerCase();
  const wanted = PROVIDERS.has(raw as VideoProvider) ? (raw as VideoProvider) : null;
  if (wanted === "videosdk" || wanted === null) {
    if (videoSdkConfigured()) return "videosdk";
    if (wanted === "videosdk" && !warned) {
      warned = true;
      logger.warn("[video] VIDEO_PROVIDER=videosdk but ZOOM_VIDEO_SDK_KEY / ZOOM_VIDEO_SDK_SECRET are not set: using the mentor's own link.");
    }
    return "link";
  }
  return wanted;
}

/** A new live event on Zoom: in AI Amplify unless the switch says Meetings (or link, which isn't Zoom). */
export function defaultEventProvider(): "videosdk" | "meetings" {
  return videoProvider() === "videosdk" ? "videosdk" : "meetings";
}

/**
 * How a new mentor session is held: in AI Amplify (Video SDK) or on the mentor's
 * own link. There are no Zoom meetings for sessions here, so "meetings"
 * books on the link.
 */
export function sessionBookingProvider(): "videosdk" | "link" {
  return videoProvider() === "videosdk" ? "videosdk" : "link";
}

/** A session booked before the Video SDK migration (0043) has no provider: the mentor's link. */
export function sessionProviderOf(row: { videoProvider: string | null }): "videosdk" | "link" {
  return row.videoProvider === "videosdk" ? "videosdk" : "link";
}

/** A Zoom-format event made before 0043 is a Zoom meeting. Other formats have no video provider. */
export function eventProviderOf(e: { format: string; videoProvider: string | null }): "videosdk" | "meetings" | null {
  if (e.format !== "zoom") return null;
  return e.videoProvider === "videosdk" ? "videosdk" : "meetings";
}

/**
 * "Join as support" on mentor sessions (Admin → Mentor sessions): off unless
 * VIDEO_SUPPORT_JOIN=true. A mentor session is one-to-one, often with a
 * minor, so a third person joins only when this is switched on, visibly
 * (named "AI Amplify support"), and every join is audited.
 */
export const supportJoinEnabled = (): boolean => (process.env["VIDEO_SUPPORT_JOIN"] ?? "").trim().toLowerCase() === "true";

/**
 * What recording needs on the server, besides the admin's switch (Admin →
 * Mentor sessions → "Record video sessions", stored in platform_settings,
 * services/platformSettings.service.ts): the Video SDK keys, the Video SDK
 * API key and secret (Zoom's REST API for the recordings) and the Video SDK
 * webhook secret (to hear that a recording is ready). Names only, never values.
 */
export function recordingCredentialsMissing(): string[] {
  const need = ["ZOOM_VIDEO_SDK_KEY", "ZOOM_VIDEO_SDK_SECRET", "ZOOM_VIDEO_SDK_API_KEY", "ZOOM_VIDEO_SDK_API_SECRET", "ZOOM_VIDEO_SDK_WEBHOOK_SECRET_TOKEN"];
  return need.filter((k) => !(process.env[k] ?? "").trim());
}

/**
 * Brand words the server puts into display names and errors (the client's are
 * in client/lib/video/brand.ts), and the platform's own label for the session
 * names it derives (services/video/jwt.ts), so two platforms on one Video SDK
 * account can never share a session name.
 */
export const CALL_BRAND = { name: "AI Amplify", support: "AI Amplify support", topicPrefix: "am", deriveLabel: "amplify:video:v1" } as const;

/** The public site, for links in emails and calendar invites. */
export const siteUrl = (): string => (process.env["FRONTEND_URL"] || "http://localhost:3000").replace(/\/+$/, "");

/** The call page of a mentor session (the same link for the mentor and the learner; access is checked on join). */
export const sessionCallPath = (id: string) => `/session/${id}`;
export const eventCallPath = (id: string) => `/live/${id}`;
export const sessionCallUrl = (id: string) => `${siteUrl()}${sessionCallPath(id)}`;
export const eventCallUrl = (id: string) => `${siteUrl()}${eventCallPath(id)}`;

/**
 * Who may join, and when (Mamoon, 29 Nov 2026). Mentor sessions are 30
 * minutes: the room opens 10 minutes before the start, and the call ends for
 * everyone 5 minutes after the scheduled end (the hard end). Live events keep
 * the length the admin set and their 15-minute early opening, and end hard 5
 * minutes after their end too. No token is issued after the hard end, and none
 * is valid past it.
 */
export const SESSION_JOIN_EARLY_MINUTES = 10;
export const EVENT_JOIN_EARLY_MINUTES = 15;
export const CALL_HARD_END_MINUTES = 5;

export const joinEarlyMinutes = (kind: "session" | "event"): number =>
  kind === "session" ? SESSION_JOIN_EARLY_MINUTES : EVENT_JOIN_EARLY_MINUTES;
