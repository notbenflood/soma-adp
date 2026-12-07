# Superclip

**A Paperclip fork for rolling out AI at work.** Give employees a familiar task inbox, clear next steps, and shared playbooks. Give leads a record of who owns the work, what agents delivered, and where someone needs help.

## Install from a terminal

Install **Git**, **Node.js 24.11+**, **pnpm 9.15.4**, and **Rust via rustup**. Then run:

```sh
git clone https://github.com/notbenflood/superclip.git && cd superclip && pnpm install --frozen-lockfile && pnpm build
pnpm dev:once
```

In a second terminal at the repository root, install the built plugin in that local instance.

```sh
pnpm superclip:install --api-base http://127.0.0.1:3100
```

Open [the local web app](http://127.0.0.1:3100) and create a company. You can explore the workspace before connecting a model provider. A real agent run needs the provider login or API credential for your chosen adapter.

The [example company and Docker files](extras/README.md) are also available. Use your own instance configuration, credentials, and data directory.

## Before and after

The same fictional enablement workspace in stock Paperclip and Superclip.

| Stock Paperclip | Superclip |
| --- | --- |
| [![Stock Paperclip task workspace](docs/images/superclip/paperclip-before.png)](docs/images/superclip/paperclip-before.png) | [![Superclip with project threads and a streamlined task composer](docs/images/superclip/superclip-after.png)](docs/images/superclip/superclip-after.png) |

## What I built

- **A task-first workspace.** Project threads live in the sidebar, mobile starts at a new task, and supported model and reasoning options sit in the composer.
- **A handoff that keeps work moving.** When a specialist reports Ready for Review, the parent receives the result and can continue on the original thread. The specialist stays available for follow-up.
- **Tools to manage a growing roster.** Bulk edits and reporting-line search help teams configure roles. Shared skills store the repeatable parts of the work.
- **A bundled Superclip plugin.** The app, adapters, workspace plugin, and example agent instructions ship together in source.

## An AI enablement playbook

Superclip can be the work surface for an enablement program across Claude, Gemini in Google Workspace, and other approved enterprise AI tools.

| Program | How I’d use Superclip |
| --- | --- |
| Role-based learning | Give everyday users one approved task to try. Give champions a role-specific playbook. Give builders a workflow that covers setup, evaluation, and review. |
| Knowledge base | Keep policy, FAQs, and training in Confluence. Turn proven prompts and use cases into reusable skills with an owner and review date. |
| Champions and rollout | Pilot with champions from each business unit. Review where tasks stall with the rollout lead and update the training and communications for the next wave. |
| Everyday learning | Demonstrate workflows in workshops and office hours. Send repeat questions from Slack to a maintained guide and show employees how to reuse it on their next task. |
| Fluency and impact | Work with Analytics on first successful use, repeat use, and common blockers by team and persona. Use proficiency exercises to decide where more training is needed. |
| Tool changes | Try new features on representative tasks and update guides once a change is useful, repeatable, and approved. |

The workspace uses fictional demo data. The enablement playbook describes proposed practices, so teams can adapt it to their own tools and policies.

## Skills and agent templates

The clone includes the bundled [skills](skills/) and [example agent instructions](extras/starter/company/). With the default settings, create a company and open **Settings → Skills**. Paperclip registers the bundled skills in that company automatically. Assign the skills you need to your agents, or import an example company to start with its declared skill assignments.

If you configure a separate shared library using `PAPERCLIP_SKILLS_ROOT`, Paperclip uses that library for skill sources. Import its additional skills through Settings. Keep live agent instructions, assignments, and instance settings in your local installation.

Keep one editable source per skill. Edit repo-owned skills in `skills/` and shared local skills in their configured library. An optional `skills.local` link gives contributors access to that library from the checkout and is ignored by Git.

If a shared local skill is selected for public release, publish a reviewed snapshot of its files and update the snapshot from the library when releasing a new revision. Edit the skill in the library. Review the full release diff for private data and machine-specific dependencies.

## Credit

Superclip builds on [Paperclip](https://github.com/paperclipai/paperclip). The upstream copyright and MIT license are preserved in [LICENSE](LICENSE).
