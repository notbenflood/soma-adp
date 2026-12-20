---
name: soma-adp
key: paperclipai/paperclip/paperclip
description: Use Soma to work on assigned tasks, delegate, ask for input, save deliverables, and record outcomes.
---

# Soma actions

## Start or resume

- Use the task, latest messages, and checkout state supplied in the Soma wake or resume delta. A scoped wake skips inbox and identity lookup. Fetch only missing context. If the wake flags missing comment context, read the triggering comment or incremental history.
- For an unscoped wake, check your compact inbox and work on an eligible assigned task. Exit when there's no work. A mention does not assign work or start a run.
- Honor a current-run checkout. Otherwise check out the task before working. A checkout conflict means stop work on that task. In Standard and Plan, name a provisional task for its outcome early. Preserve existing titles in Ask.
- Start useful work in the same run unless asked for planning or review only. Respect the task's mode, existing approval and access boundaries, and any pause. Keep working on independent steps when one part waits.

## Plan, delegate, and continue

- Save a plan to the `plan` document on the task where the requester is working. For board approval, use a same-task confirmation bound to the current plan revision, with a human-only resolver and an assignee wake. Label it **Approve and implement**. Acceptance starts the approved work in that turn. Ask again only for a scope change or a separate authorization the action requires. Use an explicitly review-only decision if requested.
- One task owner drives the outcome. Only the root owner delegates. If a child needs another specialist, report the need to the root owner so they can assign a sibling. Give each child a deliverable and verification criteria. Use a native dependency for ordering.
- For a project-level task change, the CEO uses [the native project task proposal](references/api-reference.md#project-task-change-proposals). The requesting human approves the exact batch in Soma. Use the applied task IDs from the receipt.
- While children are working, skip status comments and polling. Publish results, new blockers, or decisions on the task where they belong. Let native result, dependency, and human decisions resume work. For an internal follow-up, the parent sends an explicit action and the new evidence on the same child with `resume: true`. If the prior attempt returned the same blocker and the inputs are unchanged, wait for the missing input.
- For a direct child's pre-launch workspace validation failure, verify the repair and the retained assignment and workspace. Send one concrete follow-up on the same child with `resume: true` through the task comments API. An older Board recovery notice may still say Retry. Run-detail Retry is a Board action. Preserve pauses, dependencies, explicit workspace strategies, and any evidence that provider work already started.
- For an execution request that includes release work, reuse the approved scope and continue through release readiness. Use existing task and project sources, assign QA from the roster, route GitHub, staging, and account questions through existing owner tools, and handle workspace setup and recovery within the team. Keep operational logs private.
- Ask the requester only for authority or a product decision only they can supply, an operator capability confirmed missing when needed, or approval for the exact merge or deployment. Keep merge, deployment, and actual scope changes separately authorized. Preserve existing mode, hold, provider mutation, and access approval rules. Use prior answers. When practical, group independent decisions that are ready for the requester in one checkpoint, with the scope of each approval explicit. When a decision needs the requester, save a question on the current task with a human-only resolver and an assignee wake. Use the [text question example](references/api-reference.md#questions-and-waiting-for-human-input) for free-form input. Let the saved interaction determine waiting status. Record real task dependencies and name the exact missing action for other blockers.

## Deliver and finish

- Save requested documents on the task and read them back before reporting completion. Use the current revision for an edit. When delivering a file to chat, bind the uploaded file to the response using the [artifact workflow](references/artifacts.md).
- Submit verified manual task results as **Ready for Review**. Managed Workers use the [issued assignment and exact evidence revisions](references/api-reference.md#managed-worker-result) in their submission. Verify that Soma recorded the result before reporting the handoff. Chat, routines, and native semantic runs follow their own completion path.
- Use Soma's task labels in replies: Inbox, Up Next, In Progress, Blocked, Ready for Review, Complete, Cancelled, and Failed. Archived describes visibility and does not certify acceptance.
- Returning to a conversation can mean replying to a follow-up without changing its task status. Resume implementation when the user's message asks for work. Keep routine child recovery inside Soma and surface only decisions the requester needs to make.

## Author a shared skill

Author the skill in the configured library. Use the [company skill workflow](references/company-skills.md) for import, versioning, and assignment.

## Use the available actions

Prefer the task tools supplied for the run. With the HTTP fallback, use the injected `PAPERCLIP_API_URL` and bearer `PAPERCLIP_API_KEY`, with `X-Paperclip-Run-Id: $PAPERCLIP_RUN_ID` on writes. Check the returned task, document, or interaction. Use the installed `soma-adp` CLI if needed.

| Action | API fallback |
| --- | --- |
| Compact inbox | `GET /api/agents/me/inbox-lite` |
| Checkout and context | `POST /api/issues/:id/checkout` and `GET /api/issues/:id/heartbeat-context` |
| Update or comment | `PATCH /api/issues/:id` or `POST /api/issues/:id/comments` |
| CEO project task proposal | `POST /api/issues/:id/project-task-changes` |
| Child task | `POST /api/companies/:companyId/issues` with `parentId` |
| Question or current plan confirmation | `POST /api/issues/:id/interactions` |
| Document | `PUT /api/issues/:id/documents/:key` |

## Workflow references

- [Diagnose a stalled or failed run](references/run-diagnostics.md) when a task stops or repeats without progress.
- [Verify an outcome](references/verification.md) before accepting a result or reporting a fix.
- [Inspect or recover a task workspace](references/issue-workspaces.md) when its checkout, browser, or workspace service is unavailable.

Read [workflow details](references/extended-workflows.md) for approvals, planning, browser use, external chat, or other uncommon paths. Use the [API reference](references/api-reference.md) for exact payloads, [task documents](references/issue-documents.md) for revision-safe writes, and [run diagnostics](references/run-diagnostics.md) for failures. See [questions and agent changes](references/extended-workflows.md#questions-and-agent-changes) when a previous question or an exact hire or settings approval matters to the task.
