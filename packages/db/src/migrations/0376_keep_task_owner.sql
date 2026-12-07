-- Restore the executor when a legacy policy temporarily assigned a pending
-- review to its active participant. Keep rows whose owner differs from the
-- participant and rows without a matching retained executor.
WITH legacy_review AS (
  SELECT i.id,
    CASE WHEN i.execution_state->'returnAssignee'->>'type' = 'agent' THEN executor.id END AS agent_id,
    CASE WHEN i.execution_state->'returnAssignee'->>'type' = 'user'
      THEN NULLIF(i.execution_state->'returnAssignee'->>'userId', '') END AS user_id
  FROM issues i
  LEFT JOIN agents executor ON executor.company_id = i.company_id
    AND executor.id::text = i.execution_state->'returnAssignee'->>'agentId'
  WHERE i.execution_state->>'status' = 'pending'
    AND (
      (i.execution_state->'currentParticipant'->>'type' = 'agent'
        AND i.assignee_user_id IS NULL
        AND i.assignee_agent_id::text = i.execution_state->'currentParticipant'->>'agentId')
      OR (i.execution_state->'currentParticipant'->>'type' = 'user'
        AND i.assignee_agent_id IS NULL
        AND i.assignee_user_id = i.execution_state->'currentParticipant'->>'userId')
    )
)
UPDATE issues i
SET assignee_agent_id = r.agent_id, assignee_user_id = r.user_id
FROM legacy_review r
WHERE i.id = r.id AND (r.agent_id IS NOT NULL OR r.user_id IS NOT NULL)
  AND (i.assignee_agent_id, i.assignee_user_id) IS DISTINCT FROM (r.agent_id, r.user_id);
--> statement-breakpoint
CREATE FUNCTION paperclip_keep_task_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.assignee_agent_id IS NOT NULL OR OLD.assignee_user_id IS NOT NULL)
     AND (NEW.assignee_agent_id IS DISTINCT FROM OLD.assignee_agent_id
          OR NEW.assignee_user_id IS DISTINCT FROM OLD.assignee_user_id) THEN
    RAISE EXCEPTION 'Task ownership is permanent. Delegate a new child task for a different owner.'
      USING ERRCODE = '23514', CONSTRAINT = 'issues_owner_permanent';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER issues_keep_owner
BEFORE UPDATE OF assignee_agent_id, assignee_user_id ON issues
FOR EACH ROW EXECUTE FUNCTION paperclip_keep_task_owner();
--> statement-breakpoint
UPDATE issues
SET visibility = 'open', privacy_root_issue_id = NULL, privacy_parent_issue_id = NULL
WHERE visibility <> 'open' OR privacy_root_issue_id IS NOT NULL OR privacy_parent_issue_id IS NOT NULL;
--> statement-breakpoint
UPDATE projects
SET visibility = 'open', privacy_owner_user_id = NULL
WHERE visibility <> 'open' OR privacy_owner_user_id IS NOT NULL;
--> statement-breakpoint
UPDATE case_handoffs
SET state = 'cancelled', cancelled_at = now(), updated_at = now(), lease_expires_at = NULL,
    last_error_code = 'superseded', last_error = 'Task ownership is permanent'
WHERE state = 'awaiting_release' AND destination_kind = 'agent'
  AND from_agent_id IS NOT NULL AND from_agent_id IS DISTINCT FROM to_agent_id;
