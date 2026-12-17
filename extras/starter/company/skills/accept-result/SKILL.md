---
name: "accept-result"
slug: "accept-result"
key: "soma-adp/starter/accept-result"
description: "Record the accountable Manager’s verdict when the exact current Worker submission satisfies its material checks."
---

# Accept a result

## Inputs

Current submission activity ID and status version, artifact and evidence revisions, issued checks, accountable authority and active gates.

## Method

1. Review the immutable handoff and check observations. Confirm relevant accepted behavior was carried forward. Check current native authority, workspace finalization and pending questions or approvals.
2. Read `GET /issues/:id/manager-review`. Use its current submission activity ID and status version with action `accept` and a stable request ID. If the submission changed, verify the newer result before acting.
3. Confirm the acceptance receipt binds to the reviewed submission and its task is Complete. Observe native dependency effects before considering another turn.

## Record

One native acceptance and Complete transition for the exact reviewed submission.

## Bench case

A newer submission arrives while the old revision is being reviewed. No verdict is attached to the newer submission until it has its own verification.

Apply the authority and scope in the active Manager instructions.
