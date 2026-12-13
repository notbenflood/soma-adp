import { useEffect, useMemo, useRef, useState } from "react";
import { Pencil, Square } from "lucide-react";
import { PROJECT_COLORS, PROJECT_FULL_SQUARE, PROJECT_ICON_NAMES, PROJECT_SHARP_SQUARE } from "@paperclipai/shared";
import { PROJECT_ICONS, PROJECT_ICON_LABELS, PROJECT_IMAGES, getProjectImage, isFullProjectSquare, projectImageAppearance, type ProjectShape } from "@/lib/project-icons";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { ProjectGlyph } from "./ProjectTile";

const DEFAULT_PROJECT_ICON = "folder";
const FULL_SHAPES = [
  { name: PROJECT_SHARP_SQUARE, label: "Sharp square" },
  { name: PROJECT_FULL_SQUARE, label: "Full square" },
] as const;
const COLOR_OPTIONS = [...PROJECT_COLORS, null];
const SHAPE_BUTTON = "flex size-8 items-center justify-center rounded hover:bg-accent transition-colors disabled:opacity-60";
const SWATCH_BUTTON = "size-6 rounded-md cursor-pointer transition-(--tp-transform-box-shadow) duration-150 hover:scale-110 disabled:opacity-60";

export function ProjectTilePicker({
  color,
  icon,
  onSelect,
  saving = false,
}: {
  color: string | null;
  icon: string | null;
  onSelect: (patch: { icon?: string; color?: string | null }) => void;
  saving?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const iconGrid = useRef<HTMLDivElement>(null);
  useEffect(() => { if (iconGrid.current) iconGrid.current.scrollTop = 0; }, [search]);

  const filteredIcons = useMemo(() => {
    const entries = PROJECT_ICON_NAMES.map((name) => [name, PROJECT_ICONS[name]] as const);
    if (!search) return entries;
    const query = search.toLowerCase();
    return entries.filter(([name]) => `${name} ${PROJECT_ICON_LABELS[name] ?? ""}`.toLowerCase().includes(query));
  }, [search]);

  const gradient = getProjectImage(icon);
  const savedIcon = isFullProjectSquare(icon)
    ? icon
    : PROJECT_ICON_NAMES.find((name) => name === icon) ?? DEFAULT_PROJECT_ICON;
  const shape = gradient?.shape ?? savedIcon;
  const fullShapes = FULL_SHAPES.filter(({ label }) => label.toLowerCase().includes(search.toLowerCase()));

  function selectShape(next: ProjectShape) {
    const appearance = gradient
      ? projectImageAppearance(gradient.name, next)
      : next;
    onSelect({ icon: appearance });
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="group/project-header-icon inline-flex relative h-7 w-7 shrink-0 items-center justify-center border-0 bg-transparent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          style={{ color: color ?? "var(--muted-foreground)" }}
          aria-label="Change project icon and color"
        >
          <ProjectGlyph icon={icon} className="h-5 w-5 group-hover/project-header-icon:hidden group-focus-visible/project-header-icon:hidden" />
          <Pencil className="hidden h-5 w-5 text-foreground group-hover/project-header-icon:block group-focus-visible/project-header-icon:block" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 max-h-(--radix-popover-content-available-height) overflow-y-auto p-3" align="start">
        <p className="mb-2 text-xs font-medium text-muted-foreground">Icon</p>
        <Input
          placeholder="Search icons..."
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="mb-2 h-8 text-sm"
          autoFocus
        />
        <div ref={iconGrid} className="grid h-40 content-start grid-cols-7 gap-1 overflow-y-auto">
          {fullShapes.map(({ name, label }) => (
            <button
              key={name}
              type="button"
              disabled={saving}
              onClick={() => selectShape(name)}
              className={cn(SHAPE_BUTTON, shape === name && "bg-accent ring-1 ring-primary")}
              aria-label={label}
              aria-pressed={shape === name}
              title={label}
            >
              {name === PROJECT_SHARP_SQUARE
                ? <span className="size-3.5 border-2 border-current" aria-hidden="true" />
                : <Square className="size-4" aria-hidden="true" />}
            </button>
          ))}
          {filteredIcons.map(([name, Icon]) => {
            const label = PROJECT_ICON_LABELS[name] ?? name;
            return (
              <button
                key={name}
                type="button"
                disabled={saving}
                onClick={() => selectShape(name)}
                className={cn(SHAPE_BUTTON, shape === name && "bg-accent ring-1 ring-primary")}
                title={label}
                aria-label={label}
                aria-pressed={shape === name}
              >
                <Icon className="size-4" style={{ color: color ?? "var(--muted-foreground)" }} />
              </button>
            );
          })}
          {filteredIcons.length === 0 && fullShapes.length === 0 && (
            <p className="col-span-7 py-2 text-center text-xs text-muted-foreground">No icons match</p>
          )}
        </div>
        <div className="mt-3 border-t border-border pt-3">
          <p className="mb-2 text-xs font-medium text-muted-foreground">Color</p>
          <div role="group" aria-label="Solid colors" className="grid grid-cols-5 gap-1.5">
            {COLOR_OPTIONS.map((swatch) => {
              const selected = !gradient && swatch === color;
              return (
                <button
                  key={swatch ?? "neutral"}
                  type="button"
                  disabled={saving}
                  onClick={() => onSelect(gradient ? { color: swatch, icon: shape } : { color: swatch })}
                  className={cn(SWATCH_BUTTON, selected ? "ring-2 ring-foreground ring-offset-1 ring-offset-background" : "hover:ring-2 hover:ring-foreground/30")}
                  style={{ backgroundColor: swatch ?? "var(--muted-foreground)" }}
                  aria-label={swatch ? `Select color ${swatch}` : "Reset to neutral gray"}
                  aria-pressed={selected}
                  title={swatch ?? "Neutral (default)"}
                />
              );
            })}
          </div>
          <div role="group" aria-label="Gradient colors" className="mt-2 grid grid-cols-5 gap-1.5">
            {PROJECT_IMAGES.map(({ name, label }) => {
              const selected = gradient?.name === name;
              return (
                <button
                  key={name}
                  type="button"
                  disabled={saving}
                  onClick={() => onSelect({ icon: projectImageAppearance(name, shape) })}
                  className={cn(SWATCH_BUTTON, selected ? "ring-2 ring-foreground ring-offset-1 ring-offset-background" : "hover:ring-2 hover:ring-foreground/30")}
                  aria-label={label}
                  aria-pressed={selected}
                  title={label}
                >
                  <ProjectGlyph icon={name} className="size-full" />
                </button>
              );
            })}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
