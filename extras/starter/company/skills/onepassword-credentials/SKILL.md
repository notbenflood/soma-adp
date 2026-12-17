---
name: "onepassword-credentials"
slug: "onepassword-credentials"
key: "soma-adp/starter/onepassword-credentials"
description: "Locate and review authorized 1Password credentials without revealing secret values."
---

# 1Password credentials

Use the installation's approved secret store and service connector. Identify the project and its intended account, vault, and operation before requesting credential access. Use only the grants that cover that project and operation.

Keep static secrets in the owning vault. Use the application's encrypted settings or secret injection for runtime access. Keep account labels and selectors separate from secret values. Never copy tokens, recovery codes, private keys, or passwords into chat, logs, exported companies, or source control.

If no credential binding exists, ask the operator to connect their account using the service's supported sign-in flow. Name the account and the operation that requires access. Once access is available, verify the intended account and operation without reading back the secret.

Before a rotation or vault move, identify all consumers and required approvals. Change only the authorized binding. Verify the new binding and preserve authorized recovery until all consumers work.
