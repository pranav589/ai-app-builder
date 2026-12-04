CREATE TABLE "project_store_settings" (
	"project_id" text PRIMARY KEY NOT NULL,
	"display_name" text,
	"icon_key" text,
	"splash_key" text,
	"splash_background" text,
	"privacy_url" text,
	"support_url" text,
	"permission_text" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "llm_usage" ADD COLUMN IF NOT EXISTS "is_repair" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_store_settings" ADD CONSTRAINT "project_store_settings_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;