---
name: "skill-evaluation"
slug: "skill-evaluation"
key: "soma-adp/starter/skill-evaluation"
description: "Decide whether a recurring workflow needs a skill, and measure the value of an existing or proposed skill with a matched baseline."
---

# Skill evaluation

Use for a decision to adopt, revise, or retire a skill. Agentic Systems Engineer prepares candidate revisions and verifiable cases. Autonomous Optimization Architect owns the comparison and recommendation.

## Decide what to capture

During a retro or skill review, identify which steps actually recur or cause rework. Check the installed skill library before drafting. Reuse or improve a close fit. A new skill earns its place when it captures a repeatable decision or procedure that available tools and guidance can support. Base the draft on observed work and measure it below.

## Compare the runs

1. Choose representative prompts and input fixtures, including one case where the skill's behavior should matter. Set acceptance criteria and material tradeoffs before inspecting results. Record the exact skill revision, model, reasoning, tool permissions, and budget.
2. For each case, run the same prompt and input in separate fresh sessions. Hold the harness, model, configuration, other skills, access, and budget constant. Provide the target skill in one arm and exclude it from discovery and startup context in the baseline. For a revision comparison, use the prior version as the baseline. Run matched pairs close together. Repeat when variance could change the decision.
3. In Paperclip, use Skill Studio to test a pinned skill version when that fits. A no-skill baseline needs a separate matching session with the target actually absent. Check the effective skill inventory or run evidence in each arm. Avoid changing a live agent's ordinary assignments for a comparison. If the baseline cannot be isolated, report the limitation and draw no controlled comparison.
4. Grade blind with the same rubric where practical. Inspect actual task artifacts and behavior. Prefer reproducible checks. Report pass rate, failure patterns, rework, elapsed time, and measured token use or cost when available. Separate score changes from latency and cost tradeoffs. Review individual cases and explain whether to keep, revise, or retire the skill.

For repeated runs, the [benchmark helper](scripts/aggregate_benchmark.py) summarizes paired grades offline. See [result format](references/result-format.md). Keep eval outputs in the task's designated output directory.

Adapted from the evaluation workflow in [Anthropic Skill Creator](https://github.com/anthropics/skills/blob/b29e7cf65e5cb78a5ac33d582270551bc74a14eb/skills/skill-creator/SKILL.md), pinned in SOMA. The bundled helper is adapted from the same revision under Apache-2.0.

The capture checklist is adapted from [Skill Genie's skill-or-not](https://github.com/danielrosehill/Skill-Genie/blob/f2c2dde312d9cef9e84c4efb1474c3506c3291bf/skills/skill-or-not/SKILL.md) under the MIT License. See [Skill Genie license](LICENSE-skill-genie.txt).
