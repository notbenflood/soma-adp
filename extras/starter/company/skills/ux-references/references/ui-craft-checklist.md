# Contextual UI craft checklist

Use the relevant prompts during component design, craft review, and frontend handoff. Start with the project’s design system and choose treatments that support the intended behavior, brand, and legibility.

Engineering recovered the November 15, 2026 caption from the reel’s public description and Open Graph metadata. Evidence is caption only. The video was not inspected. [charles.unemployed — ten design tips](https://www.instagram.com/reel/DfxOhZmyLXz/)

## Treatments

- **Inset corners.** For nested rounded surfaces, check the inner radius against `max(0, outer radius - intervening padding)`.
- **Translucent borders.** Consider a translucent edge if it integrates with the surface and keeps essential boundaries visible against the actual backgrounds.
- **Palette lightness.** Consider OKLCH when tuning perceived lightness. Check contrast and legibility in actual states.
- **Gradient interpolation.** Consider OKLCH interpolation to retain chroma between stops. Check supported browsers and the fallback for color, contrast, and legibility.
- **Icon weight.** Balance icon stroke weight with adjacent typography and check legibility at the intended size.
- **Carousel edge fade.** Consider an edge mask to soften overflow. Keep meaningful content, scroll affordances, and required or explicitly requested focus indicators visible. Verify that users can discover and operate scrolling with the keyboard and supported pointer or touch inputs.
- **Icon replacement.** Consider a brief fade with blur if it clarifies the change. Provide a clear static state for reduced motion and preserve the control’s meaning and keyboard focus.
- **Dark-theme elevation.** Consider using surface lightness to distinguish levels. Check separation, legibility, contrast, and required or explicitly requested focus indicators.
- **Full-screen mobile sections.** Consider dynamic viewport sizing. Test with browser controls expanded and collapsed, verify access to content and scrolling, and provide a suitable fallback.
- **White-backed product photos.** Consider multiply blending if it preserves product color, intentional white areas, and legibility on the intended surface. Use another treatment if any of those checks fail.

## Review and handoff

- Check whether the heading and visual hierarchy make the next action clear. Try empty, loading, and error states. Verify that errors tell users how to recover and preserve their input where appropriate.

- Keep keyboard focus, tab order, shortcuts, assistive semantics, and user accessibility controls functional. Use the App UX defaults for visual-focus decisions. Keep any required or explicitly requested indicator visible, and flag an applicable requirement to the operator before changing the focus treatment.
- The UI Designer records the selected treatments, affected states, token references, and relevant interaction and fallback behavior in the handoff. Design reviews brand fit and approves the creative direction before handoff to Engineering.
- The Frontend Engineer implements the approved handoff using the existing design system and puts actual styling values in the required token layer. Verify the applicable contrast, keyboard and focus behavior, scroll access, reduced-motion state, and supported browser and mobile fallbacks before hand-back.
