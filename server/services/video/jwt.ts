import { createHmac } from "node:crypto";
import { CALL_BRAND, type VideoSdkCredentials } from "./config";

/**
 * The Video SDK JWT, exactly as Zoom documents it
 * (https://developers.zoom.us/docs/video-sdk/auth/): HS256, header
 * { alg: "HS256", typ: "JWT" }, signed with the SDK secret, payload
 *   app_key    the SDK key
 *   tpc        the session name (the same string the browser joins with)
 *   role_type  1 = host, 0 = participant (a number)
 *   version    1
 *   iat, exp   exp at least 1800 s and at most 48 h after iat
 *   user_key   optional, max 36: our user id, so webhooks name the person
 *   session_key optional, max 36: our session or event id
 * Session names: up to 150 characters (the join docs; the auth page says
 * 200), case-insensitive. Ours are 34 lowercase letters and digits.
 * Passcodes: up to 10 printable ASCII characters.
 */

export const MIN_LIFETIME_S = 1800;
export const MAX_LIFETIME_S = 48 * 3600;
/** iat is set a little in the past, as Zoom's own sample does, for clock skew. */
export const IAT_SKEW_S = 30;

export interface VideoSdkClaims {
  app_key: string;
  tpc: string;
  role_type: 0 | 1;
  version: 1;
  iat: number;
  exp: number;
  user_key?: string;
  session_key?: string;
}

/**
 * The claims for one join, expiring at `until` (the call's hard end) and
 * never later, inside Zoom's allowed lifetime.
 *
 * Zoom wants exp at least 30 minutes after iat, but a mentor session's hard
 * end can be less than 30 minutes away when someone joins (or rejoins). Then
 * iat is set earlier, to exactly 30 minutes before exp, rather than letting
 * exp run past the hard end. Otherwise iat is now minus the clock-skew margin.
 * A window longer than 48 hours (a very long event) is cut at 48 hours.
 */
export function videoSdkClaims(input: {
  appKey: string;
  topic: string;
  roleType: 0 | 1;
  until: Date;
  userKey?: string;
  sessionKey?: string;
  now?: Date;
}): VideoSdkClaims {
  const now = Math.floor((input.now ?? new Date()).getTime() / 1000);
  const exp = Math.min(Math.floor(input.until.getTime() / 1000), now - IAT_SKEW_S + MAX_LIFETIME_S);
  const iat = Math.min(now - IAT_SKEW_S, exp - MIN_LIFETIME_S);
  const claims: VideoSdkClaims = { app_key: input.appKey, tpc: input.topic, role_type: input.roleType, version: 1, iat, exp };
  if (input.userKey) claims.user_key = input.userKey.slice(0, 36);
  if (input.sessionKey) claims.session_key = input.sessionKey.slice(0, 36);
  return claims;
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

/**
 * HS256 by hand rather than jsonwebtoken: this token is Zoom's format, not one
 * of the platform's own service tokens (which all carry the shared iss/aud,
 * tests/service-token-claims.test.ts), and it must contain exactly Zoom's fields.
 */
export function signVideoSdkJwt(claims: VideoSdkClaims, secret: string): string {
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(claims));
  const sig = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}

const derive = (creds: VideoSdkCredentials, label: string) => createHmac("sha256", creds.secret).update(`${CALL_BRAND.deriveLabel}:${label}`).digest();

/**
 * The session name for a mentor session or an event: derived from its id
 * with the SDK secret, so it is the same every time and can't be guessed
 * from the id. The platform's prefix (CALL_BRAND.topicPrefix) + 32 hex characters.
 */
export function deriveTopic(creds: VideoSdkCredentials, kind: "ms" | "ev", id: string): string {
  return `${CALL_BRAND.topicPrefix}${derive(creds, `topic:${kind}:${id}`).toString("hex").slice(0, 32)}`;
}

const PASS_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

/** The session passcode: 10 letters and digits, derived like the name. Only sent to people allowed in. */
export function derivePasscode(creds: VideoSdkCredentials, kind: "ms" | "ev", id: string): string {
  const bytes = derive(creds, `passcode:${kind}:${id}`);
  let out = "";
  for (let i = 0; i < 10; i++) out += PASS_ALPHABET[bytes[i]! % PASS_ALPHABET.length];
  return out;
}
