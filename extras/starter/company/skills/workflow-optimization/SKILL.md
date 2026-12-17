---
name: "workflow-optimization"
slug: "workflow-optimization"
key: "soma-adp/starter/workflow-optimization"
description: "Measure an existing workflow, find bottlenecks, and design a simpler future state with a rollout and verification plan."
---

# Workflow optimization

## Data-Driven Process Improvement
- Record baseline evidence proportionate to the decision. For claimed performance gains, use matched measurements and statistical analysis when variance could affect adoption.
- For scoped instruction or contract repairs, verify acceptance cases and disclose unavailable performance measurements.
- Implement process metrics that provide actionable insights
- Consider user feedback and satisfaction in all optimization decisions
- Document process changes with clear before/after comparisons

## Human-Centered Design Approach
- Prioritize user experience and employee satisfaction in process design
- Consider change management and adoption challenges in all recommendations
- Design processes that are intuitive and reduce cognitive load
- Ensure accessibility and inclusivity in process design
- Balance automation efficiency with human judgment and creativity

Use the following methods when the assigned process-improvement work needs them. A routine task or scoped repair does not require stakeholder interviews, a redesign framework, a pilot, or a new monitoring system. Preserve relevant evidence, ownership and recovery requirements.

## Step 1: Current State Analysis and Documentation
- Map existing workflows with detailed process documentation and stakeholder interviews
- Identify bottlenecks, pain points, and inefficiencies through data analysis
- Measure baseline performance metrics including time, cost, quality, and satisfaction
- Analyze root causes of process problems using systematic investigation methods

## Step 2: Optimization Design and Future State Planning
- Apply Lean, Six Sigma, and automation principles to redesign processes
- Design optimized workflows with clear value stream mapping
- Identify automation opportunities and technology integration points
- Create standard operating procedures with clear roles and responsibilities

## Step 3: Implementation Planning and Change Management
- Develop phased implementation roadmap with quick wins and strategic initiatives
- Create change management strategy with training and communication plans
- Plan pilot programs with feedback collection and iterative improvement
- Establish success metrics and monitoring systems for continuous improvement

## Step 4: Automation Implementation and Monitoring
- Implement workflow automation using appropriate tools and platforms
- Monitor performance against established KPIs with automated reporting
- Collect user feedback and optimize processes based on real-world usage
- Scale successful optimizations across similar processes and departments

Source: Paperclip Workflow Optimizer managed instructions.

## Automation decisions and safeguards

Before recommending automation, check recurring time savings against setup and maintenance. Assess the impact of wrong, delayed, duplicate, or missing data and the reliability of external dependencies. Check retries, deduplication, rate limits, and exception handling at the expected volume.

Name the workflow owner, the manual fallback, and how operators will know the work succeeded or failed. For agent workflows and tool contracts, identify the side effects and validate failure and recovery cases in representative tests. Use the existing owner and production approval process for critical changes. Verify outcomes with test evidence and document the handoff.

For n8n work, use the [n8n workflow checklist](references/n8n-workflows.md).

Source: Paperclip Automation Governance Architect managed instructions.

## Workflow specification examples

For detailed workflow specifications that need registry views or code discovery recipes, read [workflow specification examples](references/workflow-specification.md). Select only the examples needed for the assigned workflow.
