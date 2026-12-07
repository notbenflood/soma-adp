/**
 * The supported persistent appShellOverlay slot owns this style's lifetime.
 * React removes it on disable/disposal; no document mutations or tree imports.
 * Semantic shell and shared surface hooks scope the material across portals.
 * Repeated mounts are idempotent, and disposing one cannot remove another's style.
 */
const floatingSurface = '.dark :is([data-slot="popover-content"], [data-slot="dropdown-menu-content"], [data-slot="dropdown-menu-sub-content"], [data-slot="dialog-content"], [data-slot="sheet-content"]):not([data-floating-surface="transparent"])';

export function SidebarAppearance() {
  return <style data-sidebar-appearance="balanced-smoke">{`
.dark {
  --sidebar-smoke-opaque: #22262b;
  --sidebar-smoke-translucent: #22262bd9;
  --sidebar-smoke-sheen: linear-gradient(140deg, #ffffff04, transparent 75%);
  --sidebar-smoke-blur: 24px;
  --floating-smoke-opaque: #22262b;
  --floating-smoke-translucent: #22262bf0;
  --floating-smoke-blur: 16px;
  --floating-smoke-shadow: 0 8px 24px #0005;
  --sidebar-smoke-cast-shadow: 12px 0 30px #0005;
  --sidebar-smoke-workspace-bloom: radial-gradient(ellipse at 90% 0%, #63758924, transparent 50%), radial-gradient(ellipse at 45% 100%, #545b6324, transparent 60%);
}
.dark [data-sidebar-surface="primary"] {
  --primary-sidebar-background: transparent;
  background-color: var(--sidebar-smoke-opaque);
  background-image: var(--sidebar-smoke-sheen);
  box-shadow: var(--sidebar-smoke-cast-shadow);
}
.dark [data-sidebar-shell="primary"] {
  /* Above the opaque workspace, below native overlays; no mobile z-index change. */
  z-index: var(--z-1);
}
.dark [data-workspace-surface="primary"] {
  --workspace-panel: var(--sidebar-smoke-opaque);
  background-color: var(--background);
  background-image: var(--sidebar-smoke-workspace-bloom);
}
.dark [data-sidebar-surface="primary"] [data-sidebar-layer="base"] {
  background-color: transparent;
}
${floatingSurface} {
  background-color: var(--floating-smoke-opaque);
  background-image: var(--sidebar-smoke-sheen);
  box-shadow: var(--floating-smoke-shadow);
}
/* Keep editing controls opaque without changing native focus/border geometry. */
${floatingSurface} :is([data-slot="input"], [data-slot="textarea"]) {
  background-color: var(--background);
}
@supports ((backdrop-filter: blur(0)) or (-webkit-backdrop-filter: blur(0))) {
  .dark [data-sidebar-surface="primary"] {
    background-color: var(--sidebar-smoke-translucent);
    -webkit-backdrop-filter: blur(var(--sidebar-smoke-blur));
    backdrop-filter: blur(var(--sidebar-smoke-blur));
  }
  ${floatingSurface} {
    background-color: var(--floating-smoke-translucent);
    -webkit-backdrop-filter: blur(var(--floating-smoke-blur));
    backdrop-filter: blur(var(--floating-smoke-blur));
  }
}
@media (prefers-reduced-transparency: reduce) {
  .dark [data-sidebar-surface="primary"] {
    background-color: var(--sidebar-smoke-opaque);
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
  ${floatingSurface} {
    background-color: var(--floating-smoke-opaque);
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
}
@media (prefers-reduced-transparency: no-preference) {
  .dark [data-workspace-surface="primary"] {
    --workspace-panel: color-mix(in oklab, var(--sidebar-smoke-opaque) 48%, transparent);
  }
}
`}</style>;
}
