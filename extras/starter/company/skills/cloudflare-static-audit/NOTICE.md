# Attribution and adaptation

Derived from Cloudflare security-audit-skill, commit b76cf16b6b6b9d386f37ca15dbc8b4d292c9a7f6:
https://github.com/cloudflare/security-audit-skill/tree/b76cf16b6b6b9d386f37ca15dbc8b4d292c9a7f6

The upstream MIT notice is retained verbatim in LICENSE. scripts/validate-findings.cjs is copied unchanged from skills/security-audit/validate-findings.cjs (SHA-256 496e1b027ad79821be7f8c331b594a443955e930e2b151f70625f092dc0396df). Its fs, path and util imports, schema load, argument parsing, input/source reads, diagnostics and exit path were inspected. There are no network calls, child processes or file writes in that helper.

The Markdown playbooks are a the company adaptation of workflow selection, threat modeling, diff baseline checks, whole-source/incremental accounting and independent review concepts from SKILL.md, THREAT-MODEL.md, DIFF-REVIEW.md, UNIT-REVIEW.md and VALIDATION-AND-REPORTING.md. No upstream measured performance claims transfer to this candidate. The static-v1 schema is newly authored because upstream confirmed records require execution evidence, outside this pilot. Python jsonschema and direct Node ajv resolution were unavailable; an installed pnpm Ajv 8.20.0 was subsequently located for task-local SARIF verification; the inspected upstream validator supplies the needed schema and source-location checks without installing dependencies. A task-local consistency check tests the three report formats; it is not a new production orchestration tool.

Offensive orchestration, exploit development and exploit reproduction are inventory-only capabilities. No such instructions, launchers, benchmark fixtures or automation are packaged. This staged task workspace is the sole candidate source until approval. A later approved import must use the visible shared SSD engineering library and preserve native identity/version controls; this delivery neither publishes nor copies into the live library.
