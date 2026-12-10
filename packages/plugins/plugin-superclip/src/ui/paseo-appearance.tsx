/**
 * Map Paseo's built-in palettes and font stacks onto Paperclip's theme
 * tokens. Root tokens also reach menus and dialogs rendered in portals.
 * The appShellOverlay mount owns the stylesheet lifetime.
 */
export function PaseoAppearance() {
  return <style data-superclip-appearance="paseo">{`
:root {
  --font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --font-mono: SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
  --background: var(--soma-workspace, #ffffff);
  --background-alt: var(--soma-workspace-alt, #fafafa);
  --foreground: var(--soma-foreground, #1a1a1e);
  --popover: var(--background);
  --primary: var(--soma-primary, #18181b);
  --primary-foreground: var(--soma-primary-foreground, #fafafa);
  --secondary: #f4f4f5;
  --muted-highlight: #d4d4d8;
  --muted-foreground: var(--soma-muted-foreground, #71717a);
  --accent: var(--soma-accent, #e4e4e7);
  --destructive: #b04138;
  --destructive-foreground: #ffffff;
  --border: var(--soma-border, #e4e4e7);
  --ring: var(--soma-ring, var(--primary));
  --sidebar: var(--soma-sidebar, var(--secondary));
  --sidebar-accent: var(--muted-highlight);
  --paseo-accent: #20744a;
  --paseo-accent-foreground: #ffffff;
  --paseo-status-running: #268ae0;
  --paseo-status-warning: #b37824;
  --paseo-status-success: #299f51;
  --paseo-status-danger: #9d433b;

  --card: var(--background-alt);
  --card-foreground: var(--foreground);
  --workspace-panel: var(--card);
  --popover-foreground: var(--foreground);
  --secondary-foreground: var(--foreground);
  --muted: var(--secondary);
  --accent-foreground: var(--foreground);
  --input: var(--secondary);
  --bubble-agent: var(--secondary);
  --primary-sidebar-background: var(--sidebar);
  --sidebar-foreground: var(--foreground);
  --sidebar-primary: var(--paseo-accent);
  --sidebar-primary-foreground: var(--paseo-accent-foreground);
  --sidebar-accent-foreground: var(--foreground);
  --sidebar-border: var(--border);
  --superclip-sidebar-divider: color-mix(in srgb, var(--sidebar-border) 92%, var(--sidebar-foreground));
  --sidebar-ring: var(--ring);
  --collection-filter-active: var(--paseo-accent);
  --collection-filter-badge: var(--paseo-accent);
  --collection-filter-badge-foreground: var(--paseo-accent-foreground);
  --superclip-task-stone: var(--muted-foreground);
  --superclip-task-blue: var(--paseo-status-running);
  --superclip-task-amber: var(--paseo-status-warning);
  --superclip-task-green: var(--paseo-status-success);
  --status-task-icon-backlog: var(--muted-foreground);
  --status-task-icon-todo: var(--muted-foreground);
  --status-task-icon-in_progress: var(--paseo-status-running);
  --status-task-icon-in_queue: var(--paseo-status-warning);
  --status-task-icon-blocked: var(--paseo-status-warning);
  --status-task-icon-in_review: var(--paseo-status-success);
  --status-task-icon-done: var(--paseo-status-success);
  --status-task-icon-cancelled: var(--muted-foreground);
  --status-agent-running: var(--paseo-status-running);
  --status-agent-paused: var(--paseo-status-warning);
  --status-agent-error: var(--paseo-status-danger);
}
:root.dark {
  --background: var(--soma-workspace, #1e2120);
  --background-alt: var(--soma-workspace-alt, #181b1a);
  --foreground: var(--soma-foreground, #fafafa);
  --popover: var(--secondary);
  --primary: var(--soma-primary, var(--foreground));
  --primary-foreground: var(--soma-primary-foreground, var(--background-alt));
  --secondary: #272a29;
  --muted-highlight: #434645;
  --muted-foreground: var(--soma-muted-foreground, #a1a5a4);
  --accent: var(--soma-accent, var(--muted-highlight));
  --destructive: #c64f43;
  --border: var(--soma-border, #252b2a);
  --ring: var(--soma-ring, #d4d4d8);
  --sidebar: var(--soma-sidebar, #141716);
  --sidebar-accent: var(--secondary);
  --workspace-panel: var(--secondary);
  --paseo-accent: #7ccba0;
  --paseo-accent-foreground: var(--background-alt);
  --paseo-status-running: #5caaf6;
  --paseo-status-warning: #db932e;
  --paseo-status-success: #35c264;
  --paseo-status-danger: #d8847b;
}
/* These Tailwind utilities inline the host stack, so apply the live token. */
html,
:where(.font-sans, .font-heading),
:where([class~="placeholder:font-sans"])::placeholder {
  font-family: var(--font-sans);
}
[data-sidebar-surface="primary"],
[data-sidebar-surface="primary"] [data-sidebar-layer="base"] {
  background-color: var(--primary-sidebar-background);
}
[data-sidebar-shell="primary"] > [data-sidebar-surface="primary"]:not([data-sidebar-overlay])::after {
  content: "";
  position: absolute;
  inset-block: 0;
  inset-inline-end: 0;
  width: 1px;
  z-index: 1;
  background: var(--superclip-sidebar-divider);
  pointer-events: none;
}
[data-sidebar-shell="primary"] > [data-sidebar-overlay] {
  border-inline-end-color: var(--superclip-sidebar-divider);
}
[data-sidebar-surface="primary"] [data-slot="sidebar-account-footer"] {
  border-block-start: 1px solid var(--superclip-sidebar-divider);
}
[data-workspace-surface="primary"] {
  background-color: var(--background);
}
/* Paseo's chat pane uses its base surface, including in the workspace. */
.dark [data-workspace-surface="primary"] {
  --background: var(--background-alt);
  --streamlined-task-detail-bg: var(--background);
}
/* Paperclip's sent messages and human-authored briefs share this color utility. */
[class~="bg-(--liveness-blue)"] {
  --liveness-blue: var(--accent);
  color: var(--foreground);
}
[class~="bg-(--liveness-blue)"] .fold-curtain__toggle button {
  color: var(--foreground);
}
:is([data-slot="popover-content"], [data-slot="dropdown-menu-content"], [data-slot="dropdown-menu-sub-content"], [data-slot="dialog-content"], [data-slot="sheet-content"]):not([data-floating-surface="transparent"]) {
  background-color: var(--popover);
}

@media (width < 768px) {
  /* Paseo's default Light and Dark palettes. Keep these on html so portaled
     sheets and dialogs use the same surfaces and rules as the workspace. */
  html:root {
    --font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    font-family: var(--font-sans);
    --background: var(--soma-workspace, #ffffff);
    --background-alt: var(--soma-workspace-alt, #fafafa);
    --foreground: var(--soma-foreground, #1a1a1e);
    --muted-foreground: var(--soma-muted-foreground, #71717a);
    --secondary: #f4f4f5;
    --muted: var(--secondary);
    --muted-highlight: #d4d4d8;
    --accent: var(--soma-accent, #e4e4e7);
    --card: var(--background-alt);
    --card-foreground: var(--foreground);
    --popover: var(--background);
    --popover-foreground: var(--foreground);
    --border: var(--soma-border, #e4e4e7);
    --mobile-card-active-border: #ececf1;
    --input: var(--border);
    --sidebar: var(--soma-sidebar, #f4f4f5);
    --primary-sidebar-background: var(--sidebar);
    --sidebar-border: var(--border);
    --sidebar-accent: #e5e5e6;
    --mobile-sidebar-selected: #d4d4d5;
    --sidebar-accent-foreground: var(--foreground);
    --primary: var(--soma-primary, #18181b);
    --primary-foreground: var(--soma-primary-foreground, #fafafa);
    --ring: #20744a;
    --destructive: #b04138;
    --mobile-draft-surface: var(--background);
    --mobile-composer-surface: var(--background-alt);
    --mobile-composer-placeholder: #a1a1aa;
    --mobile-composer-send: #20744a;
  }

  html:root.dark {
    --mobile-workspace-background: #1e2120;
    --background: var(--mobile-workspace-background);
    --background-alt: var(--soma-workspace-alt, #181b1a);
    --mobile-draft-surface: var(--background-alt);
    --mobile-composer-surface: var(--mobile-workspace-background);
    --mobile-composer-placeholder: #717574;
    --foreground: var(--soma-foreground, #fafafa);
    --muted-foreground: var(--soma-muted-foreground, #a1a5a4);
    --secondary: #272a29;
    --muted-highlight: #434645;
    --accent: var(--soma-accent, var(--muted-highlight));
    --card: var(--background);
    --popover: var(--secondary);
    --border: var(--soma-border, #252b2a);
    --mobile-card-active-border: #2f3534;
    --sidebar: var(--soma-sidebar, #141716);
    --sidebar-accent: #1f2120;
    --mobile-sidebar-selected: #282a29;
    --primary: var(--soma-primary, var(--foreground));
    --primary-foreground: var(--soma-primary-foreground, var(--background-alt));
    --destructive: #c64f43;
  }

  html.dark [data-workspace-surface="primary"] {
    --background: var(--mobile-workspace-background);
  }

  [data-mobile-task-draft] {
    background-color: var(--mobile-draft-surface);
  }

  [data-mobile-task-draft] :is(.paperclip-task-chat-composer, [data-testid="task-chat-composer-context"]) {
    background-color: var(--mobile-composer-surface);
    box-shadow: none;
  }

  [data-mobile-task-draft] .paperclip-task-chat-composer {
    border-color: var(--mobile-card-active-border);
  }

  [data-mobile-task-draft] [data-testid="task-chat-composer-context"] {
    border-color: transparent;
  }

  [data-mobile-task-draft] .paperclip-task-chat-composer .paperclip-mdxeditor [class*="_placeholder_"] {
    color: var(--mobile-composer-placeholder);
  }

  [data-mobile-task-draft] [data-testid="task-chat-composer-send"] {
    background-color: var(--mobile-composer-send);
    color: white;
  }

  [data-mobile-task-draft] [data-testid="task-chat-composer-send"]:disabled {
    opacity: 0.5;
  }

  [data-slot="mobile-thread-header"] :is(h1, h2) {
    font-size: 1rem;
  }

  [data-mobile-task-draft] .paperclip-mdxeditor {
    font-size: max(16px, 1rem);
    line-height: 1.4;
  }

  [data-mobile-sidebar] {
    --text-compact: 0.875rem;
  }

  [data-mobile-sidebar] a.bg-sidebar-accent {
    background-color: var(--mobile-sidebar-selected);
  }

  @media (hover: hover) {
    [data-slot="card"][data-interactive]:hover {
      border-color: var(--mobile-card-active-border);
    }
  }

  .paperclip-task-chat-composer {
    border-width: 1px;
  }
}
`}</style>;
}
