CREATE TABLE "device_errors" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"signature" text NOT NULL,
	"message" text NOT NULL,
	"stack" text,
	"source" text NOT NULL,
	"fatal" boolean DEFAULT false NOT NULL,
	"platform" text,
	"count" integer DEFAULT 1 NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "device_errors" ADD CONSTRAINT "device_errors_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "device_errors_project_signature" ON "device_errors" USING btree ("project_id","signature");