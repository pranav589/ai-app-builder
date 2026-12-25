CREATE TABLE "native_package_requests" (
	"name" text PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"reasons" text[] DEFAULT '{}' NOT NULL,
	"request_count" integer DEFAULT 1 NOT NULL,
	"since" integer,
	"released_at" timestamp with time zone,
	"first_requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_requested_at" timestamp with time zone DEFAULT now() NOT NULL
);
