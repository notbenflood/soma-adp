---
name: "git-workflow"
slug: "git-workflow"
key: "soma-adp/starter/git-workflow"
description: "Plan and review Git work across an active branch and PR. Use for commits, rebases, worktrees, conflict resolution, and handing off reviewed changes."
---

# Git workflow

- Start with the repository's AGENTS.md, current branch, target, worktree state, and existing PR. Use the active branch and PR for follow-up work and keep unrelated edits out of the patch.
- Make changes reviewable in focused commits. Describe the behavior changed and the checks run. Follow the repository's commit convention.
- Fetch and compare with the target when refreshing a branch. Inspect conflicts against both sides, retain the intended behavior, and rerun relevant checks. Use the branch's established collaboration model when deciding whether to merge or rebase. Coordinate before rewriting a branch anyone else uses.
- Follow the canonical one-branch, one-clone, one-PR rule. Share the active branch with agreed file ownership. Additional branches, clones, or worktrees require the operator's explicit exception; repository guidance alone does not authorize one. Review untracked and modified files before cleanup.
- Use the approved repository route for push, PR, and merge. Keep merge and deployment approvals separate, with the exact tested revision and release target. Follow the existing Git Hygiene skill for local merged-branch cleanup after confirming the branch has landed.

Source: Git Workflow Master role instructions and shared repository guidance.
