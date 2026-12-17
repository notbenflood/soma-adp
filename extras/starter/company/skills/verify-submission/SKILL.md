---
name: "verify-submission"
slug: "verify-submission"
key: "soma-adp/starter/verify-submission"
description: "Inspect the exact artifact and acceptance evidence for the current Worker submission before deciding a verdict."
---

# Verify a submission

## Inputs

Issued assignment, governing plan, current submission activity and status version, artifact revision, check outputs and relevant accepted baseline.

## Method

1. Read the current submission and its immutable handoff. Resolve each evidence link to the actual artifact revision. Treat a wrong revision or missing reference as an evidence gap.
2. Inspect material checks against the issued brief and relevant prior behavior. A green exit with zero discovered tests or assertions fails a required test criterion. Check the actual run, fixture, assertion count and output when the claim matters.
3. Record each check as passed, failed or not run with exact evidence and environment. Include independent reproduction when needed. Save candidate findings against the reviewed submission for the accountable verdict.

## Record

Per-check verified observations bound to the exact submission and artifact revision.

## Bench case

One claimed green check discovered zero tests. Another check ran on an earlier artifact revision. Both findings block acceptance until corrected.

Apply the authority and scope in the active Manager instructions.
