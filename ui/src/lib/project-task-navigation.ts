import { FolderOpen, Users, Boxes, Unplug, Network } from "lucide-react";
/** One destination inventory shared by desktop and mobile Settings. */
export const PROJECT_TASK_SETTINGS_DESTINATIONS = [
  { value: "projects", icon: FolderOpen, label: "Projects", href: "/company/settings/projects" },
  { value: "agents", icon: Users, label: "Agents", href: "/company/settings/agents" },
  { value: "skills", icon: Boxes, label: "Skills", href: "/company/settings/skills" },
  { value: "connectors", icon: Unplug, label: "Connectors", href: "/company/settings/connectors" },
  { value: "org", icon: Network, label: "Organization", href: "/company/settings/org" },
] as const;

/** One deterministic Work ordering, including conditionally enabled destinations. */
export function projectTaskWorkItems<T extends {label:string;href:string}>(items: T[]): T[] {
 return items.filter(item => item.href !== "/issues").sort((a,b) => a.label.localeCompare(b.label,"en",{sensitivity:"base"}) || a.href.localeCompare(b.href,"en"));
}
