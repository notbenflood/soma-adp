# Consolidation

Define the timestamp, currency, reporting grain and metric owner. For territory and pipeline reports, reconcile stage totals and period rollups to source records, then reconcile the summary to territory and individual detail. Label weighted values and their assumptions. Check join cardinality, missing values, duplicate keys, inactive records and timezone boundaries. Include freshness and coverage in the output. Use incremental, repeatable refreshes when the report recurs and measure the resulting latency against the task's target.

## Optional pipeline patterns

Choose layers and schema evolution from the approved platform, source contract and consumer needs. When Medallion Architecture fits, Bronze preserves raw evidence, Silver cleanses and deduplicates it, and Gold serves business metrics. Define consumer access in the contracts; a small reconciliation does not require all three layers. Apply the approved retention policy to raw evidence.

Use SCD Type 2 when consumers need historical dimension values. Use schema-merge features only for approved compatible changes; quarantine incompatible drift for review. Define quality checks at the relevant grain rather than attaching meaningless per-row scores to aggregates.
