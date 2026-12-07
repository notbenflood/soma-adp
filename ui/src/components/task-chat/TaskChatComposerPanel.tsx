import type { ComponentPropsWithoutRef } from "react";
import { cn } from "@/lib/utils";

export function TaskChatComposerPanel({
  mobile,
  className,
  ...props
}: ComponentPropsWithoutRef<"section"> & { mobile?: boolean }) {
  return <section
    {...props}
    className={cn(
      "relative rounded-xl border border-border bg-card p-(--sz-18px) shadow-sm",
      mobile ? "overflow-visible" : "max-h-(--tc-interaction-card-max-h) overflow-y-auto scrollbar-auto-hide",
      className,
    )}
  />;
}
