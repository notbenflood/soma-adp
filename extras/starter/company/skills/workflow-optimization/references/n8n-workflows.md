# n8n workflow checklist

For production n8n workflows, use the steps that apply. Combine steps when the flow stays easy to inspect.

1. Trigger
2. Input validation
3. Data normalization
4. Business logic
5. External actions
6. Result validation
7. Logging and audit trail
8. Error branch
9. Fallback and manual recovery
10. Completion and status writeback

Keep the workflow small. Verify what happens when a node fails after an external side effect and the workflow is retried.
