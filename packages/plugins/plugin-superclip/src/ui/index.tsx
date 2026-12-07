import { usePluginData } from "@paperclipai/plugin-sdk/ui";
import { PaseoAppearance } from "./paseo-appearance.js";
import { TaskStatusAppearance } from "./task-status-appearance.js";

export { ProjectTaskNavigation } from "./project-task-navigation.js";

export function SuperclipAppearance() {
  const { data, loading, error } = usePluginData<{ balancedSmoke: boolean }>("appearance");
  return <>
    <TaskStatusAppearance />
    {!loading && !error && data?.balancedSmoke ? <PaseoAppearance /> : null}
  </>;
}
