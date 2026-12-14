# CLI Reference

Paperclip CLI now supports both:

- installation and lifecycle management (`install`, `uninstall`, `update`, `upgrade`, `service`)
- instance setup/diagnostics (`onboard`, `doctor`, `configure`, `env`, `allowed-hostname`, `env-lab`)
- control-plane client operations (issues, approvals, agents, activity, dashboard)

## Browser-approved Board authentication

`npx soma-adp auth login --api-base <instance-url>` creates a ten-minute
challenge and prints a browser approval link. Sign in to the instance, review
the requesting command and full Board access, then approve. The pending token
cannot authenticate before approval. The CLI verifies its resulting identity
before storing its credential in its private auth store. The default Board key
expires after thirty days; `npx soma-adp auth logout` attempts server-side revocation and removes the
local credential; check its `revoked` result.

A requested company supplies audit context, not a restriction on the key's
access. Approval requires current access to that company (active membership or
instance-admin authority). A different person cannot take over an approved
challenge. Cancellation and approval serialize on the same challenge; cancelling
an already approved challenge does not revoke its key.

The instance limits challenge creation to twenty requests per minute per client
IP, and polling to 120, using separate process-local budgets. The normal
one-second poll interval remains supported. HTTP 429 includes `Retry-After`.
Operators behind a proxy must configure `TRUST_PROXY` for their actual trusted
proxy boundary; client-supplied forwarding headers alone never mint a budget.
These limits are per instance process, not a distributed denial-of-service or
historical-record retention guarantee.

The browser approval page retries only rate-limited challenge reads, up to
three times. It honors the server delay, or waits sixty seconds when no valid
delay is provided. Scheduling stops at ten minutes or a known earlier
challenge expiry. Browser suspension can delay a queued read. The server still
enforces the original expiry. Approval is never resubmitted automatically.

Cloud front doors must preserve only anonymous challenge creation and
capability-bound status polling. Approval uses the normal signed-in browser;
no Cloud user identity is synthesized for the CLI's unauthenticated requests.

## Security: safe invocation for content-bearing arguments

For this private source deployment, use the installed `soma-adp` binary on `PATH`. It runs the location-preserving CLI bundle from the same checkout as the server. Do not use `npx soma-adp`: outside an npm-installed project it can fetch a different published version. If the binary is unavailable, use the instance HTTP API. The npm installation examples below describe upstream distribution, not this deployment.

Use `npx soma-adp` for any command whose argument can hold untrusted or
semi-trusted content. Untrusted content includes issue text, comment bodies,
Markdown, pasted snippets, and model output. `npx` runs the CLI binary directly.
It passes the argument as an inert `argv` value. It does not run a shell over the
value. `npx soma-adp` works on any machine with Node: it runs a local install
of the `soma-adp` package, and it fetches the published package when no local
install is present.

Do not use `pnpm soma-adp` for a content-bearing argument. `pnpm soma-adp`
is a `package.json` script. `pnpm` builds a `/bin/sh` command string and appends
the argument to it, so the shell reads the argument first. The shell interprets
these spans before the CLI starts:

- command substitution: a backtick pair or `$( )`
- variable expansion: `$NAME` or `${NAME}` (this can leak a secret value into the persisted argument)

A crafted value can run an arbitrary command as the invoking user. A crafted
value can also expand an environment variable into the stored argument. No
CLI-side check stops this, because the shell runs before `cli/src` starts. This
is true even when the argument comes from a quoted shell variable, because `pnpm`
re-evaluates the value in its own shell.

Safe forms:

- `npx soma-adp <command> <args>` — the documented default. It passes an inert
  `argv` value and runs on any machine.
- `node cli/node_modules/tsx/dist/cli.mjs cli/src/index.ts <command> <args>` —
  the safe form to run the local source from a monorepo checkout. It is the exact
  command that the `pnpm soma-adp` script wraps, but it runs directly, so no
  shell reads the argument. Use it when you must test your local `cli/src`
  changes with a content-bearing argument.

Unsafe or broken forms:

- `pnpm soma-adp <command> <args>` — unsafe. `pnpm` runs the argument through a
  shell first.
- `pnpm run <script> -- <args>`, or any `package.json` script that wraps the CLI —
  unsafe for the same reason.
- `pnpm exec soma-adp <command> <args>` — broken. The root workspace does not
  depend on the `soma-adp` package, so `pnpm` does not link its binary into
  `node_modules/.bin`. The command fails with `Command "soma-adp" not found`,
  even after a build. Do not use it.

Static placeholders only: a document must show a static placeholder such as
`<host>` in a command example, never a live `$( )` or `$NAME` span. The reader's
own shell expands such a span on paste, before any CLI or `npx` receives argv, so
a direct-exec form does not stop it.

`pnpm soma-adp` stays acceptable only for a fully literal local lifecycle or
setup command. A fully literal command carries no substitutable value. It has no
placeholder, no example value the reader replaces, no interpolation, no path, no
ref, no id, and no name. It holds the subcommand and, at most, flags that take no
value.

The allowlist of literal commands lives in one place:
`server/src/__tests__/cli-invocation-safety.test.ts`. A guard test enforces it
fail-closed. Any `pnpm soma-adp` line whose command string is not an exact
allowlist entry is an offender. The allowlist holds commands such as `run`,
`onboard`, `onboard --yes`, `doctor`, `configure --section <name>`, `connect`,
`env-lab up`, `env-lab down`, `context show`, `context list`,
`worktree ensure-seeded`, and `worktree env`.

Every invocation that carries a positional value or an option value uses
`npx soma-adp` instead. This covers a hostname (`allowed-hostname`), an import
URL or folder (`company import`), an identifier or secret (`--company-id`,
`--agent-id`, `--claim-secret`), a payload (`--payload-json`), free text
(`--body`, `--title`, `--comment`), a data directory (`--data-dir`), an instance
(`--instance`), a bind preset (`--bind`), a context-profile name, and every
worktree path, ref, id, or name option. A runtime value counts as non-fixed even
when it looks safe. The private-hostname guard builds `allowed-hostname <value>`
from the request Host header, so it uses `npx soma-adp`.

For a command that must run the local checked-out source with a value, use the
direct-exec form: `node cli/node_modules/tsx/dist/cli.mjs cli/src/index.ts
<command> <args>`.

The `pnpm --filter @paperclipai/*` build and test commands are not CLI
invocation. They do not change.

### Offline and air-gapped use

`npx soma-adp` runs offline when the `soma-adp` package is already in a
local install or in the npm cache. It reaches the network only when the package
is in neither place.

To force cache-only resolution and block any network attempt, run
`npx --offline soma-adp <command> <args>`. Use `npx --prefer-offline
soma-adp` when you accept a fetch only for a missing package.

To prepare an air-gapped host, install the package one time while the host is
online. Run `npm install -g soma-adp`, or run the documented `install.sh`
path. After that step, both `npx soma-adp` and the installed `soma-adp`
binary run offline. Both pass an inert `argv` value.

To move the package without a registry, run `npm pack soma-adp` on an online
host. Copy the tarball to the air-gapped host. Run `npm install -g
./paperclipai-<version>.tgz`.

Do not use `pnpm soma-adp` as an offline fallback for a content-bearing
argument. It runs the argument through a shell first, offline or online. It also
resolves only inside a monorepo checkout.

A monorepo contributor who works offline uses the direct-exec form that this
section documents above: `node cli/node_modules/tsx/dist/cli.mjs
cli/src/index.ts <command> <args>`. It passes an inert `argv` value and runs the
local source.

## Base Usage

Use repo script in development:

```sh
pnpm soma-adp --help
```

Recommended installation and interactive onboarding:

```sh
curl -fsSLO https://paperclip.ing/install.sh
curl -fsSLO https://paperclip.ing/install.sh.sha256
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum -c install.sh.sha256
else
  shasum -a 256 -c install.sh.sha256
fi
bash install.sh
```

The checksum detects transfer or publishing mistakes but is served from the
same origin as the installer. Use a release-tag or commit-pinned GitHub copy
when you need an independently hosted source. Piped installs require supported
Node.js, npm, and npx to already be installed; download the script first before
allowing it to bootstrap Node.js with privileged package-manager commands.

First-time local bootstrap from a source checkout:

```sh
pnpm soma-adp run
```

Choose local instance:

```sh
npx soma-adp run --instance dev
```

## Isolated Manual Test Drives

`soma-adp test-drive` creates or reuses an isolated local data directory,
ensures one usable CEO agent exists in a fresh database, starts Paperclip in the
foreground, and opens the browser after initialization succeeds. It never
installs a background service and never creates a goal, project, issue, task,
or heartbeat.

```sh
npx soma-adp test-drive \
  [-d, --data-dir <path>] \
  [--company-name <name>] \
  [--agent-name <name>] \
  [--harness <claude|codex|opencode>] \
  [--model <model-id>] \
  [--api-key-env <variable> | --api-key <value>] \
  [--no-browser]
```

Defaults are `Test Company`, a `CEO` agent with the `ceo` role, and the Claude
harness. Without `--data-dir`, every invocation creates a unique OS temporary
directory and prints its absolute path. The directory is retained after exit
for inspection. An explicit data directory is reused and is never reset. The
reused directory must use Paperclip's embedded database; `DATABASE_URL`,
`DATABASE_MIGRATION_URL`, and configs with `database.mode: postgres` are
rejected so test-drive cannot mutate an external database. The server also
ignores the invocation directory's `.env` for test-drive launches, while still
loading the selected instance's own environment file. Reused directories also
retain the normal guard against colliding with a managed Paperclip service. The
server uses the first available loopback port at or above `3100`, so an
unrelated local Paperclip process can remain running.

Harness configuration:

| Harness | Agent adapter | Agent credential variable | Model |
| --- | --- | --- | --- |
| `claude` | `claude_local` | `ANTHROPIC_API_KEY` | Optional; omitted uses the adapter default |
| `codex` | `codex_local` | `OPENAI_API_KEY` | Optional; omitted uses the adapter default |
| `opencode` | `opencode_local` | `OPENROUTER_API_KEY` | Required and must begin with `openrouter/` |

OpenCode model references retain their complete path, including additional
slashes:

```sh
OPENROUTER_API_KEY=... npx soma-adp test-drive \
  --harness opencode \
  --model openrouter/anthropic/claude-sonnet-4.5
```

Credentials come from `--api-key`, the variable named by `--api-key-env`, or
the harness's canonical environment variable shown in the table. `--api-key`
and `--api-key-env` are mutually exclusive. A custom source variable is still
stored and projected under the canonical target variable:

```sh
MY_ROUTER_KEY=... npx soma-adp test-drive \
  --harness opencode \
  --model openrouter/openai/gpt-5.4 \
  --api-key-env MY_ROUTER_KEY
```

Credentials are stored through Paperclip's user-secret reference path and are
redacted from Paperclip command output. Paperclip does not print `--api-key`,
and it removes the value from its JavaScript argument view immediately after
Commander parses it. Paperclip does not put the raw argument list in telemetry,
API metadata, or diagnostics. Command wrappers, operating-system process
listings, and shell history can still expose values passed in arguments. This
is an explicit tradeoff for the local test-drive workflow. Prefer an exported
canonical variable or `--api-key-env` when that matters. Provider connectivity,
local harness installation, credential validity, and model availability are
intentionally checked only when the agent first runs.

When invoked inside a linked Git worktree, the command ignores inherited
`SOMA_ADP_IN_WORKTREE` state, launches in worktree mode, and verifies **Run
tasks in this worktree** is armed for the current instance before opening the
browser. In a primary checkout or non-Git directory it launches without
worktree mode and does not alter the setting. On reuse, if any company already
exists, all bootstrap flags are ignored and companies, agents, and secrets are
left untouched; worktree-setting reconciliation is the only permitted
mutation.

Use `--no-browser` for a foreground instance that prints its ready URL without
opening it.

## Install, Update, And Uninstall

Managed installs keep CLI payloads under `~/.soma-adp/cli`, expose a stable
`~/.local/bin/paperclipai` shim, switch versions atomically, and retain two
previous payloads for rollback.

```sh
soma-adp install
soma-adp install --canary
soma-adp install --version <version>
soma-adp install --ref <branch|tag|sha> [--repo owner/repo]
soma-adp update
soma-adp update --latest|--canary|--version <version>
soma-adp update --rollback
soma-adp upgrade
soma-adp uninstall
```

`upgrade` aliases `update`. `uninstall` removes managed code and the shim but
preserves instance data under `~/.soma-adp/instances/`. See
`doc/INSTALLING.md` for installation methods, security notes, PATH setup, and
the complete update and rollback behavior.

## Onboarding And Service Management

Interactive onboarding offers to install a background service on supported
platforms. `--yes` never installs it implicitly; automation must opt in.

```sh
soma-adp onboard
soma-adp onboard --yes
soma-adp onboard --yes --install-service
soma-adp onboard --yes --no-install-service
```

Service lifecycle commands remain under the `service` namespace:

```sh
soma-adp service install [--no-start-now] [--no-start-on-login]
soma-adp service uninstall
soma-adp service start
soma-adp service stop
soma-adp service restart [--wait]
soma-adp service status [--json]
soma-adp service logs [-f]
```

Every service verb supports `--instance <id>` and `--json`. Linux and WSL2 use
a systemd user unit when available; macOS uses a LaunchAgent. Unsupported
environments receive foreground `soma-adp run` guidance.

`soma-adp doctor` includes managed-install and service-health diagnostics in
addition to configuration, storage, database, logging, and port checks.

## Deployment Modes

Mode taxonomy and design intent are documented in `doc/DEPLOYMENT-MODES.md`.

Current CLI behavior:

- `soma-adp onboard` and `soma-adp configure --section server` set deployment mode in config
- server onboarding/configure ask for reachability intent and write `server.bind`
- `soma-adp run --bind <loopback|lan|tailnet>` passes a quickstart bind preset into first-run onboarding when config is missing
- runtime can override mode with `SOMA_ADP_DEPLOYMENT_MODE`
- `soma-adp run` and `soma-adp doctor` still do not expose a direct low-level `--mode` flag

Canonical behavior is documented in `doc/DEPLOYMENT-MODES.md`.

Allow an authenticated/private hostname (for example custom Tailscale DNS):

```sh
npx soma-adp allowed-hostname dotta-macbook-pro
```

Bring up the default local SSH fixture for environment testing:

```sh
pnpm soma-adp env-lab up
pnpm soma-adp env-lab doctor
pnpm soma-adp env-lab status --json
pnpm soma-adp env-lab down
```

All client commands support:

- `--data-dir <path>`
- `--api-base <url>`
- `--api-key <token>`
- `--context <path>`
- `--profile <name>`
- `--json`

Company-scoped commands also support `--company-id <id>`.

API base resolution order:

1. `--api-base <url>`
2. `PAPERCLIP_API_URL`
3. selected context profile `apiBase`
4. local Paperclip config server port
5. `http://localhost:3100`

Connection failures include the attempted URL and a `GET /api/health` check hint.

## Connect Wizard

```sh
pnpm soma-adp connect
```

`connect` confirms the resolved API base, verifies `GET /api/health`, authenticates board access when needed, and saves a persona-aware profile:

- `persona=board` for board operator profiles
- `persona=agent` with `agentId` and `agentName` for agent profiles

Profiles store token env-var names, not plaintext tokens. The wizard prints shell exports for the newly created token.

Use `--data-dir` on any CLI command to isolate all default local state (config/context/db/logs/storage/secrets) away from `~/.paperclip`:

```sh
npx soma-adp run --data-dir ./tmp/paperclip-dev
npx soma-adp issue list --data-dir ./tmp/paperclip-dev
```

## Context Profiles

Store local defaults in `~/.soma-adp/context.json`:

```sh
npx soma-adp context set --api-base http://localhost:3100 --company-id <company-id>
npx soma-adp context set --persona agent --agent-id <agent-id> --api-key-env-var-name PAPERCLIP_API_KEY
pnpm soma-adp context show
pnpm soma-adp context list
npx soma-adp context use default
```

To avoid storing secrets in context, set `apiKeyEnvVarName` and keep the key in env:

```sh
npx soma-adp context set --api-key-env-var-name PAPERCLIP_API_KEY
export PAPERCLIP_API_KEY=...
```

## Organization Commands

```sh
npx soma-adp company list
npx soma-adp company get <company-id>
npx soma-adp company current [--company-id <company-id>]
npx soma-adp company stats
npx soma-adp company create --payload-json '{...}'
npx soma-adp company update <company-id> --payload-json '{...}'
npx soma-adp company branding:update <company-id> --payload-json '{...}'
npx soma-adp company archive <company-id>
npx soma-adp company export <company-id> --out ./company --include company,agents,projects,issues,skills
npx soma-adp company export:preview <company-id> --payload-json '{...}'
npx soma-adp company export:api <company-id> --payload-json '{...}'
npx soma-adp company import ./company --target new --new-company-name "Imported Company"
npx soma-adp company import:preview <company-id> --payload-json '{...}'
npx soma-adp company import:apply <company-id> --payload-json '{...}'
npx soma-adp company delete <company-id-or-prefix> --yes --confirm <same-id-or-prefix>
```

Examples:

```sh
npx soma-adp company delete PAP --yes --confirm PAP
npx soma-adp company delete 5cbe79ee-acb3-4597-896e-7662742593cd --yes --confirm 5cbe79ee-acb3-4597-896e-7662742593cd
```

Notes:

- With agent authentication, `company list` and `company current` are
  agent-safe company selectors. `company list` first tries the board-wide list;
  if that is forbidden, it uses `--company-id`, `PAPERCLIP_COMPANY_ID`, context,
  or `/api/agents/me` and then reads only that scoped company.
- `company create` requires board/instance-admin authentication because it is
  an instance-wide setup command.
- Deletion is server-gated by `SOMA_ADP_ENABLE_COMPANY_DELETION`.
- With agent authentication, company deletion is company-scoped. Use the current company ID/prefix (for example via `--company-id` or `PAPERCLIP_COMPANY_ID`), not another company.

## Issue Commands

```sh
npx soma-adp issue list --company-id <company-id> [--status up_next,in_progress] [--assignee-agent-id <agent-id>] [--match text]
npx soma-adp issue get <issue-id-or-identifier>
npx soma-adp issue create --company-id <company-id> --title "..." [--description "..."] [--status up_next] [--priority high] [--parent-id <issue-id> | --standalone]
npx soma-adp issue update <issue-id> [--status in_progress] [--comment "..."]
npx soma-adp issue delete <issue-id> --yes
npx soma-adp issue comment <issue-id> --body "..." [--attachment-id <id...>] [--reopen]
npx soma-adp issue comments <issue-id> [--limit 50]
npx soma-adp issue comment:get <issue-id> <comment-id>
npx soma-adp issue comment:delete <issue-id> <comment-id>
npx soma-adp issue runs <issue-id-or-identifier>
npx soma-adp issue live-runs <issue-id-or-identifier>
npx soma-adp issue active-run <issue-id-or-identifier>
npx soma-adp issue heartbeat-context <issue-id>
npx soma-adp issue checkout <issue-id> --agent-id <agent-id> [--expected-statuses up_next,inbox,blocked]
npx soma-adp issue release <issue-id>
npx soma-adp issue force-release <issue-id>
```

`issue create` sent from an agent run bound to an ordinary execution task is parented under that task when `--parent-id` is omitted; pass `--standalone` to create intentionally top-level work (`parentId: null`). The two flags are mutually exclusive.

Issue subresources are exposed as Paperclip API wrappers. Commands that map to broad server schemas accept JSON payloads and validate them with shared schemas before sending.

```sh
npx soma-adp issue child:create <issue-id> --payload-json '{"title":"Child task"}'
npx soma-adp issue approvals <issue-id>
npx soma-adp issue approval:link <issue-id> <approval-id>
npx soma-adp issue approval:unlink <issue-id> <approval-id>
npx soma-adp issue read <issue-id>
npx soma-adp issue unread <issue-id>
npx soma-adp issue archive <issue-id>
npx soma-adp issue unarchive <issue-id>
npx soma-adp issue recovery-actions <issue-id>
npx soma-adp issue recovery:resolve <issue-id> --outcome restored --source-issue-status up_next
```

```sh
npx soma-adp issue documents <issue-id> [--include-system]
npx soma-adp issue document:get <issue-id> <key>
npx soma-adp issue document:put <issue-id> <key> --body-file ./plan.md [--title Plan]
npx soma-adp issue document:lock <issue-id> <key>
npx soma-adp issue document:unlock <issue-id> <key>
npx soma-adp issue document:revisions <issue-id> <key>
npx soma-adp issue document:restore <issue-id> <key> <revision-id>
npx soma-adp issue document:delete <issue-id> <key>
```

```sh
npx soma-adp issue work-products <issue-id>
npx soma-adp issue work-product:create <issue-id> --payload-json '{"type":"pull_request","provider":"github","title":"PR"}'
npx soma-adp issue work-product:update <work-product-id> --payload-json '{"status":"archived"}'
npx soma-adp issue work-product:delete <work-product-id>
npx soma-adp issue interactions <issue-id>
npx soma-adp issue interaction:create <issue-id> --payload-json '{"kind":"request_confirmation","payload":{"version":1,"prompt":"Continue?"}}'
npx soma-adp issue interaction:accept <issue-id> <interaction-id> [--selected-client-keys key1,key2]
npx soma-adp issue interaction:reject <issue-id> <interaction-id> [--reason "..."]
npx soma-adp issue interaction:respond <issue-id> <interaction-id> --answers-json '[{"questionId":"q1","optionIds":["yes"]}]'
npx soma-adp issue interaction:cancel <issue-id> <interaction-id> [--reason "..."]
```

```sh
npx soma-adp issue tree-state <issue-id>
npx soma-adp issue tree-preview <issue-id> --payload-json '{"mode":"pause"}'
npx soma-adp issue tree-holds <issue-id> [--status active] [--include-members]
npx soma-adp issue tree-hold:create <issue-id> --payload-json '{"mode":"pause","reason":"review"}'
npx soma-adp issue tree-hold:get <issue-id> <hold-id>
npx soma-adp issue tree-hold:release <issue-id> <hold-id> [--payload-json '{"reason":"done"}']
npx soma-adp issue attachments <issue-id>
npx soma-adp issue attachment:upload <issue-id> --company-id <company-id> --file ./artifact.txt
npx soma-adp issue attachment:download <attachment-id> [--out ./artifact.txt]
npx soma-adp issue attachment:delete <attachment-id>
npx soma-adp issue label:list --company-id <company-id>
npx soma-adp issue label:create --company-id <company-id> --name bug --color '#ff0000'
npx soma-adp issue label:delete <label-id>
npx soma-adp issue feedback:votes <issue-id>
npx soma-adp issue feedback:vote <issue-id> --payload-json '{"targetType":"issue_comment","targetId":"...","vote":"up"}'
```

## Project Commands

```sh
npx soma-adp project list --company-id <company-id>
npx soma-adp project get <project-id-or-shortname> [--company-id <company-id>]
npx soma-adp project create --company-id <company-id> --name "Launch Site" [--goal-ids <id1,id2>] [--lead-agent-id <id>]
npx soma-adp project update <project-id-or-shortname> [--status in_progress] [--company-id <company-id>]
npx soma-adp project delete <project-id-or-shortname> --yes [--company-id <company-id>]
```

Advanced project fields accept JSON:

```sh
npx soma-adp project create --company-id <company-id> --name "Ops" --env-json '{"OPENAI_API_KEY":{"kind":"secret","secretName":"openai-api-key"}}'
npx soma-adp project update <project-id> --execution-workspace-policy-json '{"enabled":true,"defaultMode":"shared_workspace"}'
```

## Goal Commands

```sh
npx soma-adp goal list --company-id <company-id>
npx soma-adp goal get <goal-id>
npx soma-adp goal create --company-id <company-id> --title "Grow revenue" [--level company] [--status active]
npx soma-adp goal update <goal-id> [--title "..."] [--status achieved]
npx soma-adp goal delete <goal-id> --yes
```

## Agent Commands

```sh
npx soma-adp agent list --company-id <company-id>
npx soma-adp agent get <agent-id>
npx soma-adp agent create --company-id <company-id> --payload-json '{"name":"Builder","adapterType":"codex_local"}'
npx soma-adp agent hire --company-id <company-id> --payload-json '{...}'
npx soma-adp agent update <agent-id> --payload-json '{"title":"Senior Builder"}'
npx soma-adp agent delete <agent-id> --yes
npx soma-adp agent me
npx soma-adp agent inbox
npx soma-adp agent inbox-mine --user-id <board-user-id>
npx soma-adp agent wake <agent-id-or-shortname> [--company-id <company-id>] [--reason "..."] [--payload '{"issueId":"..."}']
npx soma-adp agent pause <agent-id>
npx soma-adp agent resume <agent-id>
npx soma-adp agent approve <agent-id>
npx soma-adp agent terminate <agent-id>
npx soma-adp agent heartbeat:invoke <agent-id>
npx soma-adp agent claude-login <agent-id>
npx soma-adp agent local-cli <agent-id-or-shortname> --company-id <company-id>
```

Agent configuration and runtime endpoints:

```sh
npx soma-adp agent permissions:update <agent-id> --payload-json '{"canCreateAgents":true,"canCreateSkills":true,"canAssignTasks":true}'
npx soma-adp agent configuration <agent-id>
npx soma-adp agent config-revisions <agent-id>
npx soma-adp agent config-revision:get <agent-id> <revision-id>
npx soma-adp agent config-revision:rollback <agent-id> <revision-id>
npx soma-adp agent runtime-state <agent-id>
npx soma-adp agent runtime-state:reset-session <agent-id> [--task-key <key>]
npx soma-adp agent task-sessions <agent-id>
npx soma-adp agent skills <agent-id>
npx soma-adp agent skills:sync <agent-id> --desired-skills paperclip,github --mode add
npx soma-adp agent instructions-path:update <agent-id> --payload-json '{"path":"/path/to/AGENTS.md"}'
npx soma-adp agent instructions-bundle <agent-id>
npx soma-adp agent instructions-bundle:update <agent-id> --payload-json '{"mode":"managed"}'
npx soma-adp agent instructions-file:get <agent-id> --path AGENTS.md
npx soma-adp agent instructions-file:put <agent-id> --path AGENTS.md --content-file ./AGENTS.md
npx soma-adp agent instructions-file:delete <agent-id> --path AGENTS.md --yes
```

Agent config, instructions, skills, project env, environment, secret, and workspace edits affect the next run. Active runs finish with the config they started with. When a saved session, reused workspace, or sandbox lease no longer matches the effective next-run config, Paperclip may start fresh execution and records non-sensitive freshness categories in run result JSON and workspace operation logs.

`agent local-cli` is the quickest way to run local Claude/Codex manually as a Paperclip agent:

- creates a new long-lived agent API key
- installs missing Paperclip skills into `~/.codex/skills` and `~/.claude/skills`
- prints `export ...` lines for `PAPERCLIP_API_URL`, `PAPERCLIP_COMPANY_ID`, `PAPERCLIP_AGENT_ID`, and `PAPERCLIP_API_KEY`

Example for shortname-based local setup:

```sh
npx soma-adp agent local-cli codexcoder --company-id <company-id>
npx soma-adp agent local-cli claudecoder --company-id <company-id>
```

## Token Commands

Agent API keys are scoped to one company and one agent. Plaintext tokens are printed once at creation.

```sh
npx soma-adp token agent create --company-id <company-id> --agent <agent-id-or-name> --name external-worker
npx soma-adp token agent list --company-id <company-id> --agent <agent-id-or-name>
npx soma-adp token agent revoke --company-id <company-id> --agent <agent-id-or-name> <key-id>
```

Named board API keys use the board authorization model, support revocation and expiration metadata, and are audited server-side.

```sh
npx soma-adp token board create --company-id <company-id> --name external-admin
npx soma-adp token board create --name short-lived --ttl-days 7
npx soma-adp token board list
npx soma-adp token board revoke <key-id>
```

## Run Commands

`soma-adp run` without a subcommand still bootstraps and starts a local Paperclip instance. The subcommands below inspect and control API heartbeat runs.

```sh
npx soma-adp run list --company-id <company-id> [--agent-id <agent-id>] [--limit 50]
npx soma-adp run live --company-id <company-id> [--limit 50] [--min-count 0]
npx soma-adp run get <run-id>
npx soma-adp run events <run-id> [--after-seq 0] [--limit 200]
npx soma-adp run log <run-id> [--offset 0] [--limit-bytes 16384] [--text]
npx soma-adp run cancel <run-id>
npx soma-adp run issues <run-id>
npx soma-adp run workspace-operations <run-id>
npx soma-adp run workspace-log <operation-id> [--offset 0] [--limit-bytes 16384] [--text]
npx soma-adp run watchdog-decision <run-id> --decision continue [--reason "..."]
```

## Routine Commands

`soma-adp routines disable-all` remains the local maintenance command. The singular `routine` group maps to the REST API.

```sh
npx soma-adp routine list --company-id <company-id> [--project-id <project-id>]
npx soma-adp routine create --company-id <company-id> --payload-json '{...}'
npx soma-adp routine get <routine-id>
npx soma-adp routine update <routine-id> --payload-json '{...}'
npx soma-adp routine revisions <routine-id>
npx soma-adp routine revision:restore <routine-id> <revision-id>
npx soma-adp routine runs <routine-id> [--limit 50]
npx soma-adp routine run <routine-id> [--payload-json '{...}']
npx soma-adp routine trigger:create <routine-id> --payload-json '{...}'
npx soma-adp routine trigger:update <trigger-id> --payload-json '{...}'
npx soma-adp routine trigger:delete <trigger-id>
npx soma-adp routine trigger:rotate-secret <trigger-id>
npx soma-adp routine trigger:fire <public-id> [--payload-json '{...}']
```

## Prompt Handoff

Prompt handoff creates Paperclip work. It does not create a chat session.

```sh
npx soma-adp agent-prompt <agent-name-or-id> <agent-api-key> "Prompt here"
npx soma-adp agent prompt --agent <agent-name-or-id> --api-key-env PAPERCLIP_API_KEY "Prompt here"
npx soma-adp agent prompt --profile my-agent "Prompt here"
npx soma-adp board prompt --company-id <company-id> --agent <agent-name-or-id> "Prompt here"
```

By default the command creates a `up_next` issue assigned to the target agent and wakes the agent. Use `--issue <issue-id>` to add a comment to existing work, and `--no-wake` to skip the wakeup.

## Skills Commands

`soma-adp skills` covers three distinct operations:

1. **Company install** — adds or updates a row in `company_skills` for the
   whole company. This is what `skills install`, `skills import`, `skills create`,
   and `skills scan-projects` do.
2. **Agent attach** — merges an agent's *desired* company skill set with an
   explicit `add`, `remove`, or `replace` mode (`skills agent sync`/`clear`).
   This is a desired-state operation on the agent's adapter config; it does not
   change the company library.
3. **Adapter runtime sync** — the adapter reconciles the desired skill set
   with files on disk and reports an `AgentSkillSnapshot` (`skills agent list`).
   `skills agent sync` triggers this automatically after updating desired state.

Required Paperclip runtime skills (heartbeat, etc.) remain server-enforced and
are added on top of whatever the desired set names.

Company skill mutations (`skills install`, `skills import`, `skills create`, and
`skills scan-projects`) are open to same-company actors by default. Missing
`skills:create` grants and `canCreateSkills` settings do not deny these commands;
only an explicit company skill policy restriction does. Core safety and company
boundary checks still apply, and `agents:create` remains required when a command
also creates agents.

### Catalog (app-shipped skills)

The Paperclip app ships a curated catalog under `@soma-adp/skills-catalog`.
Browse and inspect commands never mutate company state; `install` adds a catalog
skill to the company library.

```sh
npx soma-adp skills browse [--kind bundled|optional] [--category <slug>] [--query <text>]
npx soma-adp skills search "<text>" [--kind bundled|optional] [--category <slug>]
npx soma-adp skills inspect <catalog-id-or-key-or-slug>
npx soma-adp skills install <catalog-id-or-key-or-slug> [--as <slug>] [--force] --company-id <company-id>
```

Catalog semantics:

- **Bundled** skills live in `packages/skills-catalog/catalog/bundled/<category>/<slug>`
  and are recommended defaults for most companies. They use canonical key
  `paperclipai/bundled/<category>/<slug>`.
- **Optional** skills live in `packages/skills-catalog/catalog/optional/<category>/<slug>`
  and are role-specific or domain-specific (browser, AWS ops, etc.). Same key
  shape with `optional` in place of `bundled`.
- `skills install` materializes the catalog files into a company-managed skill
  directory and records provenance (`catalogId`, `catalogKey`, `packageVersion`,
  `originHash`, …) so future updates and audit decisions stay consistent.
- `--as <slug>` overrides the company skill slug. `--force` may replace a
  same-key catalog-managed skill but never bypasses hard validation or hard-stop
  audit findings.

Examples:

```sh
npx soma-adp skills browse --kind bundled --company-id <company-id>
npx soma-adp skills search "pull request" --kind bundled
npx soma-adp skills inspect github-pr-workflow
npx soma-adp skills install github-pr-workflow --company-id <company-id>
npx soma-adp skills install soma-adp:optional:browser:agent-browser --company-id <company-id>
```

External GitHub, skills.sh, local-path, and URL sources still go through
`skills import`; catalog commands are for the app-shipped catalog only.

### Organization library

```sh
npx soma-adp skills list --company-id <company-id>
npx soma-adp skills show <skill-id-or-key-or-slug> --company-id <company-id>
npx soma-adp skills file <skill-id-or-key-or-slug> [--path SKILL.md] --company-id <company-id>
npx soma-adp skills import <source> --company-id <company-id>
npx soma-adp skills create --name "Review PRs" [--slug review-prs] [--description "..."] [--body-file SKILL.md] --company-id <company-id>
npx soma-adp skills scan-projects [--project-id <id>...] [--workspace-id <id>...] --company-id <company-id>
npx soma-adp skills check [skill-id-or-key-or-slug] --company-id <company-id>
npx soma-adp skills update <skill-id-or-key-or-slug> [--force] --company-id <company-id>
npx soma-adp skills update --all [--force] --company-id <company-id>
npx soma-adp skills audit [skill-id-or-key-or-slug] --company-id <company-id>
npx soma-adp skills reset <skill-id-or-key-or-slug> [--yes] [--force] --company-id <company-id>
npx soma-adp skills remove <skill-id-or-key-or-slug> --yes --company-id <company-id>
```

`skills import <source>` accepts a skills.sh URL, the equivalent
`<owner>/<repo>/<skill>` shorthand, a GitHub URL, a local path, or an
`npx skills add …` command. See `references/company-skills.md` in the agent
skill bundle for the source-type table.

`skills check`, `skills update`, `skills audit`, and `skills reset` are the
maintenance loop for catalog-installed skills:

- `check` reports whether each skill's installed bytes match its pinned origin
  (`hasUpdate`, `installedHash`, `originHash`, `updateHoldReason`,
  `auditVerdict`).
- `update` installs the pinned update through the existing install-update API.
  `--all` checks every company skill and updates only those with
  `hasUpdate=true`. `--force` discards local-modification or soft-audit holds;
  hard-stop audit findings still block the update.
- `audit` re-scans installed bytes and reports findings without executing
  anything.
- `reset` reinstalls a catalog-managed skill from its pinned origin, discarding
  local edits. Prompts in a TTY; requires `--yes` for non-interactive use.

### Agent attach

```sh
npx soma-adp skills agent list <agent-id-or-shortname> --company-id <company-id>
npx soma-adp skills agent sync <agent-id-or-shortname> --skill <skill-id-or-key-or-slug> [--skill <skill-id-or-key-or-slug>...] --mode <add|remove|replace> --company-id <company-id>
npx soma-adp skills agent clear <agent-id-or-shortname> --yes --company-id <company-id>
```

`skills agent sync` requires a merge mode and returns the resulting adapter
`AgentSkillSnapshot`. `add` preserves all unnamed assignments, `remove` deletes
only named assignments, and `replace` destructively overwrites the complete
non-required desired skill set.
`skills agent clear` sends an empty desired list. Required Paperclip skills are
still enforced by the server in both cases.

### Notes

- Skill references accept company skill `id`, canonical `key`, or unique
  `slug`; catalog references accept catalog `id`, `key`, or unique `slug`.
- `skills file` prints raw file content in human mode so it can be piped.
- `skills create --body-file -` reads the skill markdown body from stdin.
- `skills remove`, `skills reset`, and `skills agent clear` prompt in a TTY and
  require `--yes` in non-interactive use.
- `--json` prints the raw API result for each command.

## Teams Commands

`soma-adp teams` works with the app-shipped team catalog in
`@soma-adp/teams-catalog`. Browse, search, inspect, and file reads do not
change company state. `preview` runs the company import planner, and `install`
imports the catalog team into an existing company.

```sh
npx soma-adp teams browse [--kind bundled|optional] [--category <slug>] [--query <text>]
npx soma-adp teams search "<text>" [--kind bundled|optional] [--category <slug>]
npx soma-adp teams inspect <catalog-id-or-key-or-slug> [--file TEAM.md]
npx soma-adp teams preview <catalog-id-or-key-or-slug> --company-id <company-id>
npx soma-adp teams install <catalog-id-or-key-or-slug> --company-id <company-id>
```

Preview/install options:

- Under agent authentication, use `soma-adp company list --json`,
  `soma-adp company current --json`, or `PAPERCLIP_COMPANY_ID` to select the
  target company. `company list` falls back to the scoped current company when
  board-wide listing is forbidden. `teams install` creates agents and therefore
  requires board authentication, an `agents:create` grant, or an agent with the
  `canCreateAgents` permission (enabled by default for newly created
  standard-trust agents; low-trust agents and pre-existing agents without an
  explicit value stay disabled).
- `--request-approval-on-forbidden` turns a 403 install denial into a linked
  board approval request instead of a raw failed command; use
  `--approval-issue-id <id>` to attach it to a specific issue. During Paperclip
  task runs with `PAPERCLIP_TASK_ID` set, this fallback is automatic so
  agent-run walkthroughs leave a pending approval path instead of a raw 403.
- `--target-manager-agent-id <id>` or `--target-manager-slug <slug>` reparents
  catalog root agents under an existing manager.
- `--agent <slug>` and `--selected-file <path>` narrow the import.
- `--collision-strategy rename|skip|replace` controls name/key collisions.
- `--allow-external-sources`, `--allow-unpinned-optional-sources`, and
  `--allow-local-path-sources` explicitly opt into higher-trust source policy.
  Local-path sources are development-only and stay blocked unless that flag is
  passed.

## Secrets Commands

```sh
npx soma-adp secrets list --company-id <company-id>
npx soma-adp secrets declarations --company-id <company-id> [--include agents,projects] [--kind secret]
npx soma-adp secrets create --company-id <company-id> --name anthropic-api-key --value-env ANTHROPIC_API_KEY
npx soma-adp secrets link --company-id <company-id> --name prod-stripe-key --provider aws_secrets_manager --external-ref <provider-ref>
npx soma-adp secrets doctor --company-id <company-id>
npx soma-adp secrets provider-configs --company-id <company-id>
npx soma-adp secrets provider-config:create --company-id <company-id> --payload-json '{...}'
npx soma-adp secrets provider-config:discovery-preview --company-id <company-id> --payload-json '{...}'
npx soma-adp secrets provider-config:get <config-id>
npx soma-adp secrets provider-config:update <config-id> --payload-json '{...}'
npx soma-adp secrets provider-config:default <config-id>
npx soma-adp secrets provider-config:health <config-id>
npx soma-adp secrets provider-config:delete <config-id>
npx soma-adp secrets remote-import:preview --company-id <company-id> --payload-json '{...}'
npx soma-adp secrets remote-import --company-id <company-id> --payload-json '{...}'
npx soma-adp secrets migrate-inline-env --company-id <company-id> [--apply]
```

Secret listing and declarations never print secret values. `create` accepts
`--value-env` so shell history does not capture the value. `link` records
provider-owned references without copying the secret value into Paperclip.
For AWS-backed secrets, `secrets doctor` reports missing non-secret provider
env and the expected AWS SDK runtime credential source; do not store AWS
bootstrap credentials in Paperclip secrets.

Per-company provider vaults (multiple vault instances per provider, default
vault selection, coming-soon GCP/Vault) can be configured from the board UI under
`Organization Settings → Secrets → Provider vaults` or through the provider-config CLI
commands above. See the
[secrets deploy guide](../docs/deploy/secrets.md#provider-vaults) and
[API reference](../docs/api/secrets.md#provider-vaults) for the contract.

## Approval Commands

```sh
npx soma-adp approval list --company-id <company-id> [--status pending]
npx soma-adp approval get <approval-id>
npx soma-adp approval create --company-id <company-id> --type hire_agent --payload '{"name":"..."}' [--issue-ids <id1,id2>]
npx soma-adp approval approve <approval-id> [--decision-note "..."]
npx soma-adp approval reject <approval-id> [--decision-note "..."]
npx soma-adp approval request-revision <approval-id> [--decision-note "..."]
npx soma-adp approval resubmit <approval-id> [--payload '{"...":"..."}']
npx soma-adp approval comment <approval-id> --body "..."
```

## Activity Commands

```sh
npx soma-adp activity list --company-id <company-id> [--agent-id <agent-id>] [--entity-type issue] [--entity-id <id>]
npx soma-adp activity create --company-id <company-id> --payload-json '{...}'
npx soma-adp activity issue <issue-id>
```

## Dashboard Commands

```sh
npx soma-adp dashboard get --company-id <company-id>
```

## Org And Agent Config Commands

```sh
npx soma-adp whoami
npx soma-adp openapi
npx soma-adp org get --company-id <company-id>
npx soma-adp org svg --company-id <company-id> [--out org.svg]
npx soma-adp org png --company-id <company-id> [--out org.png]
npx soma-adp agent-config list --company-id <company-id>
```

## Access, Profile, And Instance Commands

```sh
npx soma-adp profile session
npx soma-adp profile get
npx soma-adp profile update --payload-json '{...}'
npx soma-adp profile company-user <user-slug> --company-id <company-id>
npx soma-adp invite list --company-id <company-id>
npx soma-adp invite create --company-id <company-id> --payload-json '{...}'
npx soma-adp invite revoke <invite-id>
npx soma-adp invite show <token>
npx soma-adp invite accept <token> [--payload-json '{...}']
npx soma-adp invite onboarding:text <token>
npx soma-adp join list --company-id <company-id> [--status pending_approval]
npx soma-adp join approve <request-id> --company-id <company-id>
npx soma-adp join reject <request-id> --company-id <company-id>
npx soma-adp join claim-key <request-id> --claim-secret <secret>
npx soma-adp member list --company-id <company-id>
npx soma-adp member update <member-id> --company-id <company-id> --payload-json '{...}'
npx soma-adp member role-and-grants <member-id> --company-id <company-id> --payload-json '{...}'
npx soma-adp member permissions <member-id> --company-id <company-id> --payload-json '{...}'
npx soma-adp member archive <member-id> --company-id <company-id> [--payload-json '{...}']
npx soma-adp admin user list [--query <text>]
npx soma-adp admin user promote <user-id>
npx soma-adp admin user demote <user-id>
npx soma-adp admin user company-access <user-id>
npx soma-adp admin user company-access:update <user-id> --payload-json '{...}'
```

CLI auth challenge endpoints are also exposed for tooling that needs the raw challenge lifecycle:

```sh
npx soma-adp auth challenge create --payload-json '{...}'
SOMA_ADP_CHALLENGE_SECRET=<challenge-secret> npx soma-adp auth challenge get <challenge-id> --token-env SOMA_ADP_CHALLENGE_SECRET
SOMA_ADP_CHALLENGE_SECRET=<challenge-secret> npx soma-adp auth challenge approve <challenge-id> --token-env SOMA_ADP_CHALLENGE_SECRET
SOMA_ADP_CHALLENGE_SECRET=<challenge-secret> npx soma-adp auth challenge cancel <challenge-id> --token-env SOMA_ADP_CHALLENGE_SECRET
npx soma-adp auth revoke-current
```

`--token <challenge-secret>` is still supported for compatibility, but `--token-env` avoids putting challenge secrets in shell history or process arguments.

Use the challenge UUID returned by `auth challenge create` for get, approve, and
cancel. With the required secret and approval authentication present, malformed
IDs return HTTP 400 before database access. A status request without a secret
returns HTTP 404. Unknown challenges or incorrect challenge secrets still return
HTTP 404. Approval requires board authentication, checked before ID validation.

## Instance Settings Commands

```sh
npx soma-adp instance scheduler-heartbeats
npx soma-adp instance settings:general
npx soma-adp instance settings:general:update --payload-json '{...}'
npx soma-adp instance settings:experimental
npx soma-adp instance settings:experimental:update --payload-json '{...}'
npx soma-adp instance database-backup
```

Experimental features are opt-in and are provided without compatibility guarantees. They may break, change, or be removed at any time. Use them at your own risk.

```sh
npx soma-adp sidebar preferences
npx soma-adp sidebar preferences:update --payload-json '{...}'
npx soma-adp sidebar project-preferences --company-id <company-id>
npx soma-adp sidebar project-preferences:update --company-id <company-id> --payload-json '{...}'
npx soma-adp sidebar badges --company-id <company-id>
npx soma-adp inbox dismissals --company-id <company-id>
npx soma-adp inbox dismiss --company-id <company-id> --payload-json '{"itemKey":"run:<run-id>"}'
npx soma-adp board-claim show <token>
npx soma-adp board-claim claim <token> [--payload-json '{...}']
npx soma-adp openclaw invite-prompt --company-id <company-id> --payload-json '{...}'
npx soma-adp available-skill list
npx soma-adp available-skill index
npx soma-adp available-skill get <skill-name>
npx soma-adp llm agent-configuration
npx soma-adp llm agent-configuration:adapter <adapter-type>
npx soma-adp llm agent-icons
```

Hermes gateway uses the generic invite/join commands above rather than
`openclaw invite-prompt`. Create an agent invite, read
`invite onboarding:text`, submit a join request with
`adapterType: "hermes_gateway"` and `agentDefaultsPayload.apiBaseUrl` /
`agentDefaultsPayload.apiKey`, then approve and claim the key with the `join`
commands. See [HERMES_GATEWAY_ONBOARDING.md](./HERMES_GATEWAY_ONBOARDING.md).

## Adapter, Asset, And Skill Commands

```sh
npx soma-adp adapter list
npx soma-adp adapter install --payload-json '{"packageName":"@scope/adapter","version":"1.2.3"}'
npx soma-adp adapter get <adapter-type>
npx soma-adp adapter update <adapter-type> --payload-json '{"disabled":true}'
npx soma-adp adapter override <adapter-type> --payload-json '{"paused":true}'
npx soma-adp adapter reload <adapter-type>
npx soma-adp adapter reinstall <adapter-type>
npx soma-adp adapter delete <adapter-type>
npx soma-adp adapter config-schema <adapter-type>
npx soma-adp adapter ui-parser <adapter-type>
npx soma-adp adapter models <adapter-type> --company-id <company-id> [--refresh] [--environment-id <id>]
npx soma-adp adapter detect-model <adapter-type> --company-id <company-id>
npx soma-adp adapter test-environment <adapter-type> --company-id <company-id> --payload-json '{...}'
```

```sh
npx soma-adp asset image:upload --company-id <company-id> --file ./image.png [--namespace docs] [--alt "..."]
npx soma-adp asset logo:upload --company-id <company-id> --file ./logo.svg
npx soma-adp asset content <asset-id> --out ./asset.bin
```

```sh
npx soma-adp skill list --company-id <company-id>
npx soma-adp skill get <skill-id> --company-id <company-id>
npx soma-adp skill file <skill-id> --company-id <company-id> [--path SKILL.md]
npx soma-adp skill create --company-id <company-id> --payload-json '{...}'
npx soma-adp skill file:update <skill-id> --company-id <company-id> --payload-json '{...}'
npx soma-adp skill import --company-id <company-id> --payload-json '{"source":"github:owner/repo/path"}'
npx soma-adp skill scan-projects --company-id <company-id> --payload-json '{...}'
npx soma-adp skill update-status <skill-id> --company-id <company-id>
npx soma-adp skill install-update <skill-id> --company-id <company-id>
npx soma-adp skill delete <skill-id> --company-id <company-id>
```

## Cost, Finance, And Budget Commands

```sh
npx soma-adp cost summary --company-id <company-id>
npx soma-adp cost by-agent --company-id <company-id>
npx soma-adp cost by-agent-model --company-id <company-id>
npx soma-adp cost by-provider --company-id <company-id>
npx soma-adp cost by-biller --company-id <company-id>
npx soma-adp cost by-project --company-id <company-id>
npx soma-adp cost window-spend --company-id <company-id>
npx soma-adp cost quota-windows --company-id <company-id>
npx soma-adp cost issue <issue-id>
npx soma-adp cost event:create --company-id <company-id> --payload-json '{...}'
```

```sh
npx soma-adp finance event:create --company-id <company-id> --payload-json '{...}'
npx soma-adp finance events --company-id <company-id>
npx soma-adp finance summary --company-id <company-id>
npx soma-adp finance by-biller --company-id <company-id>
npx soma-adp finance by-kind --company-id <company-id>
npx soma-adp budget overview --company-id <company-id>
npx soma-adp budget policy:upsert --company-id <company-id> --payload-json '{...}'
npx soma-adp budget company:update --company-id <company-id> --payload-json '{...}'
npx soma-adp budget agent:update <agent-id> --payload-json '{...}'
npx soma-adp budget incident:resolve <incident-id> --company-id <company-id> [--payload-json '{...}']
```

## Workspace And Environment Commands

```sh
npx soma-adp workspace list --company-id <company-id>
npx soma-adp workspace get <execution-workspace-id>
npx soma-adp workspace close-readiness <execution-workspace-id>
npx soma-adp workspace operations <execution-workspace-id>
npx soma-adp workspace update <execution-workspace-id> --payload-json '{...}'
npx soma-adp workspace runtime-service <execution-workspace-id> start --payload-json '{...}'
npx soma-adp workspace runtime-command <execution-workspace-id> run --payload-json '{...}'
```

```sh
npx soma-adp environment list --company-id <company-id>
npx soma-adp environment capabilities --company-id <company-id>
npx soma-adp environment create --company-id <company-id> --payload-json '{...}'
npx soma-adp environment get <environment-id>
npx soma-adp environment leases <environment-id>
npx soma-adp environment lease <lease-id>
npx soma-adp environment update <environment-id> --payload-json '{...}'
npx soma-adp environment delete <environment-id>
npx soma-adp environment probe <environment-id>
npx soma-adp environment probe-config --company-id <company-id> --payload-json '{...}'
```

```sh
npx soma-adp project-workspace list <project-id>
npx soma-adp project-workspace create <project-id> --payload-json '{...}'
npx soma-adp project-workspace update <project-id> <workspace-id> --payload-json '{...}'
npx soma-adp project-workspace delete <project-id> <workspace-id>
npx soma-adp project-workspace runtime-service <project-id> <workspace-id> restart --payload-json '{...}'
npx soma-adp project-workspace runtime-command <project-id> <workspace-id> run --payload-json '{...}'
```

## Plugin Commands

Existing plugin lifecycle commands remain available: `plugin init`, `list`, `install`, `uninstall`, `enable`, `disable`, `inspect`, and `examples`.

```sh
npx soma-adp plugin ui-contributions
npx soma-adp plugin tools
npx soma-adp plugin tool:execute --payload-json '{...}'
npx soma-adp plugin health <plugin-id>
npx soma-adp plugin logs <plugin-id>
npx soma-adp plugin upgrade <plugin-id>
npx soma-adp plugin config <plugin-id> --company-id <company-id>
npx soma-adp plugin config:set <plugin-id> --company-id <company-id> --payload-json '{"configJson":{...}}'
npx soma-adp plugin config:test <plugin-id> --company-id <company-id> --payload-json '{"configJson":{...}}'
npx soma-adp plugin jobs <plugin-id>
npx soma-adp plugin job:runs <plugin-id> <job-id>
npx soma-adp plugin job:trigger <plugin-id> <job-id> [--payload-json '{...}']
npx soma-adp plugin webhook <plugin-id> <endpoint-key> [--payload-json '{...}']
npx soma-adp plugin dashboard <plugin-id>
npx soma-adp plugin bridge:data <plugin-id> --payload-json '{...}'
npx soma-adp plugin bridge:action <plugin-id> --payload-json '{...}'
npx soma-adp plugin bridge:stream <plugin-id> <channel> [--duration-ms 10000]
npx soma-adp plugin data <plugin-id> <key> --payload-json '{...}'
npx soma-adp plugin action <plugin-id> <key> --payload-json '{...}'
npx soma-adp plugin local-folders <plugin-id> --company-id <company-id>
npx soma-adp plugin local-folder:status <plugin-id> <folder-key> --company-id <company-id>
npx soma-adp plugin local-folder:validate <plugin-id> <folder-key> --company-id <company-id> [--payload-json '{...}']
npx soma-adp plugin local-folder:set <plugin-id> <folder-key> --company-id <company-id> --payload-json '{...}'
```

Feedback traces can be fetched directly by ID when automating export workflows:

```sh
npx soma-adp feedback trace <trace-id>
npx soma-adp feedback bundle <trace-id>
```

## Heartbeat Command

`heartbeat run` now also supports context/api-key options and uses the shared client stack:

```sh
npx soma-adp heartbeat run --agent-id <agent-id> [--api-base http://localhost:3100] [--api-key <token>]
```

## Local Storage Defaults

Local Paperclip data lives under the selected instance root. `SOMA_ADP_HOME` chooses the home directory and `SOMA_ADP_INSTANCE_ID` chooses the instance.

```text
~/.soma-adp/                                     # SOMA_ADP_HOME
└── instances/
    └── default/                                  # instance root (SOMA_ADP_INSTANCE_ID)
        ├── config.json                           # runtime config
        ├── .env                                  # instance env file
        ├── db/                                   # embedded PostgreSQL data
        ├── data/
        │   ├── storage/                          # local_disk uploads
        │   └── backups/                          # automatic DB backups
        ├── logs/
        ├── secrets/
        │   └── master.key                        # local_encrypted master key
        ├── workspaces/                           # default agent workspaces
        ├── projects/                             # project execution workspaces
        ├── companies/                            # per-company adapter homes (e.g. codex-home)
        └── codex-home/                           # per-instance codex home (when not company-scoped)
```

Default paths for the canonical install:

- config: `~/.soma-adp/instances/default/config.json`
- embedded db: `~/.soma-adp/instances/default/db`
- logs: `~/.soma-adp/instances/default/logs`
- storage: `~/.soma-adp/instances/default/data/storage`
- secrets key: `~/.soma-adp/instances/default/secrets/master.key`

Override base home or instance with env vars:

```sh
SOMA_ADP_HOME=/custom/home SOMA_ADP_INSTANCE_ID=dev pnpm soma-adp run
```

## Storage Configuration

Configure storage provider and settings:

```sh
pnpm soma-adp configure --section storage
```

Supported providers:

- `local_disk` (default; local single-user installs)
- `s3` (S3-compatible object storage)

When a challenge poll receives HTTP 429, the CLI waits for `Retry-After` and
continues the same challenge. A missing or invalid value uses the normal poll
interval. The wait never extends the original challenge deadline and never
creates another challenge or key. This allows concurrent logins on a shared IP
to complete after the process-local limit clears.

Revocation records use the current key owner and trusted original creation or
approved-challenge company context. Removing a company membership does not
remove that audit history. Revocation and its audit records commit together;
an audit failure leaves the key unchanged so the operation can be retried.
Historical creation rows with a NULL responsible user do not provide trusted
revocation context. The original approved challenge or current authorized
company context can still provide that destination. Client-supplied activity
rows cannot establish key ownership or a revocation audit destination.
