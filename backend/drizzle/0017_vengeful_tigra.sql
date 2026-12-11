ALTER TABLE "device_errors" ADD COLUMN "fix_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "device_errors" ADD COLUMN "fix_note" text;