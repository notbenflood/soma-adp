-- Idempotent: an existing installation may already hold these columns from an
-- earlier local migration that carried the same schema change.
ALTER TABLE "issues" ADD COLUMN IF NOT EXISTS "child_counter" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_company_preferences" ADD COLUMN IF NOT EXISTS "task_filter_presets" jsonb DEFAULT '{"version":1,"collections":{}}'::jsonb NOT NULL;
