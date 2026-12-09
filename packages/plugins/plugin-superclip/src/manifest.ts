import type { PaperclipPluginManifestV1 } from "@paperclipai/plugin-sdk";

const manifest: PaperclipPluginManifestV1 = {
  id: "soma.superclip",
  apiVersion: 1,
  version: "0.1.4",
  displayName: "soma-adp workspace",
  description: "Project and task navigation with optional Paseo colors and fonts.",
  author: "SOMA",
  categories: ["ui"],
  capabilities: ["ui.sidebar.register", "ui.action.register"],
  entrypoints: { worker: "./dist/worker.js", ui: "./dist/ui" },
  instanceConfigSchema: {
    type: "object",
    properties: {
      balancedSmoke: {
        type: "boolean",
        title: "Paseo colors and fonts",
        description: "Apply Paseo colors and fonts in light and dark mode. Reload Paperclip after saving.",
        default: true,
      },
    },
  },
  ui: {
    slots: [
      {
        id: "project-task-navigation",
        type: "companyNavigation",
        displayName: "Projects and tasks",
        exportName: "ProjectTaskNavigation",
        tasksInProperties: true,
      },
      {
        id: "sidebar-appearance",
        type: "appShellOverlay",
        displayName: "Paseo colors and fonts",
        exportName: "SuperclipAppearance",
      },
    ],
  },
};

export default manifest;
