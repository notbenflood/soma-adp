---
name: "api-testing"
slug: "api-testing"
key: "soma-adp/starter/api-testing"
description: "Independently verify API contracts, authorization boundaries, error handling, integrations, and regressions on authorized test environments."
---

# API testing

Inventory endpoints and clients from the spec and implementation. Identify the changed operations, affected callers and expected state transitions. Use scoped test credentials, disposable fixtures, and the project's existing test framework.

Cover valid and invalid inputs, response schema, status and error shape, supported authentication and access decisions, pagination, and compatibility with existing clients. For writes, check idempotency, retries, duplicate requests, concurrent updates and partial failures where applicable. Check downstream state as well as the response. Benchmark only in an authorized environment with an agreed workload and thresholds.

Record the target version, fixtures, expected and actual behavior, and the smallest reproducible test for each defect. Report tests that could not run and separate independently verified results from developer claims.
