---
name: "accessibility-testing"
slug: "accessibility-testing"
key: "soma-adp/starter/accessibility-testing"
description: "Audit web and app accessibility with automated checks and manual keyboard, assistive technology, and display testing. Use for accessibility reviews, regressions, and remediation verification."
---

# Accessibility testing

Confirm the target standard and level, users, browsers, and flows in scope. Use [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) for web audits where applicable and test additional criteria when the project calls for them. Follow the shared App UX defaults. Preserve keyboard navigation and focus management, and flag any applicable visible-focus requirement before recommending a change.

## Automated baseline

Use the project's accessibility scanner on relevant pages and states. Include dialogs, forms with validation errors, and views with different content or themes where relevant. Check headings, landmarks, labels, contrast, and custom controls. Record the scanner, ruleset, and coverage. Evaluate the applicable [conformance requirements](https://www.w3.org/TR/WCAG22/#conformance-reqs) before making a conformance claim.

## Manual verification

- Navigate critical journeys keyboard-only. Check tab order, keyboard activation, focus movement and restoration, and escape from overlays. Check focus visibility where the standard requires it.
- Test critical journeys with a screen reader on a supported platform. Verify reading order, accessible names, roles and states, error announcements, and live updates. Include voice control where relevant.
- Test text resizing, zoom and reflow, reduced motion, and high contrast or forced colors as applicable.
- Check text alternatives, table header associations, and understandable error recovery. Prefer native controls and semantic HTML. Use the [ARIA Authoring Practices Guide](https://www.w3.org/WAI/ARIA/apg/) to guide manual checks for custom controls.

## Findings and retest

Record the affected flow and state, environment, steps, expected and observed behavior, evidence, user impact, and applicable success criterion by number and name. Recommend a concrete fix and distinguish confirmed findings from checks that could not run. QA independently retests the same flow after Engineering applies the fix. UI/UX Designer owns design specifications and receives findings that require design changes.

Source: Paperclip Accessibility Auditor managed instructions.
