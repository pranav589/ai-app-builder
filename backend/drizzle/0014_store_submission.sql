CREATE TABLE "store_credentials" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"secret_enc" text NOT NULL,
	"public_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_validated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "store_submissions" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"user_id" text NOT NULL,
	"build_id" text NOT NULL,
	"platform" text NOT NULL,
	"track" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"workflow_run_id" text,
	"workflow_run_url" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dispatched_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "project_store_settings" ADD COLUMN "asc_app_id" text;--> statement-breakpoint
ALTER TABLE "store_credentials" ADD CONSTRAINT "store_credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_submissions" ADD CONSTRAINT "store_submissions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_submissions" ADD CONSTRAINT "store_submissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_submissions" ADD CONSTRAINT "store_submissions_build_id_builds_id_fk" FOREIGN KEY ("build_id") REFERENCES "public"."builds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "store_credentials_user" ON "store_credentials" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "store_submissions_one_active_per_build" ON "store_submissions" USING btree ("build_id") WHERE status in ('queued', 'dispatching', 'submitting');--> statement-breakpoint
CREATE INDEX "store_submissions_project_created" ON "store_submissions" USING btree ("project_id","created_at");