---
name: "wait-next-checkpoint"
slug: "wait-next-checkpoint"
key: "soma-adp/starter/wait-next-checkpoint"
description: "End the turn when no authorized action is ready and real native continuation is already established."
---

# Wait for the next checkpoint

## Inputs

Current task status, relevant readiness, pending question or approval, active or queued work and expected native checkpoint.

## Method

1. Confirm there is no eligible independent action. Verify the durable event, pending interaction or active or queued work that owns continuation.
2. Keep passive notes on the originating task. Preserve only the existing qualifying parent checkpoints, genuine entry into Ready for Review or Blocked.
3. End the turn and rely on the native continuation. Review the exact current record when the next qualifying event arrives.

## Record

One clean turn exit with the current native continuation intact.

## Bench case

A child enters Ready for Review as the Manager ends the turn. The durable event delivers once and passive activity produces zero additional wakes.

Apply the authority and scope in the active Manager instructions.
