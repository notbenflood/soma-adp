import { useState } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

/** Mount per edit so cancelling and reopening always starts from the saved title. */
export function RenameTaskDialog({ title, onSave, onClose }: {
  title: string;
  onSave: (title: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(title);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <form className="grid gap-4" onSubmit={async (event) => {
          event.preventDefault();
          if (pending || !value.trim()) return;
          setPending(true);
          setError(null);
          try {
            await onSave(value.trim());
            onClose();
          } catch {
            setError("Could not rename this task. Your name is still here. Try Save again.");
          } finally {
            setPending(false);
          }
        }}>
          <DialogHeader>
            <DialogTitle>Rename task</DialogTitle>
            <DialogDescription>Choose a short, clear name for this task.</DialogDescription>
          </DialogHeader>
          <Input autoFocus aria-label="Task name" value={value} disabled={pending} onChange={(event) => setValue(event.target.value)} />
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter className="flex-row justify-between sm:justify-between">
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending || !value.trim()}>{pending ? "Saving..." : "Save"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
