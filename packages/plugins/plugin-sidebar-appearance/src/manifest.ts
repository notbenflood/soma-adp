import type { PaperclipPluginManifestV1 } from "@paperclipai/plugin-sdk";

const manifest: PaperclipPluginManifestV1 = {
  id: "soma.sidebar-appearance",
  apiVersion: 1,
  version: "0.1.0",
  displayName: "Balanced Smoke sidebar",
  description: "Optional dark sidebar material. Native light mode and workspace surfaces are preserved.",
  author: "SOMA",
  categories: ["ui"],
  capabilities: ["ui.action.register"],
  entrypoints: { worker: "./dist/worker.js", ui: "./dist/ui" },
  ui: { slots: [{ id: "sidebar-appearance", type: "appShellOverlay", displayName: "Sidebar appearance", exportName: "SidebarAppearance" }] },
};
export default manifest;
