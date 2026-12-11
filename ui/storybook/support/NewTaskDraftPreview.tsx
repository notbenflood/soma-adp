import { useLocation } from "@/lib/router";
import { isNewTaskRoute } from "@/lib/mobile-launch";
import { NewTaskPage } from "@/pages/NewTaskPage";

export function NewTaskDraftPreview() {
  const { pathname } = useLocation();
  if (!isNewTaskRoute(pathname)) return null;

  return (
    <div className="flex h-dvh min-h-0 flex-col bg-background text-foreground">
      <NewTaskPage />
    </div>
  );
}
