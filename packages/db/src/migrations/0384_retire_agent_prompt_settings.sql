-- Remove the retired keys from agent settings, rollback snapshots, and hire payloads.
UPDATE "agents"
SET "adapter_config" = "adapter_config" - 'promptTemplate' - 'bootstrapPromptTemplate'
WHERE jsonb_typeof("adapter_config") = 'object'
  AND "adapter_config" ?| ARRAY['promptTemplate', 'bootstrapPromptTemplate'];
--> statement-breakpoint
UPDATE "agent_config_revisions"
SET "before_config" = jsonb_set("before_config", '{adapterConfig}',
      ("before_config" -> 'adapterConfig') - 'promptTemplate' - 'bootstrapPromptTemplate', false)
WHERE ("before_config" -> 'adapterConfig') ?| ARRAY['promptTemplate', 'bootstrapPromptTemplate']
  AND jsonb_typeof("before_config" -> 'adapterConfig') = 'object';
--> statement-breakpoint
UPDATE "agent_config_revisions"
SET "after_config" = jsonb_set("after_config", '{adapterConfig}',
      ("after_config" -> 'adapterConfig') - 'promptTemplate' - 'bootstrapPromptTemplate', false)
WHERE ("after_config" -> 'adapterConfig') ?| ARRAY['promptTemplate', 'bootstrapPromptTemplate']
  AND jsonb_typeof("after_config" -> 'adapterConfig') = 'object';
--> statement-breakpoint
UPDATE "approvals"
SET "payload" = jsonb_set("payload", '{adapterConfig}',
      ("payload" -> 'adapterConfig') - 'promptTemplate' - 'bootstrapPromptTemplate', false)
WHERE "type" = 'hire_agent'
  AND ("payload" -> 'adapterConfig') ?| ARRAY['promptTemplate', 'bootstrapPromptTemplate']
  AND jsonb_typeof("payload" -> 'adapterConfig') = 'object';
