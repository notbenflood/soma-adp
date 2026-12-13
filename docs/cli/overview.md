---
title: CLI Overview
summary: CLI installation and setup
---

The Paperclip CLI handles instance setup, diagnostics, and control-plane operations.

## Usage

```sh
pnpm soma-adp --help
```

## Global Options

All commands support:

| Flag | Description |
|------|-------------|
| `--data-dir <path>` | Local Paperclip data root (isolates from `~/.paperclip`) |
| `--api-base <url>` | API base URL |
| `--api-key <token>` | API authentication token |
| `--context <path>` | Context file path |
| `--profile <name>` | Context profile name |
| `--json` | Output as JSON |

Company-scoped commands also accept `--company-id <id>`.

For clean local instances, pass `--data-dir` on the command you run:

```sh
npx soma-adp run --data-dir ./tmp/paperclip-dev
```

## Context Profiles

Store defaults to avoid repeating flags:

```sh
# Set defaults
npx soma-adp context set --api-base http://localhost:3100 --company-id <id>

# View current context
pnpm soma-adp context show

# List profiles
pnpm soma-adp context list

# Switch profile
npx soma-adp context use default
```

To avoid storing secrets in context, use an env var:

```sh
npx soma-adp context set --api-key-env-var-name PAPERCLIP_API_KEY
export PAPERCLIP_API_KEY=...
```

Secret operations are available under `soma-adp secrets`:

```sh
npx soma-adp secrets declarations --company-id <company-id> --kind secret
npx soma-adp secrets create --company-id <company-id> --name anthropic-api-key --value-env ANTHROPIC_API_KEY
npx soma-adp secrets link --company-id <company-id> --name prod-stripe-key --provider aws_secrets_manager --external-ref <provider-ref>
npx soma-adp secrets doctor --company-id <company-id>
npx soma-adp secrets migrate-inline-env --company-id <company-id> --apply
```

Context is stored at `~/.soma-adp/context.json`.

## Command Categories

The CLI has two categories:

1. **[Setup commands](/cli/setup-commands)** — instance bootstrap, diagnostics, configuration
2. **[Control-plane commands](/cli/control-plane-commands)** — issues, agents, approvals, activity
