import type { PaperclipPluginManifestV1 } from "@paperclipai/plugin-sdk";
const manifest: PaperclipPluginManifestV1 = {
  id: "soma.project-task-tree", apiVersion: 1, version: "0.1.0", displayName: "Project task tree",
  description: "Persistent project, task and subtask navigation with native task controls.", author: "SOMA",
  categories: ["ui"], capabilities: ["ui.sidebar.register"],
  entrypoints: { worker: "./dist/worker.js", ui: "./dist/ui" },
  ui: { slots: [{ id: "project-task-navigation", type: "companyNavigation", displayName: "Projects and tasks", exportName: "ProjectTaskNavigation" }] },
};
export default manifest;
