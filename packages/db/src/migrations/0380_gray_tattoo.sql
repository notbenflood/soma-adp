ALTER TABLE "agents" ALTER COLUMN "role" SET DEFAULT 'worker';--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "investigation_manager_agent_id" uuid;--> statement-breakpoint
UPDATE "agents" AS "agent"
SET "title" = COALESCE(NULLIF("agent"."title", ''), CASE "agent"."role"
      WHEN 'cto' THEN 'Chief Technology Officer'
      WHEN 'cfo' THEN 'Chief Financial Officer'
      WHEN 'cmo' THEN 'Chief Marketing Officer'
    END),
    "role" = 'manager'
WHERE "agent"."role" IN ('cto', 'cfo', 'cmo')
  AND NOT ("agent"."adapter_type" = 'paperclip_runner'
    AND COALESCE("agent"."adapter_config"->>'provider', '') IN ('openai_dot', 'grok_bot', 'muse'))
  AND ("agent"."reports_to" IS NULL OR EXISTS (
    SELECT 1 FROM "agents" AS "executive"
    WHERE "executive"."company_id" = "agent"."company_id"
      AND "executive"."id" = "agent"."reports_to"
      AND "executive"."role" = 'ceo'
  ));
