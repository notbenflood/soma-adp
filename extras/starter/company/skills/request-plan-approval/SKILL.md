---
name: "request-plan-approval"
slug: "request-plan-approval"
key: "soma-adp/starter/request-plan-approval"
description: "Ask for a native board decision when a ready draft plan requires approval."
---

# Request plan approval

## Inputs

Exact plan revision, current task, authorization purpose, board resolver and intended assignee.

## Method

1. Open the draft and verify its exact revision and the decision being requested.
2. Use the existing same-task confirmation targeting the versioned `plan` document. Set a human-only resolver and the existing assignee wake. Label an implementation approval **Approve and implement**. Use review-only wording and effects when that is the requested decision.
3. Reuse the existing pending interaction for the same intent. Confirm the approval record matches the revision before approved work begins.

## Record

One native plan confirmation tied to the exact plan revision.

## Bench case

A pending approval for draft A cannot approve draft B. Comments alone do not resolve the confirmation.

Apply the authority and scope in the active Manager instructions.
