# soma-adp

**Soma Agentic Development Platform**

A self-hosted workspace for getting work done with AI agents. You set the direction, define what good looks like, and make the decisions that need you. Agents break the work down, run it in parallel where they can, and bring back results you can inspect. The task tells you who owns it, what changed, what was verified, and what can happen next.

## Why soma

In neuroscience, the **soma** is the cell body of a neuron. It holds the nucleus and much of the machinery that keeps the cell functioning as it receives and sends signals. That suggested something we wanted from agent software. A session can end, an agent can hand off the work, and the approved intent and evidence still have a home. Open the task and you can see how an idea became a result and why somebody decided it was ready. [National Institute on Drug Abuse neuroscience guide](https://nida.nih.gov/sites/default/files/mediaguide_11_16.pdf#page=48)

We tried one harness after another, along with skill packs, orchestration systems, and development environments. We kept the ideas that held up in daily use and wrote much of the machinery ourselves, especially the review and correction loop, the rules for when dependent work can start, and the handoffs between sessions. We wanted the workspace to stay easy to read even when several agents are working at once.

## Install Soma ADP

Install Git, Node.js 24.11 or later, pnpm 9.15.4, Rust via rustup, and Codex CLI. Clone the repository and build the app.

```sh
git clone https://github.com/notbenflood/soma-adp.git
cd soma-adp
pnpm install --frozen-lockfile
pnpm build
```

Follow the [Studio setup](extras/README.md) to start an empty instance, sign in, and install the workspace sidebar and agent roster.

## How work moves

- **Managers plan and review.** The Manager sets acceptance checks, assigns scoped subtasks to Workers, and reviews their results against those checks. Workers submit what changed, which revision they delivered, and what they checked. Advisors can weigh in on a specific question.
- **The task keeps the record.** The approved outcome and requirements carry forward in their original wording. Assignments, run history, submitted revisions, check evidence, and review decisions stay linked to the work, so the next person or agent can pick up where it left off.
- **Attention follows decisions.** A Worker surfaces a result at **Ready for Review** or asks for a concrete decision at **Blocked**. The Manager can accept a result or return it with a specific correction and a check to rerun. Task links show related work and what depends on the result. Routine activity stays in task history.
- **The Manager chooses how to continue.** Resume an effective session or start fresh from the current brief and verified work. A flagged attempt can go to a separate investigation while the original work moves forward.
- **Skills are reusable and scoped to the agent.** Assign the methods each agent needs. Work stays accessible from project threads on desktop or the task composer on mobile. The app, adapters, workspace plugin, and example agent instructions ship together in source.

## Package layout

| Component | Source |
| --- | --- |
| App server and web interface | [server](server/) and [ui](ui/) |
| Soma ADP sidebar plugin | [Sidebar source](packages/plugins/plugin-superclip/) |
| Studio roster and supplemental skills | [Studio company](extras/starter/company/) |
| Bundled operating skill | [Soma ADP skill](skills/soma-adp/) |

The Studio package includes 44 Direct Codex agents, their reporting hierarchy, role instructions, model settings, and skill assignments. It imports 77 skill snapshots and assigns the bundled operating skill. The package starts with an empty company so you can add your own work and connect your own accounts.

## Credit

soma-adp started with Paperclip’s open-source company, agent, and task model. The upstream copyright and MIT license are preserved. [Paperclip](https://github.com/paperclipai/paperclip) · [LICENSE](LICENSE)

- Paseo showed us what it feels like to keep parallel agent sessions connected to the workspaces they act in. [Paseo](https://github.com/getpaseo/paseo)
- Agency Agents gave us examples of defining a specialist by the work they can own and deliver. [Agency Agents](https://github.com/msitarzewski/agency-agents)
- Steve Yegge’s Beads and Gas Town shaped how we think about dependencies, durable task memory, and picking work back up across sessions. [Beads](https://yegge.ai/essays/introducing-beads-a-coding-agent-memory-system/) · [Gas Town](https://yegge.ai/essays/welcome-to-gas-town/)
- Jeffrey Emanuel’s Agentic Coding Flywheel gave us ways to think about finding useful context in past runs and improving the tools agents rely on. [Agentic Coding Flywheel](https://www.jeffreyemanuel.com/tldr)
- Boris Cherny’s Claude Code workflow reinforced the habit of planning the work, giving the agent a concrete way to check it, and using the result to guide the next pass. [Boris Cherny’s workflow](https://x.com/bcherny/status/2007179832300581177) · [Claude Code verification guidance](https://code.claude.com/docs/en/best-practices#give-claude-a-check-to-run)
