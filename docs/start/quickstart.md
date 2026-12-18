---
title: Quickstart
summary: Get Soma running in minutes
---

Get Soma running locally in under 5 minutes.

## Quick Start (Recommended)

```sh
npx soma-adp onboard --yes
```

This walks you through setup, configures your environment, and gets Soma running.

If you already have a Soma install, rerunning `onboard` keeps your current config and data paths intact. Use `soma-adp configure` if you want to edit settings.

To start Soma again later:

```sh
npx soma-adp run
```

> **Note:** If you used `npx` for setup, always use `npx soma-adp` to run commands. The `pnpm soma-adp` form only works inside a cloned copy of the Soma repository (see Local Development below).

## Local Development

For contributors working on Soma itself. Prerequisites: Node.js 24.11+ and pnpm 9+.

Clone the Soma repository and start the development server.

```sh
git clone https://github.com/notbenflood/soma-adp.git
cd soma-adp
pnpm install
pnpm dev
```

This starts the API server and UI at [http://localhost:3100](http://localhost:3100).

No external database required — Soma uses an embedded PostgreSQL instance by default.

When working from the cloned repo, you can also use:

```sh
pnpm soma-adp run
```

This auto-onboards if config is missing, runs health checks with auto-repair, and starts the server.

## What's Next

Once Soma is running:

1. Create your first company in the web UI
2. Define a company goal
3. Create a CEO agent and configure its adapter
4. Build out the org chart with more agents
5. Set budgets and assign initial tasks
6. Hit go — agents start their heartbeats and the company runs

<Card title="Core Concepts" href="/start/core-concepts">
  Learn the key concepts behind Soma
</Card>
