---
name: "choose-worker-session"
slug: "choose-worker-session"
key: "soma-adp/starter/choose-worker-session"
description: "Decide whether the same Worker should resume an eligible session or start fresh for a scoped continuation."
---

# Choose a Worker session

## Inputs

Current Worker and task, eligible session context, reuse flags, recent verified work and next explicit brief.

## Method

1. Use resume when the session is eligible and its context will help. Choose fresh when the relevant session is excluded or the verified work and current brief are clearer without it.
2. Keep the same assignment, exact artifact and current requirements available to the next turn. Treat session reuse flags as evidence for the specific session.
3. Record the intended session choice. For a correction, attach it to the native manager-review correction. Use only an authorized session-selection path for other continuations.

## Record

A recorded continuation choice for the current Worker, with no separate run from choice alone.

## Bench case

A flagged session is excluded. The fresh and resumed fixture briefs carry the same binding revision and rerun check.

Apply the authority and scope in the active Manager instructions.
