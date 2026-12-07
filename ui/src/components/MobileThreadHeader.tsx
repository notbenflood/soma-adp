import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function MobileThreadHeader({ children, alignEnd = false }: {
  children: ReactNode;
  alignEnd?: boolean;
}) {
  return (
    <div
      data-slot="mobile-thread-header"
      className={cn("flex h-(--sz-60px) shrink-0 items-center gap-2 border-b border-border px-4", alignEnd && "justify-end")}
    >
      {children}
    </div>
  );
}
