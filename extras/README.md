# Superclip examples

Superclip builds on [Paperclip](https://github.com/paperclipai/paperclip). This directory contains a Docker configuration and a fictional starter company you can import.

## The idea in one minute

Think of a LEGO set and your own box of favorite pieces.

- **The set** is this public repo. Everyone gets the same one.
- **Your box** is your own private stuff: your agents, settings, logins and database. It never goes in this repo.

Suggested folders on your computer (the names are only a convention):

```
paperclip/
  app/      this repo (git clone)
  config/   your own PRIVATE config repo: your agents and settings (optional)
  data/     the live database, uploads and secrets. Never put this in Git.
```

## What is in `extras/`

| Path | What it is |
| --- | --- |
| `docker/compose.yml` | One command to run Paperclip in Docker, the same on Mac, Windows and Linux. |
| `docker/.env.example` | The two secrets and optional settings. Copy to `.env`. |
| `starter/company/` | A ready-made team of 179 agents (a standard Paperclip company package). |
| `starter/build_starter_package.py` | The tool that rebuilds that package from a live company, removing personal paths and settings. |

## Run it (Mac or Windows)

You need: **Docker Desktop**, **Git**. On Windows, Docker Desktop uses WSL2 (it will offer to set that up).

1. **Give Docker enough memory** (Docker Desktop → Settings → Resources; on Windows with WSL2, set `memory=12GB` in `%UserProfile%\.wslconfig`). Building Paperclip can run out of memory at 8 GB. Use 12 to 16 GB.
2. **Get the code**
   ```
   mkdir paperclip && cd paperclip
   git clone https://github.com/notbenflood/superclip.git app
   mkdir data
   cd app/extras/docker
   ```
3. **Create your secrets.** Copy `.env.example` to `.env` and fill in the two secret values once. Keep them; do not change them later.
   - Mac/Linux: `openssl rand -hex 32` (run it twice)
   - Windows PowerShell: `-join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) })` (run it twice)
4. **Start it:** `docker compose up -d --build` (the first build takes a while).
5. **Open <http://localhost:3100>.** Create your own account, then click **Claim this instance** to become the admin. Keep the port at 3100 (changing it also needs matching trusted-origin settings that are not set up here).
6. **Load the starter agents** (from the same `extras/docker` folder):
   ```
   docker compose exec paperclip node cli/node_modules/tsx/dist/cli.mjs cli/src/index.ts auth login --api-base http://localhost:3100
   ```
   It prints a link. Open it in your browser, signed in, and approve. Then:
   ```
   docker compose exec paperclip node cli/node_modules/tsx/dist/cli.mjs cli/src/index.ts company import /starter/company --api-base http://localhost:3100 --target new --include company,agents --yes
   ```
   It prints a harmless warning that the CEO's skills "are not present in the package": those skills come with the app. Do not add `skills` to `--include`.
7. **Connect Claude** in the Paperclip UI (Connect an account), or put an `ANTHROPIC_API_KEY` in `.env`.

All 179 agents arrive **paused**, with no automatic timers, so nothing runs or spends your usage until you assign work or unpause an agent.

## Your private config

Keep your own agents and settings in a separate **private** Git repo, in the `config/` folder next to `app/`. To save your agents, use Paperclip's own export and commit the result there:

```
docker compose exec paperclip node cli/node_modules/tsx/dist/cli.mjs cli/src/index.ts company export <COMPANY_ID> --out /paperclip/export --include company,agents --force
```

The export lands in `data/export/`. It includes agent instructions, reporting lines, and saved skill references. Add `skills` to `--include` only when you want the export to include skill content. Review private exports before committing them to a private repository, since instructions can contain sensitive details.

For the public starter pack, run `starter/build_starter_package.py` on a configuration-only export. It rejects project and task data and strips the exported skill directory. Review the starter pack before committing it. Ship any additional public skills from the repo's `skills/` directory.

## What has and has not been tested

Tested on a Mac with Docker Desktop: the image builds, starts, creates a first account, claims the instance, imports all 179 agents (all paused), and upgrades a database copy from an older version cleanly.

**Not tested:** Windows, signing agents in to Claude inside the container, and agents working in your own folders (mount them with `WORKSPACES_DIR` in `.env`; they appear inside the container at `/workspaces`).

## Notes

- Imported agents use Paperclip's current Claude setup (the "Paperclip Runner" with Claude), model `claude-sonnet-5-5`. Change models per agent in the UI.
- Agents run with permissions approved automatically, which is how unattended runs work. Point them only at folders you are comfortable with.
- Optional settings that point at your own machine live in environment variables, never in the repo. For example `PAPERCLIP_PLAYWRIGHT_TOOL_ROOT` enables the shared-browser tab if you have the Playwright tool, and `PAPERCLIP_SHARED_COMMUNICATION_POLICY_PATH` injects your own communication-style file into agent runs. Both are off when unset.

## Starter agent attribution

The example company includes role instructions adapted from [Agency Agents](https://github.com/msitarzewski/agency-agents/blob/main/LICENSE).

<details>
<summary>Agency Agents license</summary>

```text
MIT License

Copyright (c) 2025 AgentLand Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

</details>
