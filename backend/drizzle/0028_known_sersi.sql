CREATE TABLE "app_ai_access" (
	"project_id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"daily_cap" integer NOT NULL,
	"day" text DEFAULT '' NOT NULL,
	"spent_today" double precision DEFAULT 0 NOT NULL,
	"owed" double precision DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app_ai_access" ADD CONSTRAINT "app_ai_access_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;