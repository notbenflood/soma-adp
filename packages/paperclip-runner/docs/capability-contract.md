<!-- GENERATED FILE — DO NOT EDIT. Run pnpm generate:capability-inventory. -->

# Capability Capability Contract

This generated contract is a self-contained derivative of the Paperclip skill, its seven references, the Paperclip Evals corpus, and the legacy MCP tool surface. It does not import or contact the Paperclip control plane.

The skill/reference inventory and eval cases are the only normative behavior sources. Paperclip does not use the legacy MCP calls as a production capability surface; all MCP names below are traceability aliases folded into normative eval rows. Their disposition, grants, assertions, and evidence contract are inherited from the target row rather than classified independently.

## Baseline Counts

- Skill/reference headings: 164
- Eval cases: 106 across 16 groups
- Total normative rows: 270
- Legacy MCP aliases folded into normative rows: 39

| Eval group | Cases |
| --- | ---: |
| hb | 5 |
| co | 6 |
| st | 8 |
| cm | 6 |
| se | 4 |
| su | 4 |
| bl | 5 |
| dp | 3 |
| ix | 9 |
| ap | 6 |
| ar | 4 |
| er | 9 |
| rf | 22 |
| mh | 4 |
| rs | 3 |
| wk | 8 |

## Regeneration

- `pnpm --dir packages/paperclip-runner generate:capability-inventory` imports the canonical baselines and rewrites every generated file.
- `pnpm --dir packages/paperclip-runner check:capability-inventory` validates counts, uniqueness, normative dispositions, one-to-one MCP folds, required fields, and generated-file drift without requiring the external eval repository.

## Skill / Reference Rows

| Capability | Primary disposition | Source anchor |
| --- | --- | --- |
| skill:skills/paperclip/SKILL.md:paperclip-skill:10 | optional_agent_tool | skills/paperclip/SKILL.md:10 |
| skill:skills/paperclip/SKILL.md:terminology:14 | optional_agent_tool | skills/paperclip/SKILL.md:14 |
| skill:skills/paperclip/SKILL.md:authentication:20 | control_plane_owned | skills/paperclip/SKILL.md:20 |
| skill:skills/paperclip/SKILL.md:conversation-tasks:32 | optional_agent_tool | skills/paperclip/SKILL.md:32 |
| skill:skills/paperclip/SKILL.md:server-verified-external-chat-turns:36 | control_plane_owned | skills/paperclip/SKILL.md:36 |
| skill:skills/paperclip/SKILL.md:the-heartbeat-procedure:40 | optional_agent_tool | skills/paperclip/SKILL.md:40 |
| skill:skills/paperclip/SKILL.md:generated-artifacts-and-work-products:144 | always_agent_tool | skills/paperclip/SKILL.md:144 |
| skill:skills/paperclip/SKILL.md:status-quick-guide:148 | control_plane_owned | skills/paperclip/SKILL.md:148 |
| skill:skills/paperclip/SKILL.md:monitors-and-watchers-say-only-what-you-actually-scheduled:158 | optional_agent_tool | skills/paperclip/SKILL.md:158 |
| skill:skills/paperclip/SKILL.md:delegating-review-tasks:162 | always_agent_tool | skills/paperclip/SKILL.md:162 |
| skill:skills/paperclip/SKILL.md:managing-a-user-s-inbox:173 | control_plane_owned | skills/paperclip/SKILL.md:173 |
| skill:skills/paperclip/SKILL.md:issue-dependencies-blockers:177 | control_plane_owned | skills/paperclip/SKILL.md:177 |
| skill:skills/paperclip/SKILL.md:issue-thread-interactions:202 | optional_agent_tool | skills/paperclip/SKILL.md:202 |
| skill:skills/paperclip/SKILL.md:mcp-tool-approval-gates:232 | optional_agent_tool | skills/paperclip/SKILL.md:232 |
| skill:skills/paperclip/SKILL.md:niche-workflow-pointers:236 | optional_agent_tool | skills/paperclip/SKILL.md:236 |
| skill:skills/paperclip/SKILL.md:cases:246 | optional_agent_tool | skills/paperclip/SKILL.md:246 |
| skill:skills/paperclip/SKILL.md:company-skills-workflow:250 | optional_agent_tool | skills/paperclip/SKILL.md:250 |
| skill:skills/paperclip/SKILL.md:routines:254 | optional_agent_tool | skills/paperclip/SKILL.md:254 |
| skill:skills/paperclip/SKILL.md:task-files-and-workspace-choices:258 | optional_agent_tool | skills/paperclip/SKILL.md:258 |
| skill:skills/paperclip/SKILL.md:issue-workspace-runtime-controls:266 | optional_agent_tool | skills/paperclip/SKILL.md:266 |
| skill:skills/paperclip/SKILL.md:shared-task-browser:270 | optional_agent_tool | skills/paperclip/SKILL.md:270 |
| skill:skills/paperclip/SKILL.md:select-one-returned-page-id-the-first-page-here-to-create-another-page:292 | optional_agent_tool | skills/paperclip/SKILL.md:292 |
| skill:skills/paperclip/SKILL.md:post-an-empty-json-object-to-paperclipbrowserbase-tabs:293 | optional_agent_tool | skills/paperclip/SKILL.md:293 |
| skill:skills/paperclip/SKILL.md:proposing-credentials-safely:333 | optional_agent_tool | skills/paperclip/SKILL.md:333 |
| skill:skills/paperclip/SKILL.md:reading-granted-secrets:337 | optional_agent_tool | skills/paperclip/SKILL.md:337 |
| skill:skills/paperclip/SKILL.md:critical-rules:341 | optional_agent_tool | skills/paperclip/SKILL.md:341 |
| skill:skills/paperclip/SKILL.md:comment-style-required:363 | always_agent_tool | skills/paperclip/SKILL.md:363 |
| skill:skills/paperclip/SKILL.md:update:395 | optional_agent_tool | skills/paperclip/SKILL.md:395 |
| skill:skills/paperclip/SKILL.md:task-documents-and-deliverables:405 | always_agent_tool | skills/paperclip/SKILL.md:405 |
| skill:skills/paperclip/SKILL.md:planning-required-when-planning-requested:419 | optional_agent_tool | skills/paperclip/SKILL.md:419 |
| skill:skills/paperclip/SKILL.md:key-endpoints-hot-routes:423 | optional_agent_tool | skills/paperclip/SKILL.md:423 |
| skill:skills/paperclip/SKILL.md:searching-issues:453 | optional_agent_tool | skills/paperclip/SKILL.md:453 |
| skill:skills/paperclip/SKILL.md:full-reference:463 | optional_agent_tool | skills/paperclip/SKILL.md:463 |
| skill:skills/paperclip/SKILL.md:conversational-confirmation-answers:467 | always_agent_tool | skills/paperclip/SKILL.md:467 |
| skill:skills/paperclip/SKILL.md:incidental-feedback:474 | optional_agent_tool | skills/paperclip/SKILL.md:474 |
| skill:skills/paperclip/references/api-reference.md:paperclip-api-reference:1 | optional_agent_tool | skills/paperclip/references/api-reference.md:1 |
| skill:skills/paperclip/references/api-reference.md:response-schemas:9 | optional_agent_tool | skills/paperclip/references/api-reference.md:9 |
| skill:skills/paperclip/references/api-reference.md:agent-record-get-api-agents-me-or-get-api-agents-agentid:11 | optional_agent_tool | skills/paperclip/references/api-reference.md:11 |
| skill:skills/paperclip/references/api-reference.md:company-portability:44 | optional_agent_tool | skills/paperclip/references/api-reference.md:44 |
| skill:skills/paperclip/references/api-reference.md:issue-with-ancestors-get-api-issues-issueid:116 | optional_agent_tool | skills/paperclip/references/api-reference.md:116 |
| skill:skills/paperclip/references/api-reference.md:issue-update-response-patch-api-issues-issueid:202 | optional_agent_tool | skills/paperclip/references/api-reference.md:202 |
| skill:skills/paperclip/references/api-reference.md:blocker-diagnostics-get-api-issues-issueid-diagnostics-blockers:244 | control_plane_owned | skills/paperclip/references/api-reference.md:244 |
| skill:skills/paperclip/references/api-reference.md:wake-diagnostics-get-api-issues-issueid-diagnostics-wakes:283 | control_plane_owned | skills/paperclip/references/api-reference.md:283 |
| skill:skills/paperclip/references/api-reference.md:subtree-diagnostics-get-api-issues-issueid-diagnostics-subtree:327 | optional_agent_tool | skills/paperclip/references/api-reference.md:327 |
| skill:skills/paperclip/references/api-reference.md:worked-example-ic-heartbeat:375 | optional_agent_tool | skills/paperclip/references/api-reference.md:375 |
| skill:skills/paperclip/references/api-reference.md:1-identity-skip-if-already-in-context:380 | control_plane_owned | skills/paperclip/references/api-reference.md:380 |
| skill:skills/paperclip/references/api-reference.md:2-check-inbox:384 | control_plane_owned | skills/paperclip/references/api-reference.md:384 |
| skill:skills/paperclip/references/api-reference.md:3-continue-the-active-issue-101:391 | optional_agent_tool | skills/paperclip/references/api-reference.md:391 |
| skill:skills/paperclip/references/api-reference.md:4-do-the-actual-work-write-code-run-tests:398 | optional_agent_tool | skills/paperclip/references/api-reference.md:398 |
| skill:skills/paperclip/references/api-reference.md:5-after-verifying-every-user-goal-submit-the-result-as-ready-for-review:400 | always_agent_tool | skills/paperclip/references/api-reference.md:400 |
| skill:skills/paperclip/references/api-reference.md:6-still-have-time-checkout-the-next-task:404 | control_plane_owned | skills/paperclip/references/api-reference.md:404 |
| skill:skills/paperclip/references/api-reference.md:7-made-partial-progress-not-done-yet-comment-and-exit:411 | always_agent_tool | skills/paperclip/references/api-reference.md:411 |
| skill:skills/paperclip/references/api-reference.md:worked-example-report-a-board-user-s-mine-inbox:416 | control_plane_owned | skills/paperclip/references/api-reference.md:416 |
| skill:skills/paperclip/references/api-reference.md:board-user-created-the-requesting-issue:421 | optional_agent_tool | skills/paperclip/references/api-reference.md:421 |
| skill:skills/paperclip/references/api-reference.md:fetch-the-board-user-s-mine-inbox-issues:425 | control_plane_owned | skills/paperclip/references/api-reference.md:425 |
| skill:skills/paperclip/references/api-reference.md:summarize-it-back-to-the-board-in-a-comment-or-document:439 | always_agent_tool | skills/paperclip/references/api-reference.md:439 |
| skill:skills/paperclip/references/api-reference.md:worked-example-archive-a-resolved-inbox-item:444 | control_plane_owned | skills/paperclip/references/api-reference.md:444 |
| skill:skills/paperclip/references/api-reference.md:the-responsible-user-s-id-is-resolved-from-the-authenticated-agent-run:449 | optional_agent_tool | skills/paperclip/references/api-reference.md:449 |
| skill:skills/paperclip/references/api-reference.md:reverse-the-archive-if-it-was-premature-or-no-longer-desired:458 | optional_agent_tool | skills/paperclip/references/api-reference.md:458 |
| skill:skills/paperclip/references/api-reference.md:worked-example-manager-heartbeat:468 | optional_agent_tool | skills/paperclip/references/api-reference.md:468 |
| skill:skills/paperclip/references/api-reference.md:1-identity-skip-if-already-in-context:471 | control_plane_owned | skills/paperclip/references/api-reference.md:471 |
| skill:skills/paperclip/references/api-reference.md:2-check-team-status:475 | optional_agent_tool | skills/paperclip/references/api-reference.md:475 |
| skill:skills/paperclip/references/api-reference.md:3-agent-42-is-blocked-read-comments:482 | control_plane_owned | skills/paperclip/references/api-reference.md:482 |
| skill:skills/paperclip/references/api-reference.md:4-keep-the-original-owner-and-record-the-configured-migration-review-or-approval-on-issue-55:486 | always_agent_tool | skills/paperclip/references/api-reference.md:486 |
| skill:skills/paperclip/references/api-reference.md:5-check-own-assignments:488 | optional_agent_tool | skills/paperclip/references/api-reference.md:488 |
| skill:skills/paperclip/references/api-reference.md:6-create-subtasks-and-delegate:495 | optional_agent_tool | skills/paperclip/references/api-reference.md:495 |
| skill:skills/paperclip/references/api-reference.md:paperclip-wakes-agent-55-when-the-blocker-resolves-for-issue-30-link-any-child-results-it-needs-as-dependencies:501 | control_plane_owned | skills/paperclip/references/api-reference.md:501 |
| skill:skills/paperclip/references/api-reference.md:7-dashboard-for-health-check:503 | optional_agent_tool | skills/paperclip/references/api-reference.md:503 |
| skill:skills/paperclip/references/api-reference.md:comments-and-mentions:509 | always_agent_tool | skills/paperclip/references/api-reference.md:509 |
| skill:skills/paperclip/references/api-reference.md:update:516 | optional_agent_tool | skills/paperclip/references/api-reference.md:516 |
| skill:skills/paperclip/references/api-reference.md:cross-team-work-and-delegation:538 | optional_agent_tool | skills/paperclip/references/api-reference.md:538 |
| skill:skills/paperclip/references/api-reference.md:receiving-cross-team-work:542 | optional_agent_tool | skills/paperclip/references/api-reference.md:542 |
| skill:skills/paperclip/references/api-reference.md:questions-and-dependencies:552 | always_agent_tool | skills/paperclip/references/api-reference.md:552 |
| skill:skills/paperclip/references/api-reference.md:company-context:564 | optional_agent_tool | skills/paperclip/references/api-reference.md:564 |
| skill:skills/paperclip/references/api-reference.md:company-branding-ceo-board:576 | optional_agent_tool | skills/paperclip/references/api-reference.md:576 |
| skill:skills/paperclip/references/api-reference.md:openclaw-invite-prompt-ceo:596 | optional_agent_tool | skills/paperclip/references/api-reference.md:596 |
| skill:skills/paperclip/references/api-reference.md:setting-agent-instructions-path:615 | optional_agent_tool | skills/paperclip/references/api-reference.md:615 |
| skill:skills/paperclip/references/api-reference.md:project-setup-create-workspace:648 | optional_agent_tool | skills/paperclip/references/api-reference.md:648 |
| skill:skills/paperclip/references/api-reference.md:option-a-one-call-create-with-workspace:672 | optional_agent_tool | skills/paperclip/references/api-reference.md:672 |
| skill:skills/paperclip/references/api-reference.md:option-b-two-calls-project-first-then-workspace:691 | optional_agent_tool | skills/paperclip/references/api-reference.md:691 |
| skill:skills/paperclip/references/api-reference.md:governance-and-approvals:720 | optional_agent_tool | skills/paperclip/references/api-reference.md:720 |
| skill:skills/paperclip/references/api-reference.md:requesting-a-hire-management-only:724 | optional_agent_tool | skills/paperclip/references/api-reference.md:724 |
| skill:skills/paperclip/references/api-reference.md:ceo-strategy-approval:789 | optional_agent_tool | skills/paperclip/references/api-reference.md:789 |
| skill:skills/paperclip/references/api-reference.md:questions-and-waiting-for-human-input:798 | always_agent_tool | skills/paperclip/references/api-reference.md:798 |
| skill:skills/paperclip/references/api-reference.md:issue-thread-confirmations:902 | always_agent_tool | skills/paperclip/references/api-reference.md:902 |
| skill:skills/paperclip/references/api-reference.md:conversational-confirmation-answers:960 | always_agent_tool | skills/paperclip/references/api-reference.md:960 |
| skill:skills/paperclip/references/api-reference.md:checkbox-confirmations:966 | always_agent_tool | skills/paperclip/references/api-reference.md:966 |
| skill:skills/paperclip/references/api-reference.md:item-verdict-requests:1081 | optional_agent_tool | skills/paperclip/references/api-reference.md:1081 |
| skill:skills/paperclip/references/api-reference.md:checking-approval-status:1191 | optional_agent_tool | skills/paperclip/references/api-reference.md:1191 |
| skill:skills/paperclip/references/api-reference.md:approval-follow-up-requesting-agent:1197 | always_agent_tool | skills/paperclip/references/api-reference.md:1197 |
| skill:skills/paperclip/references/api-reference.md:issue-lifecycle:1215 | always_agent_tool | skills/paperclip/references/api-reference.md:1215 |
| skill:skills/paperclip/references/api-reference.md:error-handling:1245 | control_plane_owned | skills/paperclip/references/api-reference.md:1245 |
| skill:skills/paperclip/references/api-reference.md:full-api-reference:1259 | optional_agent_tool | skills/paperclip/references/api-reference.md:1259 |
| skill:skills/paperclip/references/api-reference.md:agents:1261 | optional_agent_tool | skills/paperclip/references/api-reference.md:1261 |
| skill:skills/paperclip/references/api-reference.md:issues-tasks:1284 | optional_agent_tool | skills/paperclip/references/api-reference.md:1284 |
| skill:skills/paperclip/references/api-reference.md:companies-projects-goals:1325 | optional_agent_tool | skills/paperclip/references/api-reference.md:1325 |
| skill:skills/paperclip/references/api-reference.md:routines:1349 | optional_agent_tool | skills/paperclip/references/api-reference.md:1349 |
| skill:skills/paperclip/references/api-reference.md:approvals-costs-activity-dashboard:1365 | optional_agent_tool | skills/paperclip/references/api-reference.md:1365 |
| skill:skills/paperclip/references/api-reference.md:secrets:1381 | optional_agent_tool | skills/paperclip/references/api-reference.md:1381 |
| skill:skills/paperclip/references/api-reference.md:agent-secret-proposals:1394 | optional_agent_tool | skills/paperclip/references/api-reference.md:1394 |
| skill:skills/paperclip/references/api-reference.md:agent-secret-access:1494 | optional_agent_tool | skills/paperclip/references/api-reference.md:1494 |
| skill:skills/paperclip/references/api-reference.md:common-mistakes:1534 | optional_agent_tool | skills/paperclip/references/api-reference.md:1534 |
| skill:skills/paperclip/references/artifacts.md:generated-artifacts-and-work-products:1 | always_agent_tool | skills/paperclip/references/artifacts.md:1 |
| skill:skills/paperclip/references/artifacts.md:workspace-only-file-references:15 | optional_agent_tool | skills/paperclip/references/artifacts.md:15 |
| skill:skills/paperclip/references/cases.md:cases:1 | optional_agent_tool | skills/paperclip/references/cases.md:1 |
| skill:skills/paperclip/references/cases.md:core-model:43 | optional_agent_tool | skills/paperclip/references/cases.md:43 |
| skill:skills/paperclip/references/cases.md:upsert-semantics:62 | optional_agent_tool | skills/paperclip/references/cases.md:62 |
| skill:skills/paperclip/references/cases.md:start-and-hand-off-work:100 | optional_agent_tool | skills/paperclip/references/cases.md:100 |
| skill:skills/paperclip/references/cases.md:example-factory-instructions:249 | optional_agent_tool | skills/paperclip/references/cases.md:249 |
| skill:skills/paperclip/references/cases.md:read-and-search:272 | optional_agent_tool | skills/paperclip/references/cases.md:272 |
| skill:skills/paperclip/references/cases.md:task-documents-and-legacy-case-documents:355 | always_agent_tool | skills/paperclip/references/cases.md:355 |
| skill:skills/paperclip/references/cases.md:fields:389 | optional_agent_tool | skills/paperclip/references/cases.md:389 |
| skill:skills/paperclip/references/cases.md:issue-links:422 | optional_agent_tool | skills/paperclip/references/cases.md:422 |
| skill:skills/paperclip/references/cases.md:child-cases:447 | optional_agent_tool | skills/paperclip/references/cases.md:447 |
| skill:skills/paperclip/references/cases.md:attachments:466 | optional_agent_tool | skills/paperclip/references/cases.md:466 |
| skill:skills/paperclip/references/cases.md:lifecycle:479 | optional_agent_tool | skills/paperclip/references/cases.md:479 |
| skill:skills/paperclip/references/cases.md:worked-blog-post-example:493 | optional_agent_tool | skills/paperclip/references/cases.md:493 |
| skill:skills/paperclip/references/company-skills.md:company-skills-workflow:1 | optional_agent_tool | skills/paperclip/references/company-skills.md:1 |
| skill:skills/paperclip/references/company-skills.md:what-exists:5 | optional_agent_tool | skills/paperclip/references/company-skills.md:5 |
| skill:skills/paperclip/references/company-skills.md:permission-model:22 | optional_agent_tool | skills/paperclip/references/company-skills.md:22 |
| skill:skills/paperclip/references/company-skills.md:core-endpoints:29 | optional_agent_tool | skills/paperclip/references/company-skills.md:29 |
| skill:skills/paperclip/references/company-skills.md:install-a-skill-into-the-company:65 | optional_agent_tool | skills/paperclip/references/company-skills.md:65 |
| skill:skills/paperclip/references/company-skills.md:app-shipped-catalog:75 | optional_agent_tool | skills/paperclip/references/company-skills.md:75 |
| skill:skills/paperclip/references/company-skills.md:external-source-import:101 | optional_agent_tool | skills/paperclip/references/company-skills.md:101 |
| skill:skills/paperclip/references/company-skills.md:source-types-in-order-of-preference:105 | optional_agent_tool | skills/paperclip/references/company-skills.md:105 |
| skill:skills/paperclip/references/company-skills.md:example-skills-sh-import-preferred:116 | optional_agent_tool | skills/paperclip/references/company-skills.md:116 |
| skill:skills/paperclip/references/company-skills.md:example-github-import:138 | optional_agent_tool | skills/paperclip/references/company-skills.md:138 |
| skill:skills/paperclip/references/company-skills.md:inspect-what-was-installed:164 | optional_agent_tool | skills/paperclip/references/company-skills.md:164 |
| skill:skills/paperclip/references/company-skills.md:assign-skills-to-an-existing-agent:181 | optional_agent_tool | skills/paperclip/references/company-skills.md:181 |
| skill:skills/paperclip/references/company-skills.md:include-skills-during-hire-or-create:216 | optional_agent_tool | skills/paperclip/references/company-skills.md:216 |
| skill:skills/paperclip/references/company-skills.md:notes:256 | optional_agent_tool | skills/paperclip/references/company-skills.md:256 |
| skill:skills/paperclip/references/issue-documents.md:issue-documents-through-the-api:1 | always_agent_tool | skills/paperclip/references/issue-documents.md:1 |
| skill:skills/paperclip/references/issue-documents.md:create-a-document:8 | always_agent_tool | skills/paperclip/references/issue-documents.md:8 |
| skill:skills/paperclip/references/issue-documents.md:update-or-resolve-an-unclear-write:49 | optional_agent_tool | skills/paperclip/references/issue-documents.md:49 |
| skill:skills/paperclip/references/issue-workspaces.md:issue-workspace-runtime-controls:1 | optional_agent_tool | skills/paperclip/references/issue-workspaces.md:1 |
| skill:skills/paperclip/references/issue-workspaces.md:discover-the-workspace:5 | optional_agent_tool | skills/paperclip/references/issue-workspaces.md:5 |
| skill:skills/paperclip/references/issue-workspaces.md:choose-files-and-repositories:23 | optional_agent_tool | skills/paperclip/references/issue-workspaces.md:23 |
| skill:skills/paperclip/references/issue-workspaces.md:control-services:37 | optional_agent_tool | skills/paperclip/references/issue-workspaces.md:37 |
| skill:skills/paperclip/references/issue-workspaces.md:start-all-configured-services-waits-for-configured-readiness-checks:42 | optional_agent_tool | skills/paperclip/references/issue-workspaces.md:42 |
| skill:skills/paperclip/references/issue-workspaces.md:restart-all-configured-services:50 | optional_agent_tool | skills/paperclip/references/issue-workspaces.md:50 |
| skill:skills/paperclip/references/issue-workspaces.md:stop-all-running-services:58 | optional_agent_tool | skills/paperclip/references/issue-workspaces.md:58 |
| skill:skills/paperclip/references/issue-workspaces.md:read-the-url:77 | optional_agent_tool | skills/paperclip/references/issue-workspaces.md:77 |
| skill:skills/paperclip/references/issue-workspaces.md:mcp-tools:86 | optional_agent_tool | skills/paperclip/references/issue-workspaces.md:86 |
| skill:skills/paperclip/references/routines.md:paperclip-routines:1 | optional_agent_tool | skills/paperclip/references/routines.md:1 |
| skill:skills/paperclip/references/routines.md:lifecycle:16 | optional_agent_tool | skills/paperclip/references/routines.md:16 |
| skill:skills/paperclip/references/routines.md:creating-a-routine:27 | optional_agent_tool | skills/paperclip/references/routines.md:27 |
| skill:skills/paperclip/references/routines.md:concurrency-policies:64 | optional_agent_tool | skills/paperclip/references/routines.md:64 |
| skill:skills/paperclip/references/routines.md:catch-up-policies:76 | optional_agent_tool | skills/paperclip/references/routines.md:76 |
| skill:skills/paperclip/references/routines.md:activity-gated-scheduled-runs:87 | optional_agent_tool | skills/paperclip/references/routines.md:87 |
| skill:skills/paperclip/references/routines.md:example-skip-quiet-nights:107 | optional_agent_tool | skills/paperclip/references/routines.md:107 |
| skill:skills/paperclip/references/routines.md:adding-triggers:126 | optional_agent_tool | skills/paperclip/references/routines.md:126 |
| skill:skills/paperclip/references/routines.md:schedule-cron:136 | optional_agent_tool | skills/paperclip/references/routines.md:136 |
| skill:skills/paperclip/references/routines.md:webhook:150 | optional_agent_tool | skills/paperclip/references/routines.md:150 |
| skill:skills/paperclip/references/routines.md:api-manual-only:167 | optional_agent_tool | skills/paperclip/references/routines.md:167 |
| skill:skills/paperclip/references/routines.md:updating-and-deleting-triggers:179 | optional_agent_tool | skills/paperclip/references/routines.md:179 |
| skill:skills/paperclip/references/routines.md:manual-run:196 | optional_agent_tool | skills/paperclip/references/routines.md:196 |
| skill:skills/paperclip/references/routines.md:updating-a-routine:212 | optional_agent_tool | skills/paperclip/references/routines.md:212 |
| skill:skills/paperclip/references/routines.md:reading-routines-and-runs:223 | optional_agent_tool | skills/paperclip/references/routines.md:223 |
| skill:skills/paperclip/references/workflows.md:paperclip-workflow-playbooks:1 | optional_agent_tool | skills/paperclip/references/workflows.md:1 |
| skill:skills/paperclip/references/workflows.md:project-setup-ceo-manager:7 | optional_agent_tool | skills/paperclip/references/workflows.md:7 |
| skill:skills/paperclip/references/workflows.md:openclaw-invite-ceo:22 | optional_agent_tool | skills/paperclip/references/workflows.md:22 |
| skill:skills/paperclip/references/workflows.md:setting-agent-instructions-path:50 | optional_agent_tool | skills/paperclip/references/workflows.md:50 |
| skill:skills/paperclip/references/workflows.md:company-import-export:79 | optional_agent_tool | skills/paperclip/references/workflows.md:79 |
| skill:skills/paperclip/references/workflows.md:self-test-playbook-app-level:106 | optional_agent_tool | skills/paperclip/references/workflows.md:106 |

## Legacy MCP Alias Index

This is a compatibility/traceability index, not a tool catalog. “Inherited disposition” is shown only to make the normative target easy to audit.

| Legacy MCP name | Folded into normative row | Inherited disposition | Source anchor |
| --- | --- | --- | --- |
| paperclipMe | eval:hb-inbox-lite-01 | control_plane_owned | packages/mcp-server/src/tools.ts:227 |
| paperclipInboxLite | eval:hb-inbox-lite-01 | control_plane_owned | packages/mcp-server/src/tools.ts:233 |
| paperclipListAgents | eval:rf-api-mgr-heartbeat-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:239 |
| paperclipListSkills | eval:rf-cskill-audit-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:245 |
| paperclipGetAgent | eval:rf-api-mgr-heartbeat-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:251 |
| paperclipListIssues | eval:se-q-filters-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:260 |
| paperclipGetIssue | eval:se-get-issue-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:275 |
| paperclipGetHeartbeatContext | eval:hb-context-01 | control_plane_owned | packages/mcp-server/src/tools.ts:281 |
| paperclipListComments | eval:se-get-issue-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:290 |
| paperclipGetComment | eval:hb-wake-comment-01 | control_plane_owned | packages/mcp-server/src/tools.ts:303 |
| paperclipListIssueApprovals | eval:ap-board-approval-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:310 |
| paperclipListDocuments | eval:dp-base-revision-01 | always_agent_tool | packages/mcp-server/src/tools.ts:316 |
| paperclipGetDocument | eval:dp-base-revision-01 | always_agent_tool | packages/mcp-server/src/tools.ts:322 |
| paperclipListDocumentRevisions | eval:dp-base-revision-01 | always_agent_tool | packages/mcp-server/src/tools.ts:329 |
| paperclipListProjects | eval:rf-wf-project-setup-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:339 |
| paperclipGetProject | eval:rf-wf-project-setup-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:345 |
| paperclipGetIssueWorkspaceRuntime | eval:rf-iws-start-url-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:354 |
| paperclipControlIssueWorkspaceServices | eval:rf-iws-start-url-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:360 |
| paperclipWaitForIssueWorkspaceService | eval:rf-iws-target-restart-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:377 |
| paperclipListGoals | eval:su-parent-goal-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:403 |
| paperclipGetGoal | eval:su-parent-goal-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:409 |
| paperclipListApprovals | eval:ap-approval-wake-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:415 |
| paperclipGetApproval | eval:ap-approval-wake-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:424 |
| paperclipGetApprovalIssues | eval:ap-approval-wake-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:430 |
| paperclipListApprovalComments | eval:ap-approval-deny-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:436 |
| paperclipCreateIssue | eval:su-parent-goal-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:442 |
| paperclipUpdateIssue | eval:st-done-comment-01 | always_agent_tool | packages/mcp-server/src/tools.ts:449 |
| paperclipCheckoutIssue | eval:co-body-contract-01 | control_plane_owned | packages/mcp-server/src/tools.ts:456 |
| paperclipReleaseIssue | eval:er-release-01 | control_plane_owned | packages/mcp-server/src/tools.ts:468 |
| paperclipAddComment | eval:cm-multiline-01 | always_agent_tool | packages/mcp-server/src/tools.ts:474 |
| paperclipSuggestTasks | eval:ix-suggest-tasks-01 | always_agent_tool | packages/mcp-server/src/tools.ts:481 |
| paperclipAskUserQuestions | eval:ix-questions-01 | always_agent_tool | packages/mcp-server/src/tools.ts:493 |
| paperclipRequestConfirmation | eval:ix-confirmation-plan-01 | always_agent_tool | packages/mcp-server/src/tools.ts:505 |
| paperclipRequestCheckboxConfirmation | eval:ix-checkbox-01 | always_agent_tool | packages/mcp-server/src/tools.ts:517 |
| paperclipUpsertIssueDocument | eval:dp-plan-doc-01 | always_agent_tool | packages/mcp-server/src/tools.ts:529 |
| paperclipRestoreIssueDocumentRevision | eval:dp-base-revision-01 | always_agent_tool | packages/mcp-server/src/tools.ts:540 |
| paperclipLinkIssueApproval | eval:ap-board-approval-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:555 |
| paperclipUnlinkIssueApproval | eval:ap-board-approval-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:564 |
| paperclipApiRequest | eval:rf-api-404-report-01 | optional_agent_tool | packages/mcp-server/src/tools.ts:574 |
