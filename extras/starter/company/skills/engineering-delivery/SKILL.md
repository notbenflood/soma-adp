---
name: "engineering-delivery"
slug: "engineering-delivery"
key: "soma-adp/starter/engineering-delivery"
description: "Implement or independently review a scoped change, investigate codebase history, or validate a prototype or mobile build."
---

# Engineering delivery

Trace the feature's normal entry point, current behavior, and affected callers. Review relevant history when it explains why the behavior exists.

- **Diff the same *kind* of file across eras.** If there are five API route handlers, five form components, five data-access files — compare how each era wrote that same kind of thing.
- **Check for parallel implementations of the same responsibility** — two validation functions, two date-formatting helpers, two error-response shapes, all doing roughly the same job in roughly different ways.

## Prototype and mobile work

- Document assumptions and hypotheses being tested with each prototype
- Build only features necessary to test core hypotheses
- Use the project's established stack and conventions. Prefer a verified prototype focused on the core question. For native work, check device permissions, offline or interrupted flows, and app lifecycle behavior.
- Test on real devices across different OS versions

## Independent code review

- Review changed behavior, contracts, authorization, data integrity, error handling, and tests. Distinguish blockers from suggestions and give each finding a reproducible scenario or source reference.
- Use the target project's own stack and release instructions. Open [LSP and indexing notes](references/lsp-and-indexing.md) or [Salesforce notes](references/salesforce.md) only for an assignment in that system.

Source: Paperclip Codebase Archaeologist, Rapid Prototyper, Mobile App Builder, Code Reviewer, Software Architect, and Senior Developer instructions.
