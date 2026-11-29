import { eq } from "drizzle-orm";
import { db } from "../db";
import { platformSettings } from "../db/schema";
import { AppError } from "../utils/app-error";
import { recordAuditEvent } from "../middleware/audit-log";
import { recordingCredentialsMissing } from "./video/config";

/**
 * Settings admins change inside the platform (platform_settings), so no
 * redeploy is needed. Only admin routes call the setters, and every change is
 * written to the admin audit log with who, when, and the value before and
 * after.
 */

export const VIDEO_RECORDING_KEY = "video.recording";

async function read<T>(key: string, fallback: T): Promise<{ value: T; updatedBy: string | null; updatedAt: Date | null }> {
  const [row] = await db.select().from(platformSettings).where(eq(platformSettings.key, key)).limit(1);
  return row ? { value: row.value as T, updatedBy: row.updatedBy, updatedAt: row.updatedAt } : { value: fallback, updatedBy: null, updatedAt: null };
}

export interface RecordingSetting {
  /** What the admin chose (default off). */
  enabled: boolean;
  /** Whether the server can record at all (Video SDK keys, its API key and secret, its webhook secret). */
  available: boolean;
  /** Why it is unavailable, in one line; null when available. */
  unavailableReason: string | null;
  /** On and available: new calls record. */
  effective: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

/** "Record video sessions": off unless an admin switched it on, and only when the server can record. */
export async function getRecordingSetting(): Promise<RecordingSetting> {
  const { value, updatedBy, updatedAt } = await read<{ enabled?: boolean }>(VIDEO_RECORDING_KEY, { enabled: false });
  const enabled = value?.enabled === true;
  const missing = recordingCredentialsMissing();
  const unavailableReason = missing.length ? `Recording isn't set up on this server: ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} missing.` : null;
  return { enabled, available: !unavailableReason, unavailableReason, effective: enabled && !unavailableReason, updatedAt: updatedAt?.toISOString() ?? null, updatedBy };
}

export async function setRecordingSetting(
  enabled: boolean,
  actor: { userId: string; via?: string; keyLabel?: string },
  meta: { method: string; path: string; ip?: string | null },
): Promise<RecordingSetting> {
  const before = await getRecordingSetting();
  // Switching on needs a server that can record; switching off is always allowed.
  if (enabled && !before.available) throw new AppError(before.unavailableReason ?? "Recording isn't available.", 422, "RECORDING_UNAVAILABLE");
  await db
    .insert(platformSettings)
    .values({ key: VIDEO_RECORDING_KEY, value: { enabled }, updatedBy: actor.userId, updatedAt: new Date() })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value: { enabled }, updatedBy: actor.userId, updatedAt: new Date() } });
  recordAuditEvent({
    actorUserId: actor.userId,
    actorKind: actor.via === "operator_key" ? "operator_key" : "session",
    keyLabel: actor.keyLabel ?? null,
    method: meta.method,
    path: meta.path,
    statusCode: 200,
    event: "settings.video_recording",
    ip: meta.ip ?? null,
    details: { before: before.enabled, after: enabled },
  });
  return getRecordingSetting();
}
