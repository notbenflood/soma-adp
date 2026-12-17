---
name: "release-worker-turn"
slug: "release-worker-turn"
key: "soma-adp/starter/release-worker-turn"
description: "Release an authorized continuation only when native readiness permits it and an equivalent turn is neither active nor queued."
---

# Release the next Worker turn

## Inputs

Current issue and owner, exact continuation intent, native readiness and interaction state, workspace finalization, and observed queue or durable wake receipt.

## Method

1. Read the current native **Can start** result and queue state. Verify the issued brief, prior verdict or correction, and selected session when relevant. If eligibility was lost after a turn was queued, hold the launch and retain its receipt. Reserve already queued or already running for an eligible continuation.
2. Reuse an accepted or pending native wake from assignment, correction, or dependency release. If the same continuation is already queued or active, record that link and end this action.
3. Use the existing authorized continuation only when a real release is still needed. Keep its request identity stable. Read back the receipt. After interruption, recover the known intent before requesting another.

## Record

One verified native release or an existing continuation receipt with zero additional starts.

## Bench case

An equivalent correction turn is queued before the Manager resumes. The Manager records that queue entry and creates no duplicate.

Apply the authority and scope in the active Manager instructions.
