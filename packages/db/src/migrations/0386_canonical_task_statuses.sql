-- Deploy with task writers stopped. The DDL, data conversion, and journal
-- entry commit together so the old and new task vocabularies cannot mix.
CREATE FUNCTION pg_temp.canonical_task_status(legacy text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE legacy
    WHEN 'backlog' THEN 'inbox'
    WHEN 'todo' THEN 'up_next'
    WHEN 'in_review' THEN 'ready_for_review'
    WHEN 'done' THEN 'complete'
    ELSE legacy
  END;
$$;
--> statement-breakpoint
ALTER TABLE "issues" DROP CONSTRAINT "issues_conversation_identity_check";
--> statement-breakpoint
DROP INDEX "issues_open_normalized_title_created_idx";
--> statement-breakpoint
DROP INDEX "issues_open_routine_execution_uq";
--> statement-breakpoint
DROP INDEX "issues_active_liveness_recovery_incident_uq";
--> statement-breakpoint
DROP INDEX "issues_active_liveness_recovery_leaf_uq";
--> statement-breakpoint
DROP INDEX "issues_active_stale_run_evaluation_uq";
--> statement-breakpoint
DROP INDEX "issues_active_task_watchdog_uq";
--> statement-breakpoint
DROP INDEX "issues_active_productivity_review_uq";
--> statement-breakpoint
DROP INDEX "issues_active_stranded_issue_recovery_uq";
--> statement-breakpoint
ALTER TABLE "issues" ALTER COLUMN "status" SET DEFAULT 'inbox';
--> statement-breakpoint
-- This is a storage rename. Retain status versions used by pending reviews,
-- wake fences, and decisions, and keep restore point cleanup deadlines intact.
ALTER TABLE "issues" DISABLE TRIGGER "paperclip_issue_status_version_trigger";
--> statement-breakpoint
ALTER TABLE "issues" DISABLE TRIGGER "paperclip_restore_point_tree_update";
--> statement-breakpoint
UPDATE "issues" SET "status" = pg_temp.canonical_task_status("status")
WHERE "status" IN ('backlog', 'todo', 'in_review', 'done');
--> statement-breakpoint
ALTER TABLE "issues" ENABLE TRIGGER "paperclip_issue_status_version_trigger";
--> statement-breakpoint
ALTER TABLE "issues" ENABLE TRIGGER "paperclip_restore_point_tree_update";
--> statement-breakpoint
CREATE INDEX "issues_open_normalized_title_created_idx" ON "issues" USING btree ("company_id","parent_id",lower(regexp_replace(btrim("title"), '\s+', ' ', 'g')),"created_at") WHERE "issues"."hidden_at" is null and "issues"."status" not in ('complete', 'cancelled');
--> statement-breakpoint
CREATE UNIQUE INDEX "issues_open_routine_execution_uq" ON "issues" USING btree ("company_id","origin_kind","origin_id","origin_fingerprint") WHERE "issues"."origin_kind" = 'routine_execution'
          and "issues"."origin_id" is not null
          and "issues"."hidden_at" is null
          and "issues"."execution_run_id" is not null
          and "issues"."status" in ('inbox', 'up_next', 'in_progress', 'ready_for_review', 'blocked');
--> statement-breakpoint
CREATE UNIQUE INDEX "issues_active_liveness_recovery_incident_uq" ON "issues" USING btree ("company_id","origin_kind","origin_id") WHERE "issues"."origin_kind" = 'harness_liveness_escalation'
          and "issues"."origin_id" is not null
          and "issues"."hidden_at" is null
          and "issues"."status" not in ('complete', 'cancelled');
--> statement-breakpoint
CREATE UNIQUE INDEX "issues_active_liveness_recovery_leaf_uq" ON "issues" USING btree ("company_id","origin_kind","origin_fingerprint") WHERE "issues"."origin_kind" = 'harness_liveness_escalation'
          and "issues"."origin_fingerprint" <> 'default'
          and "issues"."hidden_at" is null
          and "issues"."status" not in ('complete', 'cancelled');
--> statement-breakpoint
CREATE UNIQUE INDEX "issues_active_stale_run_evaluation_uq" ON "issues" USING btree ("company_id","origin_kind","origin_id") WHERE "issues"."origin_kind" = 'stale_active_run_evaluation'
          and "issues"."origin_id" is not null
          and "issues"."hidden_at" is null
          and "issues"."status" not in ('complete', 'cancelled');
--> statement-breakpoint
CREATE UNIQUE INDEX "issues_active_task_watchdog_uq" ON "issues" USING btree ("company_id","origin_kind","origin_id") WHERE "issues"."origin_kind" = 'task_watchdog'
          and "issues"."origin_id" is not null
          and "issues"."hidden_at" is null
          and "issues"."status" not in ('complete', 'cancelled');
--> statement-breakpoint
CREATE UNIQUE INDEX "issues_active_productivity_review_uq" ON "issues" USING btree ("company_id","origin_kind","origin_id") WHERE "issues"."origin_kind" = 'issue_productivity_review'
          and "issues"."origin_id" is not null
          and "issues"."hidden_at" is null
          and "issues"."status" not in ('complete', 'cancelled');
--> statement-breakpoint
CREATE UNIQUE INDEX "issues_active_stranded_issue_recovery_uq" ON "issues" USING btree ("company_id","origin_kind","origin_id") WHERE "issues"."origin_kind" = 'stranded_issue_recovery'
          and "issues"."origin_id" is not null
          and "issues"."hidden_at" is null
          and "issues"."status" not in ('complete', 'cancelled');
--> statement-breakpoint
ALTER TABLE "issues" ADD CONSTRAINT "issues_status_check" CHECK ("issues"."status" in ('inbox', 'up_next', 'in_progress', 'blocked', 'ready_for_review', 'complete', 'cancelled', 'failed'));
--> statement-breakpoint
ALTER TABLE "issues" ADD CONSTRAINT "issues_conversation_identity_check" CHECK ((
      "issues"."conversation_agent_id" is null and "issues"."conversation_user_id" is null and "issues"."conversation_state" is null
    ) or (
      "issues"."conversation_agent_id" is not null and "issues"."conversation_user_id" is not null
      and "issues"."assignee_agent_id" = "issues"."conversation_agent_id" and "issues"."assignee_agent_id" is not null
      and "issues"."assignee_user_id" is null and "issues"."conversation_state" is not null
      and "issues"."conversation_state" in ('active', 'waiting')
      and "issues"."status" not in ('complete', 'cancelled')
    ));
--> statement-breakpoint
-- The scalar projections are live reconciliation fences. Keep the original
-- decision and assessment inputs, digests, and protocol evidence.
UPDATE "status_decisions"
SET "from_status" = pg_temp.canonical_task_status("from_status"),
    "to_status" = pg_temp.canonical_task_status("to_status")
WHERE "from_status" IN ('backlog', 'todo', 'in_review', 'done')
   OR "to_status" IN ('backlog', 'todo', 'in_review', 'done');
--> statement-breakpoint
UPDATE "work_assessments"
SET "prior_issue_status" = pg_temp.canonical_task_status("prior_issue_status")
WHERE "prior_issue_status" IN ('backlog', 'todo', 'in_review', 'done');
--> statement-breakpoint
UPDATE "issue_tree_hold_members" SET "issue_status" = pg_temp.canonical_task_status("issue_status")
WHERE "issue_status" IN ('backlog', 'todo', 'in_review', 'done');
--> statement-breakpoint
-- Convert only named fields that are known to carry task statuses at the
-- call site. Pass through other data, including malformed legacy JSON shapes.
CREATE FUNCTION pg_temp.canonical_task_status_fields(document jsonb, keys text[]) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
  key text;
  legacy text;
  canonical text;
BEGIN
  IF jsonb_typeof(document) <> 'object' THEN
    RETURN document;
  END IF;
  FOREACH key IN ARRAY keys LOOP
    legacy := document ->> key;
    canonical := pg_temp.canonical_task_status(legacy);
    IF canonical IS DISTINCT FROM legacy THEN
      document := jsonb_set(document, ARRAY[key], to_jsonb(canonical), false);
    END IF;
  END LOOP;
  RETURN document;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION pg_temp.canonical_task_wake_context(document jsonb, reason text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF jsonb_typeof(document) IS DISTINCT FROM 'object' THEN
    RETURN document;
  END IF;
  document := pg_temp.canonical_task_status_fields(
    document, ARRAY['issueStatus', 'taskStatus', 'childStatus', 'reopenedFrom']
  );
  IF coalesce(reason, document ->> 'wakeReason') IN (
    'issue_status_changed', 'issue_children_completed', 'issue_reopened_via_comment', 'native_completion_review'
  ) THEN
    document := pg_temp.canonical_task_status_fields(
      document, ARRAY['status', 'previousStatus', 'nextStatus', 'fromStatus', 'toStatus']
    );
  END IF;
  IF jsonb_typeof(document -> 'childIssueSummaries') = 'array' THEN
    document := jsonb_set(document, '{childIssueSummaries}', (
      SELECT coalesce(jsonb_agg(pg_temp.canonical_task_status_fields(value, ARRAY['status']) ORDER BY ordinality), '[]'::jsonb)
      FROM jsonb_array_elements(document -> 'childIssueSummaries') WITH ORDINALITY
    ), false);
  END IF;
  IF document #>> '{nativeQuestionCancellation,kind}' = 'issue_terminal' THEN
    document := jsonb_set(document, '{nativeQuestionCancellation}', pg_temp.canonical_task_status_fields(
      document -> 'nativeQuestionCancellation', ARRAY['issueStatus']
    ), false);
  END IF;
  RETURN document;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION pg_temp.canonical_task_wake_payload(document jsonb, reason text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  document := pg_temp.canonical_task_wake_context(document, reason);
  IF jsonb_typeof(document -> '_paperclipWakeContext') = 'object' THEN
    document := jsonb_set(document, '{_paperclipWakeContext}', pg_temp.canonical_task_wake_context(
      document -> '_paperclipWakeContext', reason
    ), false);
  END IF;
  RETURN document;
END;
$$;
--> statement-breakpoint
UPDATE "agent_wakeup_requests"
SET "payload" = pg_temp.canonical_task_wake_payload("payload", "reason")
WHERE "payload" IS NOT NULL
  AND "payload" IS DISTINCT FROM pg_temp.canonical_task_wake_payload("payload", "reason");
--> statement-breakpoint
UPDATE "heartbeat_runs"
SET "context_snapshot" = pg_temp.canonical_task_wake_context("context_snapshot", NULL)
WHERE "context_snapshot" IS NOT NULL
  AND "context_snapshot" IS DISTINCT FROM pg_temp.canonical_task_wake_context("context_snapshot", NULL);
--> statement-breakpoint
UPDATE "status_decision_effects"
SET "payload" = pg_temp.canonical_task_status_fields("payload", ARRAY['fromStatus', 'toStatus'])
WHERE "effect_kind" = 'issue_status_projection'
  AND "payload" IS DISTINCT FROM pg_temp.canonical_task_status_fields("payload", ARRAY['fromStatus', 'toStatus']);
--> statement-breakpoint
UPDATE "status_decision_effects"
SET "payload" = pg_temp.canonical_task_wake_context("payload", NULL)
WHERE "effect_kind" IN ('parent_wake', 'parent_dependency_wake')
  AND "payload" IS DISTINCT FROM pg_temp.canonical_task_wake_context("payload", NULL);
--> statement-breakpoint
UPDATE "issue_recovery_actions"
SET "evidence" = jsonb_set("evidence", '{nativeBootstrapFailureBlock,previousStatus}',
  to_jsonb(pg_temp.canonical_task_status("evidence" #>> '{nativeBootstrapFailureBlock,previousStatus}')), false)
WHERE "evidence" #>> '{nativeBootstrapFailureBlock,previousStatus}' IN ('backlog', 'todo', 'in_review', 'done');
--> statement-breakpoint
CREATE FUNCTION pg_temp.canonical_task_activity_details(document jsonb, action text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
BEGIN
  document := pg_temp.canonical_task_status_fields(document, ARRAY['issueStatus', 'taskStatus', 'childStatus', 'reopenedFrom']);
  IF action IN (
    'issue.created', 'issue.child_created', 'issue.updated', 'issue.checked_out', 'issue.released',
    'issue.status_decision_recorded', 'issue.tree_cancel_status_updated', 'issue.tree_restore_status_updated',
    'issue.result_accepted', 'issue.result_ready', 'issue.result_returned', 'issue.disposition_repair_escalated'
  ) THEN
    document := pg_temp.canonical_task_status_fields(
      document, ARRAY['status', 'previousStatus', 'nextStatus', 'fromStatus', 'toStatus']
    );
  END IF;
  IF action IN ('issue.updated', 'issue.checked_out', 'issue.released') THEN
    IF jsonb_typeof(document -> '_previous') = 'object' THEN
      document := jsonb_set(document, '{_previous}',
        pg_temp.canonical_task_status_fields(document -> '_previous', ARRAY['status']), false);
    END IF;
    IF jsonb_typeof(document #> '{changes,status}') = 'object' THEN
      document := jsonb_set(document, '{changes,status}',
        pg_temp.canonical_task_status_fields(document #> '{changes,status}', ARRAY['from', 'to']), false);
    END IF;
  END IF;
  RETURN document;
END;
$$;
--> statement-breakpoint
UPDATE "activity_log"
SET "details" = pg_temp.canonical_task_activity_details("details", "action")
WHERE "entity_type" = 'issue' AND "action" LIKE 'issue.%'
  AND "details" IS DISTINCT FROM pg_temp.canonical_task_activity_details("details", "action");
--> statement-breakpoint
-- Compiled status-card filters and the observed task status fingerprint must
-- move together so the rename does not look like a task transition.
CREATE FUNCTION pg_temp.canonical_status_card_queries(queries jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE WHEN jsonb_typeof(queries) = 'array' THEN (
    SELECT coalesce(jsonb_agg(
      CASE WHEN jsonb_typeof(query -> 'status') = 'array' THEN
        jsonb_set(query, '{status}', (
          SELECT coalesce(jsonb_agg(
            CASE WHEN jsonb_typeof(value) = 'string'
              THEN to_jsonb(pg_temp.canonical_task_status(value #>> '{}'))
              ELSE value END
            ORDER BY ordinality
          ), '[]'::jsonb)
          FROM jsonb_array_elements(query -> 'status') WITH ORDINALITY
        ), false)
      ELSE query END
      ORDER BY ordinality
    ), '[]'::jsonb)
    FROM jsonb_array_elements(queries) WITH ORDINALITY AS entries(query, ordinality)
  ) ELSE queries END;
$$;
--> statement-breakpoint
CREATE FUNCTION pg_temp.canonical_status_card_fingerprint(document jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE WHEN jsonb_typeof(document) = 'object' THEN (
    SELECT coalesce(jsonb_object_agg(key, pg_temp.canonical_task_status_fields(value, ARRAY['status'])), '{}'::jsonb)
    FROM jsonb_each(document)
  ) ELSE document END;
$$;
--> statement-breakpoint
UPDATE "status_cards"
SET "queries" = pg_temp.canonical_status_card_queries("queries"),
    "fingerprint" = pg_temp.canonical_status_card_fingerprint("fingerprint")
WHERE "queries" IS DISTINCT FROM pg_temp.canonical_status_card_queries("queries")
   OR "fingerprint" IS DISTINCT FROM pg_temp.canonical_status_card_fingerprint("fingerprint");
--> statement-breakpoint
CREATE FUNCTION pg_temp.canonical_status_card_changes(changes jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE WHEN jsonb_typeof(changes) = 'array' THEN (
    SELECT coalesce(jsonb_agg(
      CASE WHEN value ->> 'changeKind' IN ('new', 'removed', 'status', 'updated')
        THEN pg_temp.canonical_task_status_fields(value, ARRAY['from', 'to'])
        ELSE value END
      ORDER BY ordinality
    ), '[]'::jsonb)
    FROM jsonb_array_elements(changes) WITH ORDINALITY
  ) ELSE changes END;
$$;
--> statement-breakpoint
UPDATE "status_card_updates"
SET "changes" = pg_temp.canonical_status_card_changes("changes")
WHERE "changes" IS DISTINCT FROM pg_temp.canonical_status_card_changes("changes");
--> statement-breakpoint
-- Keep the subscription identity and encrypted destination material. Any
-- previously attempted event may have been signed and received by its target.
UPDATE "mcp_event_subscriptions"
SET "arguments" = jsonb_set("arguments", '{statuses}', (
  SELECT jsonb_agg(status ORDER BY status::text COLLATE "C")
  FROM (
    SELECT DISTINCT CASE WHEN jsonb_typeof(value) = 'string'
      THEN to_jsonb(pg_temp.canonical_task_status(value #>> '{}'))
      ELSE value END AS status
    FROM jsonb_array_elements("arguments" -> 'statuses')
  ) AS statuses
), false)
WHERE "name" = 'paperclip.task.status_changed'
  AND jsonb_typeof("arguments" -> 'statuses') = 'array'
  AND ("arguments" -> 'statuses') ?| ARRAY['backlog', 'todo', 'in_review', 'done'];
--> statement-breakpoint
UPDATE "mcp_event_deliveries"
SET "event" = jsonb_set("event", '{data,status}', to_jsonb(pg_temp.canonical_task_status("event" #>> '{data,status}')), false)
WHERE "finished_at" IS NULL AND "attempts" = 0
  AND "event" ->> 'name' = 'paperclip.task.status_changed'
  AND "event" #>> '{data,status}' IN ('backlog', 'todo', 'in_review', 'done');
--> statement-breakpoint
DROP FUNCTION pg_temp.canonical_status_card_fingerprint(jsonb);
--> statement-breakpoint
DROP FUNCTION pg_temp.canonical_status_card_queries(jsonb);
--> statement-breakpoint
DROP FUNCTION pg_temp.canonical_status_card_changes(jsonb);
--> statement-breakpoint
DROP FUNCTION pg_temp.canonical_task_activity_details(jsonb, text);
--> statement-breakpoint
DROP FUNCTION pg_temp.canonical_task_wake_payload(jsonb, text);
--> statement-breakpoint
DROP FUNCTION pg_temp.canonical_task_wake_context(jsonb, text);
--> statement-breakpoint
DROP FUNCTION pg_temp.canonical_task_status_fields(jsonb, text[]);
--> statement-breakpoint
DROP FUNCTION pg_temp.canonical_task_status(text);
