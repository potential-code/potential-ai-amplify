CREATE TABLE "video_attendance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mentor_session_id" uuid,
	"live_event_id" uuid,
	"user_id" uuid,
	"role" text NOT NULL,
	"display_name" text NOT NULL,
	"first_token_at" timestamp with time zone,
	"last_token_at" timestamp with time zone,
	"token_count" integer DEFAULT 0 NOT NULL,
	"first_joined_at" timestamp with time zone,
	"last_joined_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"last_left_at" timestamp with time zone,
	"join_count" integer DEFAULT 0 NOT NULL,
	"seconds" integer DEFAULT 0 NOT NULL,
	"online" boolean DEFAULT false NOT NULL,
	"sdk_first_joined_at" timestamp with time zone,
	"sdk_last_left_at" timestamp with time zone,
	"sdk_seconds" integer DEFAULT 0 NOT NULL,
	"sdk_open_join_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "video_attendance_one_target_check" CHECK (("video_attendance"."mentor_session_id" is null) <> ("video_attendance"."live_event_id" is null)),
	CONSTRAINT "video_attendance_role_check" CHECK ("video_attendance"."role" in ('host', 'participant', 'support'))
);
--> statement-breakpoint
CREATE TABLE "video_webhook_events" (
	"key" text PRIMARY KEY NOT NULL,
	"event" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mentor_sessions" ADD COLUMN "video_provider" text;--> statement-breakpoint
ALTER TABLE "mentor_sessions" ADD COLUMN "video_session_name" text;--> statement-breakpoint
ALTER TABLE "mentor_sessions" ADD COLUMN "video_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mentor_sessions" ADD COLUMN "video_ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mentor_sessions" ADD COLUMN "video_recording" boolean;--> statement-breakpoint
ALTER TABLE "live_events" ADD COLUMN "video_provider" text;--> statement-breakpoint
ALTER TABLE "live_events" ADD COLUMN "video_session_name" text;--> statement-breakpoint
ALTER TABLE "live_events" ADD COLUMN "video_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "live_events" ADD COLUMN "video_ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "live_events" ADD COLUMN "video_recording" boolean;--> statement-breakpoint
ALTER TABLE "video_attendance" ADD CONSTRAINT "video_attendance_mentor_session_id_mentor_sessions_id_fk" FOREIGN KEY ("mentor_session_id") REFERENCES "public"."mentor_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_attendance" ADD CONSTRAINT "video_attendance_live_event_id_live_events_id_fk" FOREIGN KEY ("live_event_id") REFERENCES "public"."live_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_attendance" ADD CONSTRAINT "video_attendance_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "video_attendance_session_user_idx" ON "video_attendance" USING btree ("mentor_session_id","user_id") WHERE "video_attendance"."mentor_session_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "video_attendance_event_user_idx" ON "video_attendance" USING btree ("live_event_id","user_id") WHERE "video_attendance"."live_event_id" is not null;--> statement-breakpoint
CREATE INDEX "video_attendance_event_idx" ON "video_attendance" USING btree ("live_event_id");--> statement-breakpoint
CREATE INDEX "video_webhook_events_received_idx" ON "video_webhook_events" USING btree ("received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "mentor_sessions_video_session_name_idx" ON "mentor_sessions" USING btree ("video_session_name") WHERE "mentor_sessions"."video_session_name" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "live_events_video_session_name_idx" ON "live_events" USING btree ("video_session_name") WHERE "live_events"."video_session_name" is not null;