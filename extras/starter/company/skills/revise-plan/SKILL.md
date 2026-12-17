---
name: "revise-plan"
slug: "revise-plan"
key: "soma-adp/starter/revise-plan"
description: "Update an existing plan when verified evidence or an authorized decision changes its scope, approach, checks, or dependencies."
---

# Revise a plan

## Inputs

Governing approved revision if any, latest document revision, exact requested or observed change and impacted assignments.

## Method

1. Read the approved and latest plan revisions. Update the current draft with the exact authorized change, update affected owners, checks or dependencies, and preserve accepted history.
2. Use the latest document revision as `baseRevisionId` when saving. On conflict, reread and reconcile. Keep the accepted revision governing issued assignments until a new revision is approved where required.
3. Read back the saved draft with its revision and identify which assignments or checks would change under it.

## Record

One new draft revision with prior approvals and assignments traceable.

## Bench case

Revision B adds a fixture after A was approved. The approved A and its issued assignment remain visible and govern existing work.

Apply the authority and scope in the active Manager instructions.
