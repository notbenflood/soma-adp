import { MobileThreadHeader } from "./MobileThreadHeader";
import { useRef, type ReactNode } from "react";
import { Dialog } from "radix-ui";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

export function MobileSidebar({
  open,
  onOpenChange,
  children,
  footer,
  organizationSelector,
  headerActions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  footer: ReactNode;
  organizationSelector?: ReactNode;
  headerActions?: ReactNode;
}) {
  const opener = useRef<HTMLElement | null>(null);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Content
        data-sidebar-surface="primary"
        data-mobile-sidebar=""
        aria-describedby={undefined}
        className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-(--primary-sidebar-background) pt-(--sz-safe-top) outline-none"
        onOpenAutoFocus={() => {
          const active = document.activeElement;
          opener.current = active instanceof HTMLElement ? active : null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          opener.current?.focus();
        }}
      >
        <Dialog.Title className="sr-only">Navigation sidebar</Dialog.Title>
        <MobileThreadHeader alignEnd={!organizationSelector}>
          {organizationSelector ? <div className="flex min-w-0 flex-1 items-center">{organizationSelector}</div> : null}
          <Dialog.Close asChild>
            <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0" aria-label="Close sidebar">
              <X className="size-5" aria-hidden />
            </Button>
          </Dialog.Close>
        </MobileThreadHeader>
        {headerActions ? <div className="flex shrink-0 items-center justify-end px-4">{headerActions}</div> : null}
        <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
        <div data-slot="mobile-sidebar-footer" className="shrink-0">{footer}</div>
      </Dialog.Content>
    </Dialog.Root>
  );
}
