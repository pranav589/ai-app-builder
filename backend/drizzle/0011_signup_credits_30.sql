CREATE TABLE IF NOT EXISTS "credit_ledger" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"amount" integer NOT NULL,
	"kind" text NOT NULL,
	"run_id" text,
	"project_id" text,
	"cost_inr" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "credits" SET DEFAULT 30;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "credit_ledger_user_created" ON "credit_ledger" USING btree ("user_id","created_at");
--> statement-breakpoint
-- One charge per run, so a run finishing twice can never bill twice.
CREATE UNIQUE INDEX IF NOT EXISTS "credit_ledger_one_charge_per_run" ON "credit_ledger" ("run_id") WHERE "kind" = 'usage';
