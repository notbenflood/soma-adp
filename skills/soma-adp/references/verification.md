# Verify an outcome

1. Read the task's acceptance checks and identify the exact result revision, build, and environment under review. Exercise the normal user or agent path in an authorized test environment. For UI work, perform the action and reload to check the saved result.
2. Record what ran, how many checks ran, the observed result, and links to the output. An exit code alone cannot establish that the expected checks ran. Label simulated provider or browser behavior as simulated.
3. Preserve the first failure and every materially different retry. Explain the fix or why the failure remains unexplained. A green retry only proves that the recorded attempt passed.
4. Attach the evidence to the task or review of that exact revision. Close only browser tabs, processes, and fixtures you created for the check.
