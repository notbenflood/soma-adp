-- Retain completion history and leave task status, ownership and archive state intact.
UPDATE "issue_thread_interactions" AS card
SET "status" = 'cancelled',
    "result" = jsonb_build_object(
      'version', 1,
      'outcome', 'withdrawn',
      'reason', 'work_acceptance_retired',
      'retiredAtStatusVersion', task."status_version"::text
    ),
    "resolved_at" = now(),
    "updated_at" = now()
FROM "issues" AS task
WHERE task."id" = card."issue_id"
  AND task."company_id" = card."company_id"
  AND card."kind" = 'request_confirmation'
  AND card."status" = 'pending'
  AND card."idempotency_key" LIKE 'task-acceptance:%';
