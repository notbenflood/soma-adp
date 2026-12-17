---
name: "flag-session-against-reuse"
slug: "flag-session-against-reuse"
key: "soma-adp/starter/flag-session-against-reuse"
description: "Exclude a specific provider session when concrete evidence makes it unsuitable for this task’s continuation."
---

# Flag a session against reuse

## Inputs

Current issue and status version, exact source run and session provenance, verified evidence revisions, scope and reason.

## Method

1. Verify the source run belongs to this task and Worker. Record expected and observed behavior and the exact evidence. Keep suspected causes labeled as such.
2. Use `POST /issues/:id/session-reuse-flags` with action `flag`, the source run, evidence revision IDs, expected status version and a stable request ID. Use the native clear action with the original flag and reason if a mistaken flag is later resolved.
3. Confirm the flag affects session reuse. If execution continues, give a suitable session the current verified brief through the separate continuation path.

## Record

One authorized session-reuse decision linked to the exact evidence and source.

## Bench case

Flag a session that repeatedly contradicted the artifact. The task verdict stays open and the next eligible continuation can choose fresh.

Apply the authority and scope in the active Manager instructions.
