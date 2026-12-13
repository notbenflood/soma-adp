---
title: Setup Commands
summary: Onboard, run, doctor, and configure
---

Instance setup and diagnostics commands.

## `soma-adp run`

One-command bootstrap and start:

```sh
pnpm soma-adp run
```

Does:

1. Auto-onboards if config is missing
2. Runs `soma-adp doctor` with repair enabled
3. Starts the server when checks pass

Choose a specific instance:

```sh
npx soma-adp run --instance dev
```

## `soma-adp onboard`

Interactive first-time setup:

```sh
pnpm soma-adp onboard
```

If Paperclip is already configured, rerunning `onboard` keeps the existing config in place. Use `soma-adp configure` to change settings on an existing install.

First prompt:

1. `Quickstart` (recommended): local defaults (embedded database, no LLM provider, local disk storage, default secrets)
2. `Advanced setup`: full interactive configuration

Start immediately after onboarding:

```sh
pnpm soma-adp onboard --run
```

Quickstart defaults + immediate start:

```sh
pnpm soma-adp onboard --yes
```

When onboarding starts Paperclip from an interactive terminal, it opens the
onboarding page in your browser once. Non-interactive terminals stay silent.
Suppress browser opening explicitly for headless or automated runs with either
environment variable:

```sh
SOMA_ADP_NO_BROWSER=1 pnpm soma-adp onboard --yes
SOMA_ADP_OPEN_ON_LISTEN=false pnpm soma-adp onboard --yes
```

On an existing install, `--yes` now preserves the current config and just starts Paperclip with that setup.

## `soma-adp doctor`

Health checks with optional auto-repair:

```sh
pnpm soma-adp doctor
pnpm soma-adp doctor --repair
```

Validates:

- Server configuration
- Database connectivity
- Secrets adapter configuration, including AWS Secrets Manager non-secret env
  config when selected
- Storage configuration
- Missing key files

## `soma-adp configure`

Update configuration sections:

```sh
pnpm soma-adp configure --section server
pnpm soma-adp configure --section secrets
pnpm soma-adp configure --section storage
```

`--section secrets` updates the deployment-level provider used as the fallback
for secrets that do not target a specific company vault. Per-company provider
vaults (named instances, default vault selection, multiple vaults per provider,
coming-soon GCP/Vault) live in the board UI under
`Company Settings → Secrets → Provider vaults` and the
`/api/companies/{companyId}/secret-provider-configs` API.

## `soma-adp env`

Show resolved environment configuration:

```sh
pnpm soma-adp env
```

This now includes bind-oriented deployment settings such as `SOMA_ADP_BIND` and `SOMA_ADP_BIND_HOST` when configured.

## `soma-adp allowed-hostname`

Allow a private hostname for authenticated/private mode:

```sh
npx soma-adp allowed-hostname my-tailscale-host
```

## Local Storage Paths

| Data | Default Path |
|------|-------------|
| Config | `~/.soma-adp/instances/default/config.json` |
| Database | `~/.soma-adp/instances/default/db` |
| Logs | `~/.soma-adp/instances/default/logs` |
| Storage | `~/.soma-adp/instances/default/data/storage` |
| Secrets key | `~/.soma-adp/instances/default/secrets/master.key` |

Override with:

```sh
SOMA_ADP_HOME=/custom/home SOMA_ADP_INSTANCE_ID=dev pnpm soma-adp run
```

Or pass `--data-dir` directly on any command:

```sh
npx soma-adp run --data-dir ./tmp/paperclip-dev
npx soma-adp doctor --data-dir ./tmp/paperclip-dev
```
