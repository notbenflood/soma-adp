---
name: "agent-identity"
slug: "agent-identity"
key: "soma-adp/starter/agent-identity"
description: "Design and review agent identities, scoped credentials, delegated authority, and verifiable trust evidence."
---

# Agent identity and trust

Map the initiator, acting agent, tool and service across each trust boundary. Identify which system authenticates each identity, which authority approves actions, and where the actor's scope expires. Treat identity, authorization and delegation as separate verifiable checks.

Prefer existing workload identity, short-lived scoped credentials, documented revocation and rotation. Verify that expired, revoked, mismatched and overbroad delegations fail safely using controlled fixtures. Keep a trace of the initiating and acting identities, authority, permitted resource and decision. Exclude credential material from logs.

Deliver a trust-boundary diagram or concise mapping, the checks and their evidence, plus remaining gaps and owners. Use established approval and credential processes for any live changes.
