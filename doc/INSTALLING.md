# Installing Soma

Soma supports a managed installation, an ephemeral `npx` tryout, a
traditional global npm installation, and development from a source checkout.
The managed installation is recommended because it provides atomic updates,
rollback, git-ref installs, and a stable entrypoint for the background service.

## Recommended Install

On macOS, Linux, or WSL2, run the installer from the Soma repository.

```sh
git clone https://github.com/notbenflood/soma-adp.git
cd soma-adp
bash scripts/install.sh
```

Source installation requires Git, Corepack, and Rust with Cargo. The installer
checks the platform and Node.js version, then builds and installs the CLI. Run `bash scripts/install.sh --help` for options and
`bash scripts/install.sh --dry-run --no-prompt --no-onboard` to inspect the installation plan.
Use `--no-prompt --no-onboard` for unattended installation without starting setup.

The installer confirms commands that require elevated privileges. Third-party
Node.js bootstrap scripts are pinned and SHA-256 verified before execution.
With an installed Soma CLI, use `soma-adp install --ref <tag-or-commit>`
to select a reviewed source revision.

Each installer flag also has a `SOMA_ADP_INSTALL_*` environment-variable
equivalent. This helps where passing arguments through a pipe is awkward.

Codex ACP workspace sessions enable networking so agents can report task outcomes.
To disable it explicitly, set `extraArgs` to
`["-c", "sandbox_workspace_write.network_access=false"]`, or set
`env.SOMA_ADP_CODEX_ACP_NETWORK_ACCESS="false"`. Execution-target network denial
also remains enforced. Read-only ACP mode remains read-only.

## Node runtime used by background services

Check the Node executable used by the running service, not only `node --version`
in an interactive shell. Systemd and launchd do not load shell version-manager
configuration. A newer Node installed elsewhere does not upgrade a running
service or change a custom startup script's `PATH`.

Managed installs pin the validated Node executable in the `soma-adp` shim
and prepend its directory to `PATH` for child tools, including ACP servers with
an `/usr/bin/env node` shebang. Re-run the installer using the supported
Node runtime after changing runtime installations, then restart the service.
For example, put the supported Node's bin directory first on `PATH` and run
`npx soma-adp@latest install --yes`. Do not use the old managed shim to
re-pin Node: it intentionally continues launching its previously pinned runtime.
Installs and updates refresh existing managed shims in place. Updates reject an
unsupported running Node before installing or activating a payload; read-only
update checks and rollback remain available for recovery. Global npm installs and
source checkout services must configure their own executable and child-process `PATH`.

For custom service wrappers, use an absolute, supported Node executable and put
that executable's directory first on `PATH`. Keep required existing PATH entries.
On Linux, verify the running executable with `/proc/<server-pid>/exe`; an
interactive shell version check alone is insufficient. Use the guarded restart
procedure in [DEVELOPING.md](DEVELOPING.md#hot-restart-deploys) when jobs are active.

Legacy local adapters default to ACP, including configurations with no `engine`
field or the old `auto` value. An unavailable ACP runtime fails the run and the
agent environment test with a setup error; it never silently changes engines.
Repair the reported prerequisite or explicitly select `engine: cli`. Local
filesystem/network confinement and in-place Codex workspaces require explicit
CLI selection. CLI sandbox defaults and explicit restrictions are described in
the adapter configuration documentation.

## Managed Install Layout

Managed code is separate from instance data:

```text
~/.soma-adp/cli/
├── install.json
├── current -> installs/npm/2026.720.0
└── installs/
    ├── npm/<version>/
    └── git/<sha12>/

~/.local/bin/soma-adp
```

The `soma-adp` shim remains stable while `current` switches atomically
between complete payloads. Soma keeps the two previous managed payloads
for rollback. Configuration, databases, uploads, logs, secrets, and workspaces
remain under `~/.soma-adp/instances/` and are not stored inside CLI payloads.

If `~/.local/bin` is not on `PATH`, the installer offers to update the relevant
shell startup file when running interactively. Non-interactive installs print
the exact `export PATH` command instead of editing shell files silently.

## Install Sources

Install the current stable release:

```sh
npx --registry https://registry.npmjs.org soma-adp install
```

Install canary or pin an exact published version:

```sh
npx --registry https://registry.npmjs.org soma-adp install --canary
npx --registry https://registry.npmjs.org soma-adp install --version 2026.720.0
```

Install a branch, tag, or commit from GitHub:

```sh
npx --registry https://registry.npmjs.org soma-adp install --ref master
npx --registry https://registry.npmjs.org soma-adp install --ref v2026.720.0
npx --registry https://registry.npmjs.org soma-adp install --ref <commit-sha>
```

Use a fork by adding `--repo owner/repository`:

```sh
npx --registry https://registry.npmjs.org soma-adp install \
  --repo your-org/soma-adp \
  --ref your-branch
```

Git-ref installs resolve the requested ref to an exact commit before building.
Review and trust the repository and ref: installing a git ref executes that
revision's package installation and release build scripts on your machine.

## Onboarding And The Service

Run onboarding after a non-interactive installation:

```sh
soma-adp onboard
```

Interactive onboarding asks whether Soma should run as a background
service when the platform supports one. Automated onboarding deliberately does
not install a service unless explicitly requested:

```sh
soma-adp onboard --yes                    # configure only; no service install
soma-adp onboard --yes --install-service  # explicit automation opt-in
soma-adp onboard --yes --no-install-service
```

After onboarding installs and starts the service, it waits for the service to
report its selected runtime port and then prints the dashboard URL. Interactive
terminals open that URL in the default browser; headless and non-interactive
runs print the URL without trying to launch a browser.

Service commands are namespaced:

```sh
soma-adp service install
soma-adp service status
soma-adp service start
soma-adp service stop
soma-adp service restart
soma-adp service logs -f
soma-adp service uninstall
```

Soma uses a systemd user service on Linux and WSL2 systems with user
systemd, and a LaunchAgent on macOS. Containers, WSL1, and systems without a
supported user service manager receive foreground `soma-adp run` guidance
instead of a hard failure.

The service uses the stable managed-install shim, restarts after crashes, and
can start on login. On Linux, service installation may offer to enable user
lingering so it can continue without an active login session. The command
explains and confirms that system-level action before running it.

Use one server process per instance. `soma-adp run` refuses to start when
the same instance is already supervised; stop the service first or use
`--force` only when you intentionally accept the single-writer risk.

## Update And Rollback

Update according to the source and channel recorded in the install manifest:

```sh
soma-adp update
```

Select a different release source explicitly:

```sh
soma-adp update --latest
soma-adp update --canary
soma-adp update --version 2026.720.0
```

Managed updates create a database backup before switching payloads, verify the
new CLI, atomically flip `current`, and restart an installed service. A failed
install or verification leaves the previous payload active.

If the service is stopped, start it with `soma-adp service start` before
updating so Soma can take the safety backup. Use
`soma-adp update --no-backup` only when you intentionally accept updating
without that rollback safeguard. A never-onboarded instance with no config or
instance data skips the backup automatically because there is nothing to save.

Roll back to the previous retained payload:

```sh
soma-adp update --rollback
```

The `upgrade` command is an alias for `update`. Exact versions and commit SHAs
are pinned; provide a new target when you want them to move.

## Other Installation Methods

Ephemeral tryout with no managed install:

```sh
npx --registry https://registry.npmjs.org soma-adp onboard --yes
```

Traditional global npm install:

```sh
npm install --global --registry https://registry.npmjs.org soma-adp
soma-adp onboard
```

Source checkout for development:

```sh
git clone https://github.com/notbenflood/soma-adp.git
cd soma-adp
pnpm install
pnpm dev
```

The managed `soma-adp update` command can update managed and global npm
installs. For source checkouts it reports the appropriate git workflow instead
of modifying the checkout automatically.

## Diagnose An Installation

Run:

```sh
soma-adp doctor
soma-adp service status
```

`doctor` checks the managed install store, manifest, `current` link, shim,
`PATH`, Node.js version, and service state. Service diagnostics cover unit-file
presence and drift, running state, configured port ownership, and the running
server version.

The CLI and server also print a non-blocking startup warning when Node.js is
below the supported minimum. Upgrade Node.js with a version manager or follow
the downloaded `install.sh` workflow under **Recommended Install**. Do not use
the piped form for this repair because it requires a supported Node.js runtime
before it starts.

## Uninstall

Remove the background service and managed CLI payloads:

```sh
soma-adp service uninstall
soma-adp uninstall
```

`soma-adp uninstall` removes the managed shim, manifest, and CLI payloads.
It deliberately preserves `~/.soma-adp/instances/`, including configuration,
databases, uploads, logs, secrets, backups, and workspaces. Back up and remove
that data separately only when you intend to delete the Soma instance.
