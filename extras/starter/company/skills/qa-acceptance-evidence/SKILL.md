---
name: "qa-acceptance-evidence"
slug: "qa-acceptance-evidence"
key: "soma-adp/starter/qa-acceptance-evidence"
description: "Verify a feature against its acceptance criteria and collect reproducible evidence. Use for independent QA, visual and responsive review, browser workflows, and release acceptance."
---

# QA acceptance and evidence

- Start with the requested behavior, supported devices or environments, and the revision actually under test. Record enough context to reproduce the result. Use representative data and keep testing isolated from live business records.
- Exercise the real user flow, including relevant errors, empty states, and recovery. For browser changes, verify the interactions and viewport sizes affected by the change. Check keyboard navigation or screen reader behavior where it is part of the acceptance criteria.
- Every claim needs evidence suited to it: screenshots for appearance, assertions or recorded outcomes for behavior. Review the captured result. Compare what is built with what was specified. Include reproduction steps, expected and actual behavior, and the failed assertion or screenshot where relevant.
- Cross-check automated test outputs against the reported findings. Separate implementation defects from fixture, environment, and test failures. After a fix, rerun the failing path and neighboring paths that share the changed behavior.
- Report pass, fail, or blocked for each material criterion. Mark untested scope explicitly. Include the revision, environments, evidence links, and remaining blockers for the release decision.

Source: Paperclip Reality Checker and Evidence Collector managed instructions.

## Performance and test-result analysis

- Establish a baseline for the affected flow and use comparable data, settings, and environments. Choose the load, duration, and metrics that answer the risk. Report regressions with before/after evidence and relevant limits.
- Group failures by cause, isolate flaky tests and fixture failures, and identify the affected acceptance criteria. Keep raw results and a short release recommendation.

Source: Paperclip Performance Benchmarker and Test Results Analyzer instructions.
