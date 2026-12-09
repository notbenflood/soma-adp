# soma-adp

**Soma Agentic Development Platform**

A self-hosted workspace for getting work done with AI agents. You set the direction, define what good looks like, and make the decisions that need you. Agents break the work down, run it in parallel where they can, and bring back results you can inspect. The task tells you who owns it, what changed, what was verified, and what can happen next.

## Why soma

In neuroscience, the **soma** is the cell body of a neuron. It holds the nucleus and much of the machinery that keeps the cell functioning as it receives and sends signals. That suggested something we wanted from agent software. A session can end, an agent can hand off the work, and the approved intent and evidence still have a home. Open the task and you can see how an idea became a result and why somebody decided it was ready. [National Institute on Drug Abuse neuroscience guide](https://nida.nih.gov/sites/default/files/mediaguide_11_16.pdf#page=48)

We tried one harness after another, along with skill packs, orchestration systems, and development environments. We kept the ideas that held up in daily use and wrote much of the machinery ourselves, especially the review and correction loop, the rules for when dependent work can start, and the handoffs between sessions. We wanted the workspace to stay easy to read even when several agents are working at once.

## Install from a terminal

Install **Git**, **Node.js 24.11+**, **pnpm 9.15.4**, and **Rust via rustup**. Then run:

```sh
git clone https://github.com/notbenflood/soma-adp.git && cd soma-adp && pnpm install --frozen-lockfile && pnpm build
pnpm dev:once
```

In a second terminal at the repository root, install the built plugin in that local instance.

```sh
pnpm superclip:install --api-base http://127.0.0.1:3100
```

Open [the local web app](http://127.0.0.1:3100) and create a company. You can explore the workspace before connecting a model provider. A real agent run needs the provider login or API credential for your chosen adapter.

The [example company and Docker files](extras/README.md) are also available. Use your own instance configuration, credentials, and data directory.

## Before and after

The same fictional enablement workspace in stock Paperclip and soma-adp.

| Stock Paperclip | soma-adp |
| --- | --- |
| [![Stock Paperclip task workspace](docs/images/superclip/paperclip-before.png)](docs/images/superclip/paperclip-before.png) | [![soma-adp with project threads and a streamlined task composer](docs/images/superclip/superclip-after.png)](docs/images/superclip/superclip-after.png) |

## How work moves

- **Managers plan and review.** The Manager sets acceptance checks, assigns scoped subtasks to Workers, and reviews their results against those checks. Workers submit what changed, which revision they delivered, and what they checked. Advisors can weigh in on a specific question.
- **The task keeps the record.** The approved outcome and requirements carry forward in their original wording. Assignments, run history, submitted revisions, check evidence, and review decisions stay linked to the work, so the next person or agent can pick up where it left off.
- **Attention follows decisions.** A Worker surfaces a result at **Ready for Review** or asks for a concrete decision at **Blocked**. The Manager can accept a result or return it with a specific correction and a check to rerun. Task links show related work and what depends on the result. Routine activity stays in task history.
- **The Manager chooses how to continue.** Resume an effective session or start fresh from the current brief and verified work. A flagged attempt can go to a separate investigation while the original work moves forward.
- **Skills are reusable and scoped to the agent.** Assign the methods each agent needs. Work stays accessible from project threads on desktop or the task composer on mobile. The app, adapters, workspace plugin, and example agent instructions ship together in source.

## An AI enablement playbook

soma-adp can be the work surface for an enablement program across Claude, Gemini in Google Workspace, and other approved enterprise AI tools.

| Program | How teams can use soma-adp |
| --- | --- |
| Role-based learning | Give everyday users one approved task to try. Give champions a role-specific playbook. Give builders a workflow that covers setup, evaluation, and review. |
| Knowledge base | Keep policy, FAQs, and training in Confluence. Turn proven prompts and use cases into reusable skills with an owner and review date. |
| Champions and rollout | Pilot with champions from each business unit. Review where tasks stall with the rollout lead and update the training and communications for the next wave. |
| Everyday learning | Demonstrate workflows in workshops and office hours. Send repeat questions from Slack to a maintained guide and show employees how to reuse it on their next task. |
| Fluency and impact | Work with Analytics on first successful use, repeat use, and common blockers by team and persona. Use proficiency exercises to decide where more training is needed. |
| Tool changes | Try new features on representative tasks and update guides once a change is useful, repeatable, and approved. |

The workspace uses fictional demo data. The enablement playbook describes proposed practices, so teams can adapt it to their own tools and policies.

## Skills and agent templates

The clone includes the bundled [skills](skills/) and [example agent instructions](extras/starter/company/). With the default settings, create a company and open **Settings → Skills**. soma-adp registers the bundled skills in that company automatically. Assign the skills you need to your agents, or import an example company to start with its declared skill assignments.

If you configure a separate shared library using `PAPERCLIP_SKILLS_ROOT`, soma-adp uses that library for skill sources. Import its additional skills through Settings. Keep live agent instructions, assignments, and instance settings in your local installation.

Keep one editable source per skill. Edit repo-owned skills in `skills/` and shared local skills in their configured library. An optional `skills.local` link gives contributors access to that library from the checkout and is ignored by Git.

If a shared local skill is selected for public release, publish a reviewed snapshot of its files and update the snapshot from the library when releasing a new revision. Edit the skill in the library. Review the full release diff for private data and machine-specific dependencies.

## Credit

soma-adp started with Paperclip’s open-source company, agent, and task model. The upstream copyright and MIT license are preserved. [Paperclip](https://github.com/paperclipai/paperclip) · [LICENSE](LICENSE)

Earlier review discussions and pull requests are available in the original Superclip repository. [Superclip pull requests](https://github.com/notbenflood/superclip/pulls?q=is%3Apr)

- Paseo showed us what it feels like to keep parallel agent sessions connected to the workspaces they act in. [Paseo](https://github.com/getpaseo/paseo)
- Agency Agents gave us examples of defining a specialist by the work they can own and deliver. [Agency Agents](https://github.com/msitarzewski/agency-agents)
- Steve Yegge’s Beads and Gas Town shaped how we think about dependencies, durable task memory, and picking work back up across sessions. [Beads](https://yegge.ai/essays/introducing-beads-a-coding-agent-memory-system/) · [Gas Town](https://yegge.ai/essays/welcome-to-gas-town/)
- Jeffrey Emanuel’s Agentic Coding Flywheel gave us ways to think about finding useful context in past runs and improving the tools agents rely on. [Agentic Coding Flywheel](https://www.jeffreyemanuel.com/tldr)
- Boris Cherny’s Claude Code workflow reinforced the habit of planning the work, giving the agent a concrete way to check it, and using the result to guide the next pass. [Boris Cherny’s workflow](https://x.com/bcherny/status/2007179832300581177) · [Claude Code verification guidance](https://code.claude.com/docs/en/best-practices#give-claude-a-check-to-run)
