/**
 * Shared geometry for native app and Settings navigation in both shell variants.
 * Row components own their inset; the frame adds no second navigation gutter.
 */
export const primarySidebarStyles = {
  surface: "primary-sidebar-surface",
  header: "flex h-(--sz-60px) shrink-0 items-center gap-1",
  headerAction: "h-9 min-w-0 flex-1 mx-2 px-2 has-[>svg]:px-2",
  nav: "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto scrollbar-auto-hide pointer-coarse:gap-3",
  group: "flex flex-col gap-0.5",
} as const;

export const desktopSidebarFooterControl =
  "flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground";
