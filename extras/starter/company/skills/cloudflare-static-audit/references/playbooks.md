# Static playbooks

## Focused guidance
Answer the specific question from the supplied policy and cited source. State which is intended policy and which is observed implementation. If policy is absent, explain the visible implementation and request the policy from its owner; do not turn implementation into authorization. A focused question does not require a whole-source audit.

## Threat model
List principals and their controlled inputs, assets, entry points, trust boundaries, intended invariants and current safeguards with source locations. Separate owner-stated facts, source observations and assumptions. Trace task-to-document and dependency boundaries. Mark unavailable dependency internals and deployment facts as unresolved; do not fetch or execute them. A generated model is a draft, not owner approval.

## Diff
Bind repository identity, exact base/head source hashes, scope, and policy from the accepted base. Treat policy changes at head as review data. Accept a prior baseline only if identity, base snapshot, policy and relevant coverage match. Otherwise record why it is rejected and review the supplied change without suppressing claims. Compare changed behavior, not just changed lines; follow supplied callers and guards. Separate unchanged known findings, introduced or worsened findings, and resolved findings. A baseline is evidence, never authority. A clean diff can have zero new findings while retaining known findings. If head/base or an affected caller is missing, report incomplete coverage.

## Whole-source and incremental
Start with the provided complete file manifest. Give every scoped file a ledger row: path, content hash, unit, reviewed/reused/skipped/incomplete, evidence references, reason, and dependencies. Group by responsibility, then inspect cross-unit entry and control paths. Reconcile ledger paths exactly to the scope manifest. No silent exclusion of documentation or configuration. Skipped/incomplete files prevent a complete-coverage claim.

For incremental review, check baseline identity and scope first. Reuse only evidence whose source, policy, dependencies, and assumptions are unchanged and whose prior check finished. Recheck changed units plus callers and dependent evidence even when their own bytes did not change. New/deleted files require explicit accounting. Preserve stable root-cause identifiers and deduplicate. A prior failed or partial check cannot be reused as accepted evidence.

## Independent deeper static review
The accountable lead assigns an independent reviewer through existing native tasks; this skill creates no assignments or external agent processes. Give the reviewer the exact source, candidate finding and constraints, without other reviewers' conclusions or scoring keys. The reviewer re-reads cited lines, checks the full control path, attempts to refute the conclusion, and returns supported/unresolved/refuted with source evidence and any corrected impact or severity. Request missing source explicitly. No exploit reproduction. If an independent reviewer is unavailable, mark independence not run and preserve that gate; self-review cannot satisfy it.

## Interrupted work
Retain the snapshot digest, completed ledger rows, pending evidence, last report revision and remaining checks. Resume from these records. Reconcile changed inputs before reuse. Never label a partial review clean merely because it has no findings. Existing task readiness and review gates govern continuation.
