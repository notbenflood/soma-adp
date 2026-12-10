import { Globe } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { TaskPlaywrightBrowserPanel } from "../task-side-panel/TaskPlaywrightBrowserPanel";

export function TaskBrowserDialog({ companyId, issueId }: { companyId: string; issueId: string }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Open task browser" title="Browser">
          <Globe aria-hidden="true" />
        </Button>
      </DialogTrigger>
      <DialogContent className="top-1/2 flex h-5/6 w-11/12 max-w-5xl -translate-y-1/2 flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
        <DialogHeader className="shrink-0 border-b border-border p-4 pe-12">
          <DialogTitle>Task browser</DialogTitle>
          <DialogDescription className="sr-only">Shared browser session for this task.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-x-auto">
          <TaskPlaywrightBrowserPanel companyId={companyId} issueId={issueId} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
