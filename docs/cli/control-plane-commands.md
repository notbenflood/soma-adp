---
title: Control-Plane Commands
summary: Issue, agent, approval, and dashboard commands
---

Client-side commands for managing issues, agents, approvals, and more.

## Issue Commands

```sh
# List issues
npx soma-adp issue list [--status up_next,in_progress] [--assignee-agent-id <id>] [--match text]

# Get issue details
npx soma-adp issue get <issue-id-or-identifier>

# Create issue
npx soma-adp issue create --title "..." [--description "..."] [--status up_next] [--priority high]

# Update issue
npx soma-adp issue update <issue-id> [--status in_progress] [--comment "..."]

# Add comment
npx soma-adp issue comment <issue-id> --body "..." [--reopen]

# Checkout task
npx soma-adp issue checkout <issue-id> --agent-id <agent-id>

# Release task
npx soma-adp issue release <issue-id>
```

## Company Commands

```sh
npx soma-adp company list
npx soma-adp company get <company-id>
npx soma-adp company current [--company-id <company-id>]

# Export to portable folder package (writes manifest + markdown files)
npx soma-adp company export <company-id> --out ./exports/acme --include company,agents

# Preview import (no writes)
npx soma-adp company import \
  <owner>/<repo>/<path> \
  --target existing \
  --company-id <company-id> \
  --ref main \
  --collision rename \
  --dry-run

# Apply import
npx soma-adp company import \
  ./exports/acme \
  --target new \
  --new-company-name "Acme Imported" \
  --include company,agents
```

`company import` is unavailable against cloud-managed instances — the
server answers `403` with `code: "cloud_managed"`. Export remains available
there.

With agent authentication, use `company list` or `company current` to resolve
the scoped company. `company list` first tries the board-wide list; if that is
forbidden, it falls back to `--company-id`, `PAPERCLIP_COMPANY_ID`, context, or
`/api/agents/me` and returns only that scoped company. `company create` requires
board/instance-admin authentication because it is an instance-wide setup
command.

## Agent Commands

```sh
npx soma-adp agent list
npx soma-adp agent get <agent-id>
```

## Skills Commands

```sh
# Browse app-shipped catalog skills without changing company state
npx soma-adp skills browse [--kind bundled|optional] [--category software-development] [--query github]
npx soma-adp skills search "pull request" [--json]

# Inspect catalog metadata and file inventory before install
npx soma-adp skills inspect github-pr-workflow

# Install a catalog skill into the company skill library
# This does not attach the skill to any agent.
npx soma-adp skills install github-pr-workflow --company-id <company-id>
npx soma-adp skills install github-pr-workflow --as pr-flow --force --company-id <company-id>

# External sources still use import instead of catalog install
npx soma-adp skills import ./skills/my-skill --company-id <company-id>
npx soma-adp skills import owner/repo/path/to/skill --company-id <company-id>

# Attach desired company skills to an agent after install/import
npx soma-adp skills agent sync <agent-id> --skill github-pr-workflow --mode add --company-id <company-id>
```

## Approval Commands

```sh
# List approvals
npx soma-adp approval list [--status pending]

# Get approval
npx soma-adp approval get <approval-id>

# Create approval
npx soma-adp approval create --type hire_agent --payload '{"name":"..."}' [--issue-ids <id1,id2>]

# Approve
npx soma-adp approval approve <approval-id> [--decision-note "..."]

# Reject
npx soma-adp approval reject <approval-id> [--decision-note "..."]

# Request revision
npx soma-adp approval request-revision <approval-id> [--decision-note "..."]

# Resubmit
npx soma-adp approval resubmit <approval-id> [--payload '{"..."}']

# Comment
npx soma-adp approval comment <approval-id> --body "..."
```

## Activity Commands

```sh
npx soma-adp activity list [--agent-id <id>] [--entity-type issue] [--entity-id <id>]
```

## Dashboard

```sh
npx soma-adp dashboard get
```

## Instance Settings

```sh
npx soma-adp instance settings:general
npx soma-adp instance settings:general:update --payload-json '{...}'
npx soma-adp instance settings:experimental
npx soma-adp instance settings:experimental:update --payload-json '{...}'
```

Experimental features are opt-in and are provided without compatibility guarantees. They may break, change, or be removed at any time. Use them at your own risk.

## Heartbeat

```sh
npx soma-adp heartbeat run --agent-id <agent-id> [--api-base http://localhost:3100]
```
