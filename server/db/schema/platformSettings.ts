import { pgTable, text, timestamp, uuid, jsonb } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'

/**
 * Settings an admin changes inside the platform, no redeploy needed: one row
 * per key (services/platformSettings.service.ts). Every change is written to
 * the admin audit log. First key: video.recording (Mamoon, 29 Nov 2026: off
 * until an admin switches it on).
 */
export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<unknown>().notNull(),
  /** The admin who last changed it; no foreign key, so the history outlives the account. */
  updatedBy: uuid('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`now()`),
})

export type PlatformSetting = typeof platformSettings.$inferSelect
