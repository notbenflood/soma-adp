---
name: "return-correction"
slug: "return-correction"
key: "soma-adp/starter/return-correction"
description: "Return a correctable current Worker submission with the smallest specific change and evidence check that will resolve the failed criterion."
---

# Return a correction

## Inputs

Current submission activity ID and status version, failed or missing criterion, desired correction, rerun check and authorized session choice.

## Method

1. Write the precise correction and what the Worker must rerun. Preserve the existing approved brief and relevant verified work.
2. Read the current manager-review snapshot. Submit `return_for_correction` with `correction`, `checkToRerun`, `session` (`resume` or `fresh`), the exact submission activity ID and expected status version, and a stable request ID.
3. Read the correction receipt and the native In Progress transition. The correction creates its own durable continuation. Check for the recorded or already queued turn before any separate release.

## Record

One correction tied to the submission and one native continuation intent.

## Bench case

Return a zero-tests submission with the exact check and discovered-test requirement. Replaying the request produces no second correction turn.

Apply the authority and scope in the active Manager instructions.
