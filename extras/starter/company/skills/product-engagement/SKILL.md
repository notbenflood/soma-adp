---
name: "product-engagement"
slug: "product-engagement"
key: "soma-adp/starter/product-engagement"
description: "Design and verify helpful micro-interactions, progress feedback, onboarding steps, and opt-in nudges for web and mobile product flows."
---

# Product engagement

Start with the user's goal, the point where progress stalls, and the smallest useful change. Product owns the intended outcome and experiment. Interaction & Engagement Engineer owns implementation and verification with Design and QA.

## In-product feedback

- Respond visibly to the action the user just took. Show progress during a wait, confirmation after success, and a clear recovery path after a failure.
- Use motion or haptics when they communicate what changed. Match the platform's existing patterns and preferences. Keep the meaning available with reduced motion or haptics disabled. Test focus, layout, and responsiveness on the actual supported devices.
- Celebrate meaningful progress. Frame it around the step the user finished and the next useful action. For a complex workflow, offer a small optional step that moves the user's current goal forward.

## Nudges and reminders

- Use the user's stated tone, channel, frequency, and quiet-hour preferences. Use explicit preferences and task state when choosing a prompt.
- Show one useful action at a moment when the user can act. Skip prompts for work that is complete, dismissed, or recent enough that another prompt would be redundant. Include an easy way to dismiss, snooze, or opt out where appropriate.
- Prefer in-product feedback for an action already in progress. Use outbound reminders only when the user has enabled that channel and the delivery is authorized. Respect existing notification frequency limits.

## Playful details and brand voice

- Put personality into helpful microcopy, interaction feedback, celebrations, and loading or error states where it serves the user. Match the brand's tone and the stakes of the moment. Keep recovery instructions plain and easy to find.
- Keep surprises and Easter eggs optional. Keep required actions, information, and controls easy to find. Prefer a small expressive detail to a new engagement mechanic when it serves the same purpose.
- Review tone with Design. Test the ordinary and reduced-motion experiences for clarity, task completion, assistive technology, and performance. Compare whether the change actually improves the experience.

## Verify the effect

Test the ordinary, reduced-motion, error, dismissed, already-complete, and opted-out cases relevant to the change. Compare successful goal completion, time to the next useful action, voluntary return, and dismissals or opt-outs. Record the hypothesis and baseline before calling a change an improvement.

Example. A user stops halfway through setup. Show the exact next step and preserve their progress. If they return and complete it, remove the reminder. Compare completion and dismissals with the prior flow.

Source: Paperclip Behavioral Nudge Engine, Whimsy Injector, and Interaction & Engagement Engineer managed instructions.
