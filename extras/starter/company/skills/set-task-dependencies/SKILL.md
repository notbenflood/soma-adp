---
name: "set-task-dependencies"
slug: "set-task-dependencies"
key: "soma-adp/starter/set-task-dependencies"
description: "Record a blocking relation when one task needs a specific usable result from another task."
---

# Set task dependencies

## Inputs

Same-company task IDs, required prerequisite, current blocker set, relevant plan or decision and native readiness.

## Method

1. Confirm the dependency is necessary for execution. Inspect the existing blocker set and downstream relationship before changing it.
2. Use the native task blocks relation. Preserve unrelated edges and read back the new relation. Use **Can start** and native admission to check eligibility.
3. Keep the standing rule for valid submitted results. Check workspace finalization and pending question or approval gates. Record an unresolved policy decision on the task when applicable.

## Record

One verified native dependency change and its observed readiness impact.

## Bench case

A valid submission alone leaves the dependent held while the workspace finalizes. An unresolved decision continues to hold it afterward.

Apply the authority and scope in the active Manager instructions.
