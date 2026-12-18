import { BarChart3, History, Package, Plus } from "lucide-react";

export const sidebarShortcuts = {
  newTask: { label: "New task", icon: Plus },
  artifacts: { label: "Artifacts", icon: Package, href: "/artifacts" },
  audit: { label: "Audit", icon: BarChart3, href: "/activity", projectHref: "/work/audit" },
  routines: { label: "Routines", icon: History, href: "/routines" },
} as const;
