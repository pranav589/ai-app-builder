CREATE TABLE "agent_spans" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"turn_id" text NOT NULL,
	"parent_id" text,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"started_at" timestamp with time zone NOT NULL,
	"duration_ms" integer,
	"queue_ms" integer,
	"first_token_ms" integer,
	"model" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"cached_tokens" integer,
	"reasoning_tokens" integer,
	"cost_inr" double precision,
	"finish_reason" text,
	"attrs" jsonb,
	"content" jsonb
);
--> statement-breakpoint
CREATE TABLE "trace_blobs" (
	"hash" text PRIMARY KEY NOT NULL,
	"data" "bytea" NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "agent_spans_project_started" ON "agent_spans" USING btree ("project_id","started_at");--> statement-breakpoint
CREATE INDEX "agent_spans_turn" ON "agent_spans" USING btree ("turn_id");--> statement-breakpoint
CREATE INDEX "agent_spans_started" ON "agent_spans" USING btree ("started_at");