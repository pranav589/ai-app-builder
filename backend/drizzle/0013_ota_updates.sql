CREATE TABLE "ota_updates" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"user_id" text NOT NULL,
	"message" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"native_hash" text NOT NULL,
	"group_id" text,
	"workflow_run_id" text,
	"workflow_run_url" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dispatched_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "builds" ADD COLUMN "native_hash" text;--> statement-breakpoint
ALTER TABLE "ota_updates" ADD CONSTRAINT "ota_updates_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ota_updates" ADD CONSTRAINT "ota_updates_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ota_updates_one_active_per_project" ON "ota_updates" USING btree ("project_id") WHERE status in ('queued', 'dispatching', 'publishing');--> statement-breakpoint
CREATE INDEX "ota_updates_project_created" ON "ota_updates" USING btree ("project_id","created_at");