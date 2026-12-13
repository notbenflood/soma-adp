# Working on Soma ADP

Soma ADP coordinates agent tasks, runs, and reviews. Use this guide when editing the codebase. Use the [Soma ADP skill](skills/soma-adp/SKILL.md) to operate the app.

## Start here

- `server/` owns the API and orchestration. `ui/` owns the React app. `cli/` owns the command line.
- `packages/db/` owns schema and migrations. `packages/shared/` owns shared contracts. `packages/adapters/`, `packages/paperclip-runner/`, and `packages/plugins/` own runtime integrations.
- Run `pnpm install` and `pnpm dev` for local development. Use the [development guide](doc/DEVELOPING.md) for environment setup and `GET /api/health` to check the server.

## Rules for code changes

- Before editing or reviewing, read the nested `AGENTS.md` files that cover your changes. Follow the [repository rules](rules/README.md) marked `alwaysApply` and those whose `globs` match the affected files.
- Enforce company and actor access at the API and service boundaries. Preserve single-assignee tasks, atomic checkout, approval gates, budget stops, and activity logs for mutations. Keep the DB, shared contracts, server, and UI in sync when behavior changes.
- Keep credentials, instance data, chats, task workspaces, backups, and private agent records out of Git and Docker build contexts. Check what will be published, including screenshots, for private data and host-specific details.
- Run the smallest relevant tests first. For broad code changes, run `pnpm -r typecheck`, `pnpm test:run`, and `pnpm build`. Report verification gaps and update docs when behavior or commands change.
- Use the [PR template](.github/PULL_REQUEST_TEMPLATE.md) for PRs. For plans that need to live in the repo, use `doc/plans/YYYY-MM-DD-slug.md`.

## Open the guide that matches your change

| Work | Guide |
| --- | --- |
| Product behavior or requirements | [Product](doc/PRODUCT.md) and the relevant [implementation contract](doc/SPEC-implementation.md) |
| Schema or migrations | [Database migration checklist](doc/DATABASE.md#migration-authoring-checklist) |
| Provider, adapter, or connector | [Runner integration](doc/RUNNER-INTEGRATION-PLAYBOOK.md) or [app connections](doc/connections/CONNECTOR-PLAYBOOK.md) |
| UI | [Design system](DESIGN.md). Use its tokens and run `pnpm check:token-gates`. |
| User journeys, agent access, or Storybook | [Feature and access maps](maps/README.md) or [Storybook catalog](maps/storybook-map/README.md). Update affected maps and run their checks. |
| Telemetry, traces, or run logs | [Data review rules](packages/shared/src/telemetry/README.md#reviewing-data-changes) |
| Skill packaging or Studio alias | [Maintaining runtime skills](doc/DEVELOPING.md#maintaining-runtime-skills) |
| Release packages | [Release guide](doc/RELEASING.md) |
