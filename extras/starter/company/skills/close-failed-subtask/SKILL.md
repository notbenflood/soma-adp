---
name: "close-failed-subtask"
slug: "close-failed-subtask"
key: "soma-adp/starter/close-failed-subtask"
description: "Close a Worker subtask as Failed when the accountable Manager determines that its attempt ended in failure."
---

# Close a failed subtask

## Inputs

Current scope and status version, applicable submission and evidence, Manager authority, reason and existing continuation state.

## Method

1. Review the current task and preserve the exact evidence and failed criteria. Use a correction for recoverable scoped gaps, and the native Cancelled disposition when work was intentionally stopped without a failure verdict.
2. Use `manager-review` action `fail` with the expected status version, applicable submission activity ID, reason and stable request ID.
3. Read back Failed and confirm evidence and ownership remain. Investigation uses its own action. A Failed result cannot satisfy a result dependency.

## Record

One explicit Failed terminal decision on the Worker task.

## Bench case

A late result arrives after Failed. It does not revive the task or release a result dependency.

Apply the authority and scope in the active Manager instructions.
