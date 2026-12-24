ALTER TABLE "image_jobs" ADD COLUMN "paid" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "image_jobs" ADD COLUMN "cost_inr" double precision;--> statement-breakpoint
ALTER TABLE "image_jobs" ADD COLUMN "charged_at" timestamp with time zone;