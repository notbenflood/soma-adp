---
name: "design-studies"
slug: "design-studies"
key: "soma-adp/starter/design-studies"
description: "Mandatory gate for visual-design work. Use for any task whose department is Design OR whose deliverable is visual (UI, page, graph render, deck aesthetics). Runs the study-round loop — references, labeled variant tiles, the operator picks IDs, build the pick, screenshot-verify — never build on unpicked aesthetics."
---

# Design Studies

Mandatory gate for visual deliverables. Aesthetics are decided by the operator picking labeled variant IDs, never by the agent defaulting. Exemplar: soma-vault SOMA studies sessions (run logs PMO-7, PMO-12) — 7 productive study rounds.

## Trigger

Any task where department = Design, OR the deliverable is visual: UI, page, graph/chart render, deck aesthetics, marketing artwork.

**Port, don't study, when reusing an existing design.** If the operator asks to reuse a prior/dev page flow, this is NOT a variant-generation problem — skip the Loop. First locate and port the exact old route/template structure, then adapt only the minimum required for the target platform. Approximating the reuse with new copy or layout is the failure mode: it creates avoidable rework (observed on Elevado Shopify theme-copy work, 2026-08-10). Run the Loop only for the genuinely new/undecided parts, if any.

## Loop

Each iteration is a **study round**:

a. **Collect references** — the operator-supplied images/URLs plus product context. Ask if none given.
b. **Generate labeled variant tiles** — pick the tool by surface:
   - **HTML/UI surfaces**: use the vendored superdesign skill (`vendor/superdesign-skill/skills/superdesign/SKILL.md`) in design-shotgun mode — multiple branched variants per round.
   - **Custom rendering** (graphs, canvases, non-HTML output): hand-build comparison canvases per the SOMA studies pattern — same seeded content in every tile, one variable per section, bold variant IDs, lens captions.
c. **Publish for picks** — artifact page or local file. the operator answers with IDs. **Never proceed on unpicked aesthetics.**
d. **Build** exactly the picked spec — no silent additions or "improvements".
e. **Screenshot-verify** the built result against the picked tiles before shipping.
f. **Iterate** rounds until picked. **Ratchet rule:** locked picks are never re-opened without the operator.

## Merge gate (hard — agents never merge)

Codified after two 2026-08-12 violations: an agent auto-merged a rendering change while the studies deciding that exact rendering were still running; and another bundled a 26% layout-density change into a task the operator approved as pure performance work, then merged it unseen. the operator's rule: **always ask for approval before merge.**

- **Agents open PRs. Agents NEVER merge.** Merge requires the operator's explicit instruction in chat ("merge", "ship it") naming that specific PR. Prior approval of the work is not approval of the merge.
- **Ask with evidence.** Before requesting merge, post: PR link + acceptance screenshots + honest note of anything NOT verified. No screenshots → not ready to ask.
- **No visual smuggling.** NEVER bundle a visual/aesthetic change into a task authorized as non-visual (perf, refactor, data, infra). If a non-visual task turns out to need a visual change → stop, ask. Separate PR, separate approval.
- **Studies in flight = freeze.** While study rounds for a decision are open, no PR may ship anything that pre-empts that decision.
- **Locked picks are ratchets.** A pick the operator made from a studies round is never silently re-opened — changing it needs a new round and a new pick.

### Existing enforcement

Honor existing harness permissions and merge safeguards; never route around a blocked merge. Do not modify harness permissions as part of design work. Report unavailable enforcement to its owner; verify native policy before claiming enforcement is active.

## Role lenses

When the task is instrumented with roles (cf. PMO-12), caption each variant with design / product / engineering lens notes so picks carry rationale, not just taste.

## Logging

- Record the skill fire in the run-log `skills` field.
- The task gets a study-round log entry per round (round number, variants shown, IDs picked).

## Vendored tooling

`vendor/superdesign-skill/` (pinned in `vendor/PINS.md`) is a files-only fold: skill + references load standalone with no network dependency. The paid superdesign.dev canvas/CLI service is NOT part of this gate — when its CLI is unavailable, fall back to `references/design-with-your-model.md` methodology or hand-built comparison canvases.
