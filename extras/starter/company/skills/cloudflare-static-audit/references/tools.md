# Tool requirements and bounds

This skill grants no permissions. Inspect the actual target session inventory and policy, not a role title or configured list. Native artifact/task operations retain their own company and task boundaries.

| Operation | Use and valid input | Side effects and output | Missing access |
| --- | --- | --- | --- |
| Supplied-text review | Numbered fictional source blocks, explicit manifest and revision | No tool calls needed; source citations and report text | Record missing blocks; no filesystem substitution |
| Scoped file read/search | Only allowlisted regular files in an enforced read-only snapshot | Reads source; returns bytes/lines; never follows links out of scope | Use supplied text; record enforcement gap |
| Findings validator | `node scripts/validate-findings.cjs --repo <approved-snapshot> <task-output>/findings.json` | Reads adjacent trusted schema, input and cited source files; stdout/stderr and exit 0 valid/1 invalid; no writes, subprocesses or network | Text-only reviewer supplies JSON for authorized owner to validate offline; mark not run |
| Report write | New task-owned output path outside source | Writes Markdown, JSON, SARIF and ledger | Return text for native document storage |
| Native artifact submission | Current task/company, exact approved artifact bytes | Stores artifact and work product, then native review checkpoint | Save proposed result and report missing action to Manager |

The copied validator is unchanged Cloudflare validate-findings.cjs, pinned in NOTICE. Its adjacent report-schema.json is our deliberately smaller static schema. It does not use upstream reproduction verdicts. No upstream formatter, gate, dependency scanner or launcher is included. Reads are bounded to 5 MiB input, depth 64 and 1,000 array items; source file limit 64 MiB. The schema is trusted package data. Its file read is not a sandbox: parent-directory symlinks and a mutable source tree still require runtime containment. Do not claim the validator enforces the session's permissions. Prefer immutable regular-file snapshots with no symlinks.

Retry deterministic validation errors only after correcting the report against evidence, never weakening the schema to pass. Do not execute malformed input. Retain failed output and corrected revision. For transient artifact failures, follow native bounded retry/idempotency handling and read the existing receipt before repeating a write. A digest-identical retry must not create another submission. Manual fallback owner: Engineering; preserve files for inspection. Do not auto-publish or run a watcher.
