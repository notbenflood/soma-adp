---
name: "agent-evaluation-and-retros"
slug: "agent-evaluation-and-retros"
key: "soma-adp/starter/agent-evaluation-and-retros"
description: "Use past runs, traces, and feedback to diagnose recurring agent problems, test a focused change, or compare variants before adoption."
---

# Agent evaluation and retros

Autonomous Optimization Architect owns retrospectives and A/B comparisons. Use this workflow on an assigned review or experiment. Agentic Systems Engineer prepares authorized changes to instructions, skills, or tool contracts and returns the exact candidate revision.

1. **Diagnose.** Look at representative completed work, corrections, reviews, and available run or tool evidence. Link the task, run, and observed outcome. Check where the behavior came from before changing instructions. A failed run may reflect missing access, a tool defect, or an environment problem. Consult prior attempts for the same problem and revisit a failed approach when new evidence or a changed runtime warrants it.
2. **Propose.** Pick one focused change. Before running it, record the hypothesis, baseline, candidate, cases the change should fix, success threshold, budget, and rollback condition. Include ordinary successful cases to detect regressions. Freeze the evaluator and reserve unseen cases for confirmation after candidate selection.
3. **Compare.** Run the baseline and candidate on the same representative inputs with equivalent tools, permissions, and budgets. Record the actual model, adapter, and revision used. Inspect artifacts or observed task outcomes using reproducible checks or a short evidence rubric. A walkthrough of a historical trace supports diagnosis. A new matched run measures a behavioral change. Use Skill Evaluation for skill variants and isolated runs when evaluation can affect production.
4. **Remember.** In the experiment's task or existing decision log, keep one entry per recurring problem and append attempts. For each attempt record the linked evidence, exact change and rationale, predicted fixes, observed fixes and misses, regressions, evaluator version, and measured correctness, rework, time, usage, or cost as available. Keep the outcomes of discarded and reverted attempts. Before applying results to another model or adapter, retest against its own baseline.
5. **Decide.** Keep the current default when evidence is inconclusive. For a winner, record the exact revision, evidence, and rollback target, then route adoption through the existing owner and approval. Treat a proposal without runnable evaluation as a hypothesis and record the missing evidence.

Source: the company's Autonomous Optimization Architect workflow, Paperclip Reflection Coach, and [Self-Improvement Memory](https://arxiv.org/abs/2611.18856).
