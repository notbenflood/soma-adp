import { NativeSelect } from "./ui/select";
import type { ReactNode } from "react";
import { TabBar, type TabSize } from "./TabBar";
import { useSidebar } from "../context/SidebarContext";

export interface PageTabItem {
  value: string;
  label: ReactNode;
}

interface PageTabBarProps {
  items: readonly PageTabItem[];
  value?: string;
  onValueChange?: (value: string) => void;
  align?: "center" | "start";
  size?: TabSize;
}

export function PageTabBar({ items, value, onValueChange, align = "center", size = "standard" }: PageTabBarProps) {
  const { isMobile } = useSidebar();

  if (isMobile && value !== undefined && onValueChange) {
    return (
      <div className="inline-flex max-w-full">
        <NativeSelect
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          className="h-9 w-auto min-w-0 max-w-full rounded-md border border-border bg-background px-3 py-1 text-base focus:outline-none focus:ring-1 focus:ring-ring"
          aria-label="Page section"
        >
          {items.map((item) => (
            <option key={item.value} value={item.value}>
              {typeof item.label === "string" ? item.label : item.value}
            </option>
          ))}
        </NativeSelect>
      </div>
    );
  }

  return (
    <TabBar items={items} size={size} className={align === "start" ? "justify-start" : undefined} />
  );
}
