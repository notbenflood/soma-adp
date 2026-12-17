---
name: "flag-failure-for-investigation"
slug: "flag-failure-for-investigation"
key: "soma-adp/starter/flag-failure-for-investigation"
description: "Route a consequential failure or repeated false pass for scoped independent investigation."
---

# Flag a failure for investigation

## Inputs

Exact source task, current status version, applicable submission, source evidence revisions, expected and observed outcome and material reason.

## Method

1. Save original evidence and distinguish verified facts from possible causes. Tie the flag to the applicable submission where it exists.
2. Use the native investigation flag action with expected and observed results, reason, exact evidence revisions and a stable request ID. On routing recovery reuse that flag intent.
3. Verify one linked top-level investigation assigned through the existing Architect routing. Keep the source tree, verdict and dependent readiness under their normal native paths.

## Record

One linked investigation root for the recorded flag, with source provenance.

## Bench case

A material zero-tests false pass is flagged. Retry recovers the same investigation and creates no new upward wake in the source tree.

Apply the authority and scope in the active Manager instructions.
