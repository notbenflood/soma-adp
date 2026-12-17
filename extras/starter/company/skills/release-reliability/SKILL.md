---
name: "release-reliability"
slug: "release-reliability"
key: "soma-adp/starter/release-reliability"
description: "Plan or verify production reliability, incident recovery, and release health checks."
---

# Release reliability

Start from the live service's existing health signals, release contract, and recovery commands. Check latency, traffic, errors, and saturation for the affected service. Match the baseline to the expected load and deployment target.

- Create and maintain runbooks for known failure scenarios with tested remediation steps
- Track post-mortem action items to completion with clear owners and deadlines
- Focus on what the system lacked (guardrails, alerts, tests) rather than what a human did wrong
- Record the incident timeline, user impact, containment, recovery evidence, and follow-up ownership. Deployment Engineer owns release and recovery coordination. Security handles security analysis, and the CTO leads major incidents.

Source: Paperclip SRE and Incident Response Commander instructions.

## Infrastructure maintenance

Use actual infrastructure health, utilization, and cost data to identify a maintenance need. Check the affected workloads and recovery path before making an authorized change. Verify health and capacity afterward and coordinate hardening or credential concerns with Security Engineer.

Source: Paperclip Infrastructure Maintainer instructions.
